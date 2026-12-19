"""
Minimal standalone Decoupled-GCN (SL-GCN) model definition and safe loader
adapted from AI4Bharat/OpenHands (Apache-2.0 License).

Upstream source: https://github.com/AI4Bharat/OpenHands
"""

from __future__ import annotations

import math
import zipfile
from pathlib import Path
from pickle import UnpicklingError

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from omegaconf import OmegaConf

from .metadata import load_include_vocabulary
from .preprocessing import COORDINATE_CHANNELS


class SafeCheckpointLoadError(RuntimeError):
    """Raised when a checkpoint cannot be loaded safely with weights_only=True or strict keys."""


def _edge2mat(link: list[tuple[int, int]] | list[list[int]], num_node: int) -> np.ndarray:
    matrix = np.zeros((num_node, num_node))
    for src, dst in link:
        matrix[dst, src] = 1
    return matrix


def _normalize_digraph(matrix: np.ndarray) -> np.ndarray:
    degree = np.sum(matrix, 0)
    num_node = matrix.shape[0]
    inv_degree = np.zeros((num_node, num_node))
    for i in range(num_node):
        if degree[i] > 0:
            inv_degree[i, i] = degree[i] ** (-1)
    return np.dot(matrix, inv_degree)


class SpatialGraph:
    """Spatial partition graph matrix (self, inward, outward) matching OpenHands SpatialGraph."""

    def __init__(self, num_nodes: int, inward_edges: list[list[int]], strategy: str = "spatial"):
        if strategy != "spatial":
            raise ValueError(f"Unsupported graph strategy: {strategy}")
        self.num_nodes = num_nodes
        self.self_edges = [(i, i) for i in range(num_nodes)]
        self.inward_edges = [(src, dst) for src, dst in inward_edges]
        self.outward_edges = [(dst, src) for (src, dst) in self.inward_edges]
        self.A = self._build_adjacency()

    def _build_adjacency(self) -> np.ndarray:
        identity = _edge2mat(self.self_edges, self.num_nodes)
        inward = _normalize_digraph(_edge2mat(self.inward_edges, self.num_nodes))
        outward = _normalize_digraph(_edge2mat(self.outward_edges, self.num_nodes))
        return np.stack((identity, inward, outward))


def _conv_init(conv: nn.Conv2d) -> None:
    nn.init.kaiming_normal_(conv.weight, mode="fan_out")
    nn.init.constant_(conv.bias, 0)


def _bn_init(bn: nn.BatchNorm1d | nn.BatchNorm2d, scale: float) -> None:
    nn.init.constant_(bn.weight, scale)
    nn.init.constant_(bn.bias, 0)


def _find_drop_size(num_nodes: int, num_edges: int, hops: int = 1) -> float:
    b_sum = 0.0
    for i in range(1, hops + 1):
        b_sum += (2 * num_edges / num_nodes) * math.pow((2 * num_edges / num_nodes) - 1, i - 1)
    return b_sum


class DropGraphTemporal(nn.Module):
    """Temporal DropGraph regularization layer (no-op in eval mode)."""

    def __init__(self, block_size: int = 7):
        super().__init__()
        self.block_size = block_size

    def forward(self, x: torch.Tensor, keep_prob: float) -> torch.Tensor:
        if not self.training or keep_prob == 1:
            return x
        n, c, t, v = x.size()
        input_abs = torch.mean(torch.mean(torch.abs(x), dim=3), dim=1).detach()
        input_abs = (input_abs / torch.sum(input_abs) * input_abs.numel()).view(n, 1, t)
        gamma = (1.0 - keep_prob) / self.block_size
        flat = x.permute(0, 1, 3, 2).contiguous().view(n, c * v, t)
        mask_seed = torch.bernoulli(torch.clamp(input_abs * gamma, max=1.0)).repeat(1, c * v, 1)
        mask_pool = F.max_pool1d(
            mask_seed, kernel_size=[self.block_size], stride=1, padding=self.block_size // 2
        )
        mask = (1 - mask_pool).to(device=mask_pool.device, dtype=mask_pool.dtype)
        return (flat * mask * mask.numel() / mask.sum()).view(n, c, v, t).permute(0, 1, 3, 2)


