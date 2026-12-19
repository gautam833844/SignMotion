"""
Safely extract tensor-only state_dict weights from the official AI4Bharat/OpenHands
INCLUDE SL-GCN PyTorch Lightning checkpoint using scoped inert safe_globals.

Never calls torch.load(..., weights_only=False) and refuses any unexpected pickled global
or instantiation attempt on inert callback class-key placeholders.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import torch

from .metadata import load_include_vocabulary
from .openhands_slgcn import (
    SafeCheckpointLoadError,
    build_slgcn_model_from_config,
    load_slgcn_safely,
    validate_and_normalize_state_dict,
)
from .safe_archive import compute_sha256

EXPECTED_ORIGINAL_CKPT_SHA256 = (
    "28be94666e7941f795078c06d7ce22b2ea16e711c3d811e91cfafcb2b5e73df8"
)

EXPECTED_LIGHTNING_CALLBACK_GLOBALS = frozenset(
    {
        "pytorch_lightning.callbacks.model_checkpoint.ModelCheckpoint",
        "pytorch_lightning.callbacks.early_stopping.EarlyStopping",
    }
)


class _InertModelCheckpointKey:
    """Inert class key token representing Lightning ModelCheckpoint; cannot be instantiated."""

    def __new__(cls, *args, **kwargs):
        raise SafeCheckpointLoadError(
            "Refused instantiation attempt for inert ModelCheckpoint placeholder."
        )


class _InertEarlyStoppingKey:
    """Inert class key token representing Lightning EarlyStopping; cannot be instantiated."""

    def __new__(cls, *args, **kwargs):
        raise SafeCheckpointLoadError(
            "Refused instantiation attempt for inert EarlyStopping placeholder."
        )


@dataclass(frozen=True)
class CleanWeightsExportResult:
    """Provenance and verification record for extracted tensor-only weights."""

    source_ckpt_path: Path
    source_ckpt_sha256: str
    output_weights_path: Path
    output_weights_sha256: str
    output_size_bytes: int
    tensor_count: int


def extract_clean_slgcn_weights(
    source_ckpt_path: str | Path,
    config_path: str | Path,
    metadata_csv_path: str | Path,
    output_weights_path: str | Path,
    expected_source_sha256: str | None = EXPECTED_ORIGINAL_CKPT_SHA256,
) -> CleanWeightsExportResult:
    """
    Convert the official OpenHands SL-GCN Lightning .ckpt into pure tensor weights (.pt)
    loadable via torch.load(..., weights_only=True) without extra allowlisting.
    """
    ckpt_path = Path(source_ckpt_path)
    out_path = Path(output_weights_path)
    if not ckpt_path.is_file():
        raise FileNotFoundError(f"Original checkpoint not found: {ckpt_path}")

    source_sha256 = compute_sha256(ckpt_path)
    if expected_source_sha256 is not None and source_sha256 != expected_source_sha256:
        raise SafeCheckpointLoadError(
            f"Source checkpoint SHA256 mismatch: expected {expected_source_sha256}, got {source_sha256}"
        )

    unsafe_globals = set(torch.serialization.get_unsafe_globals_in_checkpoint(str(ckpt_path)))
    unexpected_globals = unsafe_globals - EXPECTED_LIGHTNING_CALLBACK_GLOBALS
    if unexpected_globals:
        raise SafeCheckpointLoadError(
            f"Refusing checkpoint with unexpected unsafe globals: {sorted(unexpected_globals)}"
        )

    vocab = load_include_vocabulary(metadata_csv_path)
    model = build_slgcn_model_from_config(config_path=config_path, num_classes=vocab.num_classes)

    scoped_allowlist = [
        (_InertModelCheckpointKey, "pytorch_lightning.callbacks.model_checkpoint.ModelCheckpoint"),
        (_InertEarlyStoppingKey, "pytorch_lightning.callbacks.early_stopping.EarlyStopping"),
    ]
    with torch.serialization.safe_globals(scoped_allowlist):
        payload = torch.load(ckpt_path, map_location=torch.device("cpu"), weights_only=True)

    if not isinstance(payload, dict) or "state_dict" not in payload:
        raise SafeCheckpointLoadError("Original checkpoint is missing a dictionary 'state_dict'.")

    clean_state_dict = validate_and_normalize_state_dict(
        {"state_dict": payload["state_dict"]},
        model.state_dict(),
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(".pt.tmp")
    torch.save(clean_state_dict, tmp_path)
    tmp_path.replace(out_path)

    # Confirm converted weights load safely without extra allowlisting and match strict parity.
    load_slgcn_safely(
        config_path=config_path,
        checkpoint_path=out_path,
        metadata_csv_path=metadata_csv_path,
    )

    return CleanWeightsExportResult(
        source_ckpt_path=ckpt_path,
        source_ckpt_sha256=source_sha256,
        output_weights_path=out_path,
        output_weights_sha256=compute_sha256(out_path),
        output_size_bytes=out_path.stat().st_size,
        tensor_count=len(clean_state_dict),
    )


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    result = extract_clean_slgcn_weights(
        source_ckpt_path=root / "models" / "include_slgcn" / "include" / "sl_gcn" / "epoch=112-step=12203.ckpt",
        config_path=root / "models" / "include_slgcn" / "include" / "sl_gcn" / "config.yaml",
        metadata_csv_path=root / "models" / "include_metadata" / "Train_Test_Split" / "train_include.csv",
        output_weights_path=root / "models" / "include_slgcn_weights.pt",
    )
    print("CLEAN_WEIGHTS_EXPORTED:")
    print(f"  source: {result.source_ckpt_path}")
    print(f"  source_sha256: {result.source_ckpt_sha256}")
    print(f"  output: {result.output_weights_path}")
    print(f"  output_size_bytes: {result.output_size_bytes}")
    print(f"  output_sha256: {result.output_weights_sha256}")
    print(f"  tensor_count: {result.tensor_count}")