class DropGraphSpatial(nn.Module):
    """Spatial DropGraph regularization layer (no-op in eval mode)."""

    def __init__(self, num_points: int, drop_size: float):
        super().__init__()
        self.drop_size = drop_size
        self.num_points = num_points

    def forward(self, x: torch.Tensor, keep_prob: float, adj: torch.Tensor) -> torch.Tensor:
        if not self.training or keep_prob == 1:
            return x
        n, _, _, _ = x.size()
        input_abs = torch.mean(torch.mean(torch.abs(x), dim=2), dim=1).detach()
        input_abs = input_abs / torch.sum(input_abs) * input_abs.numel()
        gamma = (1.0 - keep_prob) / (1 + self.drop_size)
        m_seed = torch.bernoulli(torch.clamp(input_abs * gamma, max=1.0)).to(
            device=x.device, dtype=x.dtype
        )
        mask_mat = torch.matmul(m_seed, adj)
        mask_mat[mask_mat > 0.001] = 1.0
        mask_mat[mask_mat < 0.5] = 0.0
        mask = (1 - mask_mat).view(n, 1, 1, self.num_points)
        return x * mask * mask.numel() / mask.sum()


class TCNUnit(nn.Module):
    """Temporal 2D convolution unit matching OpenHands TCNUnit."""

    def __init__(
        self,
        in_channels: int,
        out_channels: int,
        kernel_size: int = 9,
        stride: int = 1,
        use_drop: bool = True,
        drop_size: float = 1.92,
        num_points: int = 25,
        block_size: int = 41,
    ):
        super().__init__()
        pad = int((kernel_size - 1) / 2)
        self.conv = nn.Conv2d(
            in_channels,
            out_channels,
            kernel_size=(kernel_size, 1),
            padding=(pad, 0),
            stride=(stride, 1),
        )
        self.bn = nn.BatchNorm2d(out_channels)
        self.relu = nn.ReLU()
        _conv_init(self.conv)
        _bn_init(self.bn, 1)

        self.use_drop = use_drop
        if use_drop:
            self.dropS = DropGraphSpatial(num_points=num_points, drop_size=drop_size)
            self.dropT = DropGraphTemporal(block_size=block_size)

    def forward(
        self,
        x: torch.Tensor,
        keep_prob: float | None = None,
        adj: torch.Tensor | None = None,
    ) -> torch.Tensor:
        x = self.bn(self.conv(x))
        if self.use_drop:
            x = self.dropT(self.dropS(x, keep_prob, adj), keep_prob)
        return x


class DecoupledGCNUnit(nn.Module):
    """Decoupled spatial graph convolution unit matching OpenHands DecoupledGCNUnit."""

    def __init__(
        self,
        in_channels: int,
        out_channels: int,
        adj: np.ndarray,
        groups: int,
        num_points: int,
        num_subset: int = 3,
    ):
        super().__init__()
        self.num_points = num_points
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.groups = groups
        self.num_subset = num_subset

        self.decoupled_A = nn.Parameter(
            torch.tensor(np.reshape(adj, [3, 1, num_points, num_points]), dtype=torch.float32).repeat(
                1, groups, 1, 1
            ),
            requires_grad=True,
        )

        if in_channels != out_channels:
            self.down = nn.Sequential(
                nn.Conv2d(in_channels, out_channels, 1),
                nn.BatchNorm2d(out_channels),
            )
        else:
            self.down = lambda x: x

        self.bn0 = nn.BatchNorm2d(out_channels * num_subset)
        self.bn = nn.BatchNorm2d(out_channels)
        self.relu = nn.ReLU()

        self.linear_weight = nn.Parameter(
            torch.zeros(in_channels, out_channels * num_subset), requires_grad=True
        )
        self.linear_bias = nn.Parameter(
            torch.zeros(1, out_channels * num_subset, 1, 1), requires_grad=True
        )
        self.eye_list = nn.Parameter(
            torch.stack([torch.eye(num_points) for _ in range(out_channels)]),
            requires_grad=False,
        )

        for module in self.modules():
            if isinstance(module, nn.Conv2d):
                _conv_init(module)
            elif isinstance(module, nn.BatchNorm2d):
                _bn_init(module, 1)

        _bn_init(self.bn, 1e-6)
        nn.init.normal_(self.linear_weight, 0, math.sqrt(0.5 / (out_channels * num_subset)))
        nn.init.constant_(self.linear_bias, 1e-6)

    def norm(self, adj: torch.Tensor) -> torch.Tensor:
        b, c, h, w = adj.size()
        adj_flat = adj.view(c, self.num_points, self.num_points)
        d_list = torch.sum(adj_flat, 1).view(c, 1, self.num_points)
        d_inv = (d_list + 0.001) ** (-1)
        d_mat = self.eye_list * d_inv
        return torch.bmm(adj_flat, d_mat).view(b, c, h, w)

    def forward(self, x0: torch.Tensor) -> torch.Tensor:
        learn_adj = self.decoupled_A.repeat(1, self.out_channels // self.groups, 1, 1)
        normed_adj = torch.cat(
            [
                self.norm(learn_adj[0:1, ...]),
                self.norm(learn_adj[1:2, ...]),
                self.norm(learn_adj[2:3, ...]),
            ],
            0,
        )
        x = torch.einsum("nctw,cd->ndtw", (x0, self.linear_weight)).contiguous()
        x = x + self.linear_bias
        x = self.bn0(x)

        n, kc, t, v = x.size()
        x = x.view(n, self.num_subset, kc // self.num_subset, t, v)
        x = torch.einsum("nkctv,kcvw->nctw", (x, normed_adj))
        x = self.bn(x)
        x += self.down(x0)
        return self.relu(x)


class DecoupledGCN_TCN_unit(nn.Module):
    """Combined DecoupledGCN + Spatial/Temporal/Channel Attention + TCN residual block."""

    def __init__(
        self,
        in_channels: int,
        out_channels: int,
        adj: np.ndarray,
        groups: int,
        num_points: int,
        block_size: int,
        drop_size: float,
        stride: int = 1,
        residual: bool = True,
        use_attention: bool = True,
    ):
        super().__init__()
        num_joints = adj.shape[-1]
        self.gcn1 = DecoupledGCNUnit(in_channels, out_channels, adj, groups, num_points)
        self.tcn1 = TCNUnit(
            out_channels,
            out_channels,
            stride=stride,
            num_points=num_points,
            drop_size=drop_size,
        )
        self.relu = nn.ReLU()
        self.A = nn.Parameter(
            torch.tensor(
                np.sum(np.reshape(adj.astype(np.float32), [3, num_points, num_points]), axis=0),
                dtype=torch.float32,
            ),
            requires_grad=False,
        )

        if not residual:
            self.residual = lambda x: 0
        elif (in_channels == out_channels) and (stride == 1):
            self.residual = lambda x: x
        else:
            self.residual = TCNUnit(
                in_channels, out_channels, kernel_size=1, stride=stride, use_drop=False
            )

        self.drop_spatial = DropGraphSpatial(num_points=num_points, drop_size=drop_size)
        self.drop_temporal = DropGraphTemporal(block_size=block_size)

        self.use_attention = use_attention
        if self.use_attention:
            self.sigmoid = nn.Sigmoid()
            self.conv_ta = nn.Conv1d(out_channels, 1, 9, padding=4)
            nn.init.constant_(self.conv_ta.weight, 0)
            nn.init.constant_(self.conv_ta.bias, 0)

            ker_jpt = num_joints - 1 if not num_joints % 2 else num_joints
            pad = (ker_jpt - 1) // 2
            self.conv_sa = nn.Conv1d(out_channels, 1, ker_jpt, padding=pad)
            nn.init.xavier_normal_(self.conv_sa.weight)
            nn.init.constant_(self.conv_sa.bias, 0)

            reduction = 2
            self.fc1c = nn.Linear(out_channels, out_channels // reduction)
            self.fc2c = nn.Linear(out_channels // reduction, out_channels)
            nn.init.kaiming_normal_(self.fc1c.weight)
            nn.init.constant_(self.fc1c.bias, 0)
            nn.init.constant_(self.fc2c.weight, 0)
            nn.init.constant_(self.fc2c.bias, 0)

    def forward(self, x: torch.Tensor, keep_prob: float) -> torch.Tensor:
        y = self.gcn1(x)
        if self.use_attention:
            se = y.mean(-2)
            y = y * self.sigmoid(self.conv_sa(se)).unsqueeze(-2) + y

            se = y.mean(-1)
            y = y * self.sigmoid(self.conv_ta(se)).unsqueeze(-1) + y

            se = y.mean(-1).mean(-1)
            se = self.relu(self.fc1c(se))
            y = y * self.sigmoid(self.fc2c(se)).unsqueeze(-1).unsqueeze(-1) + y

        y = self.tcn1(y, keep_prob, self.A)
        x_skip = self.residual(x)
        x_skip = self.drop_spatial(x_skip, keep_prob, self.A)
        x_skip = self.drop_temporal(x_skip, keep_prob)
        return self.relu(y + x_skip)


class DecoupledGCN(nn.Module):
    """10-layer DecoupledGCN encoder matching OpenHands DecoupledGCN."""

    def __init__(
        self,
        in_channels: int,
        graph_args: dict,
        groups: int = 8,
        block_size: int = 41,
        n_out_features: int = 256,
    ):
        super().__init__()
        num_points = int(graph_args["num_nodes"])
        inward_edges = [list(edge) for edge in graph_args["inward_edges"]]

        self.graph = SpatialGraph(num_points, inward_edges)
        adj = self.graph.A
        self.data_bn = nn.BatchNorm1d(in_channels * num_points)

        drop_size = _find_drop_size(self.graph.num_nodes, len(self.graph.inward_edges))
        self.l1 = DecoupledGCN_TCN_unit(
            in_channels, 64, adj, groups, num_points, block_size, drop_size=drop_size, residual=False
        )
        self.l2 = DecoupledGCN_TCN_unit(64, 64, adj, groups, num_points, block_size, drop_size=drop_size)
        self.l3 = DecoupledGCN_TCN_unit(64, 64, adj, groups, num_points, block_size, drop_size=drop_size)
        self.l4 = DecoupledGCN_TCN_unit(64, 64, adj, groups, num_points, block_size, drop_size=drop_size)
        self.l5 = DecoupledGCN_TCN_unit(
            64, 128, adj, groups, num_points, block_size, drop_size=drop_size, stride=2
        )
        self.l6 = DecoupledGCN_TCN_unit(128, 128, adj, groups, num_points, block_size, drop_size=drop_size)
        self.l7 = DecoupledGCN_TCN_unit(128, 128, adj, groups, num_points, block_size, drop_size=drop_size)
        self.l8 = DecoupledGCN_TCN_unit(
            128, 256, adj, groups, num_points, block_size, drop_size=drop_size, stride=2
        )
        self.l9 = DecoupledGCN_TCN_unit(256, 256, adj, groups, num_points, block_size, drop_size=drop_size)
        self.n_out_features = n_out_features
        self.l10 = DecoupledGCN_TCN_unit(
            256, self.n_out_features, adj, groups, num_points, block_size, drop_size=drop_size
        )
        _bn_init(self.data_bn, 1)

    def forward(self, x: torch.Tensor, keep_prob: float = 0.9) -> torch.Tensor:
        n, c, t, v = x.size()
        x = x.permute(0, 3, 1, 2).contiguous().view(n, v * c, t)
        x = self.data_bn(x)
        x = x.view(n, v, c, t).permute(0, 2, 3, 1).contiguous()
        x = self.l1(x, 1.0)
        x = self.l2(x, 1.0)
        x = self.l3(x, 1.0)
        x = self.l4(x, 1.0)
        x = self.l5(x, 1.0)
        x = self.l6(x, 1.0)
        x = self.l7(x, keep_prob)
        x = self.l8(x, keep_prob)
        x = self.l9(x, keep_prob)
        x = self.l10(x, keep_prob)
        c_new = x.size(1)
        return x.reshape(n, c_new, -1).mean(2)


class FC(nn.Module):
    """Fully connected classification head matching OpenHands FC."""

    def __init__(
        self,
        n_features: int,
        num_class: int,
        dropout_ratio: float = 0.0,
        batch_norm: bool = False,
    ):
        super().__init__()
        self.dropout = nn.Dropout(p=dropout_ratio)
        self.bn = nn.BatchNorm1d(n_features) if batch_norm else None
        if self.bn is not None:
            self.bn.weight.data.fill_(1)
            self.bn.bias.data.zero_()
        self.classifier = nn.Linear(n_features, num_class)
        nn.init.normal_(self.classifier.weight, 0, math.sqrt(2.0 / num_class))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.dropout(x)
        if self.bn is not None:
            x = self.bn(x)
        return self.classifier(x)


class OpenHandsSLGCN(nn.Module):
    """Lightning-compatible wrapper holding `.model` (Network) or encoder/decoder directly."""

    def __init__(self, encoder: DecoupledGCN, decoder: FC):
        super().__init__()
        self.encoder = encoder
        self.decoder = decoder

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.decoder(self.encoder(x))


def build_slgcn_model_from_config(config_path: str | Path, num_classes: int) -> OpenHandsSLGCN:
    """Instantiate CPU SL-GCN model cleanly from OpenHands config.yaml."""
    cfg = OmegaConf.load(str(config_path))
    encoder_cfg = OmegaConf.to_container(cfg.model.encoder, resolve=True)
    decoder_cfg = OmegaConf.to_container(cfg.model.decoder, resolve=True)

    if encoder_cfg["type"] != "decoupled-gcn":
        raise ValueError(f"Expected decoupled-gcn encoder, got {encoder_cfg['type']!r}")
    if decoder_cfg["type"] != "fc":
        raise ValueError(f"Expected fc decoder, got {decoder_cfg['type']!r}")

    encoder = DecoupledGCN(in_channels=COORDINATE_CHANNELS, **encoder_cfg["params"])
    decoder = FC(
        n_features=encoder.n_out_features,
        num_class=num_classes,
        **decoder_cfg["params"],
    )
    model = OpenHandsSLGCN(encoder=encoder, decoder=decoder)
    model.to(torch.device("cpu"))
    model.eval()
    return model


def validate_and_normalize_state_dict(
    payload: object,
    expected_state_dict: dict[str, torch.Tensor],
) -> dict[str, torch.Tensor]:
    """Validate strict key, shape, dtype, and finiteness parity against expected model tensors."""
    if not isinstance(payload, dict):
        raise SafeCheckpointLoadError("Checkpoint payload is not a dictionary.")

    raw_sd = payload["state_dict"] if "state_dict" in payload else payload
    if not isinstance(raw_sd, dict) or not raw_sd:
        raise SafeCheckpointLoadError("Checkpoint does not contain a non-empty tensor state_dict.")

    normalized: dict[str, torch.Tensor] = {}
    for key, value in raw_sd.items():
        if not isinstance(key, str) or not isinstance(value, torch.Tensor):
            raise SafeCheckpointLoadError(f"Non-tensor entry in state_dict for key {key!r}.")
        clean_key = key[len("model.") :] if key.startswith("model.") else key
        if clean_key not in expected_state_dict:
            raise SafeCheckpointLoadError(f"Unexpected parameter key in checkpoint: {clean_key!r}")

        expected_tensor = expected_state_dict[clean_key]
        if value.shape != expected_tensor.shape or value.dtype != expected_tensor.dtype:
            raise SafeCheckpointLoadError(
                f"Tensor mismatch for {clean_key!r}: got shape={tuple(value.shape)} "
                f"dtype={value.dtype}, expected shape={tuple(expected_tensor.shape)} "
                f"dtype={expected_tensor.dtype}"
            )
        cpu_tensor = value.detach().cpu().clone()
        if cpu_tensor.is_floating_point() and not torch.isfinite(cpu_tensor).all():
            raise SafeCheckpointLoadError(f"Non-finite values detected in parameter {clean_key!r}.")
        normalized[clean_key] = cpu_tensor

    missing = set(expected_state_dict.keys()) - set(normalized.keys())
    if missing:
        raise SafeCheckpointLoadError(f"Missing required parameters in checkpoint: {sorted(missing)}")

    return normalized


def load_slgcn_safely(
    config_path: str | Path,
    checkpoint_path: str | Path,
    metadata_csv_path: str | Path,
) -> tuple[OpenHandsSLGCN, list[str]]:
    """
    Build CPU SL-GCN model and attempt strictly safe loading with weights_only=True.

    Never falls back to weights_only=False or extra safe_globals allowlisting.
    Raises SafeCheckpointLoadError on unsafe deserialization, corrupt files,
    or parameter name/shape/dtype/finiteness mismatches.
    """
    vocab = load_include_vocabulary(metadata_csv_path)
    model = build_slgcn_model_from_config(config_path=config_path, num_classes=vocab.num_classes)

    ckpt_file = Path(checkpoint_path)
    if not ckpt_file.is_file():
        raise FileNotFoundError(f"Checkpoint file not found: {ckpt_file}")

    try:
        payload = torch.load(ckpt_file, map_location=torch.device("cpu"), weights_only=True)
    except (UnpicklingError, RuntimeError, EOFError, zipfile.BadZipFile) as exc:
        raise SafeCheckpointLoadError(
            f"Refused unsafe or invalid checkpoint load for {ckpt_file.name}: {exc}"
        ) from exc

    state_dict = validate_and_normalize_state_dict(payload, model.state_dict())
    try:
        model.load_state_dict(state_dict, strict=True)
    except RuntimeError as exc:
        raise SafeCheckpointLoadError(
            f"Strict parameter mismatch between checkpoint and OpenHandsSLGCN: {exc}"
        ) from exc

    model.eval()
    return model, vocab.labels
