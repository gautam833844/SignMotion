"""Pose keypoint selection and normalization aligned with AI4Bharat OpenHands (Apache-2.0)."""

from __future__ import annotations

import numpy as np
import torch

# Landmark layout extracted by OpenHands scripts/mediapipe_extract.py:
#   indices 0..32  -> MediaPipe Holistic pose landmarks (33)
#   indices 33..53 -> MediaPipe Holistic left hand landmarks (21)
#   indices 54..74 -> MediaPipe Holistic right hand landmarks (21)
TOTAL_HOLISTIC_NON_FACE_LANDMARKS = 75

# Exact `mediapipe_holistic_minimal_27` subset from OpenHands pose_transforms.py
MINIMAL_27_KEYPOINT_INDICES: tuple[int, ...] = (
    0, 2, 5, 11, 12, 13, 14,
    33, 37, 38, 41, 42, 45, 46, 49, 50, 53,
    54, 58, 59, 62, 63, 66, 67, 70, 71, 74,
)

# Shoulder indices inside the selected 27-point skeleton (pose landmarks 11 and 12 -> local 3, 4)
SHOULDER_REFERENCE_INDEXES: tuple[int, int] = (3, 4)
COORDINATE_CHANNELS = 2  # x, y coordinates (pose_use_z_axis=False, pose_use_confidence_scores=False)

# Exact 26 inward edges for the 27-node graph from include/sl_gcn/config.yaml
INWARD_EDGES_27: tuple[tuple[int, int], ...] = (
    (2, 0), (1, 0), (0, 3), (0, 4), (3, 5), (4, 6), (5, 7), (6, 17),
    (7, 8), (7, 9), (9, 10), (7, 11), (11, 12), (7, 13), (13, 14), (7, 15), (15, 16),
    (17, 18), (17, 19), (19, 20), (17, 21), (21, 22), (17, 23), (23, 24), (17, 25), (25, 26),
)


def select_minimal_27_keypoints(holistic_keypoints: np.ndarray | torch.Tensor) -> torch.Tensor:
    """
    Convert (T, 75, >=2) Holistic pose+hands keypoints into (2, T, 27) tensor
    matching OpenHands BaseIsolatedDataset + PoseSelect(mediapipe_holistic_minimal_27).
    """
    tensor = torch.as_tensor(holistic_keypoints, dtype=torch.float32)
    if tensor.ndim != 3:
        raise ValueError(f"Expected 3D keypoints (T, V, C), got shape {tuple(tensor.shape)}")
    t_len, num_vertices, num_coords = tensor.shape
    if t_len < 1:
        raise ValueError("Keypoint sequence must contain at least one frame")
    if num_vertices < TOTAL_HOLISTIC_NON_FACE_LANDMARKS:
        raise ValueError(
            f"Expected at least {TOTAL_HOLISTIC_NON_FACE_LANDMARKS} landmarks, got {num_vertices}"
        )
    if num_coords < COORDINATE_CHANNELS:
        raise ValueError(f"Expected at least {COORDINATE_CHANNELS} coordinate dims, got {num_coords}")

    xy_tvc = tensor[:, list(MINIMAL_27_KEYPOINT_INDICES), :COORDINATE_CHANNELS]
    return xy_tvc.permute(2, 0, 1).contiguous()  # (C=2, T, V=27)


def center_and_scale_normalize(
    frames_ctv: torch.Tensor,
    reference_indexes: tuple[int, int] = SHOULDER_REFERENCE_INDEXES,
    scale_factor: float = 1.0,
) -> torch.Tensor:
    """
    Apply clip-level CenterAndScaleNormalize matching OpenHands pose_transforms.py.
    Input and output tensor shapes are (C=2, T, V=27).
    """
    if frames_ctv.ndim != 3 or frames_ctv.shape[0] != COORDINATE_CHANNELS:
        raise ValueError(
            f"Expected tensor shape (2, T, V), got {tuple(frames_ctv.shape)}"
        )

    ind1, ind2 = reference_indexes
    x_tvc = frames_ctv.permute(1, 2, 0).clone()  # (T, V, C)
    points1 = x_tvc[:, ind1, :].reshape(-1, COORDINATE_CHANNELS)
    points2 = x_tvc[:, ind2, :].reshape(-1, COORDINATE_CHANNELS)

    center = torch.mean((points1 + points2) / 2.0, dim=0)
    mean_dist = torch.mean(torch.sqrt(((points1 - points2) ** 2).sum(dim=-1)))

    if torch.isclose(mean_dist, torch.tensor(0.0, dtype=mean_dist.dtype)) or not torch.isfinite(mean_dist):
        return frames_ctv.clone()

    scale = scale_factor / mean_dist
    if not torch.isfinite(scale):
        return frames_ctv.clone()

    x_norm = (x_tvc - center) * scale
    return x_norm.permute(2, 0, 1).contiguous()


def prepare_slgcn_input(
    holistic_keypoints: np.ndarray | torch.Tensor,
) -> tuple[torch.Tensor, float]:
    """
    Build batch-1 CPU SL-GCN input tensor `(1, 2, T, 27)` from `(T, 75, >=2)` keypoints
    and return `(tensor_nctv, normalized_std)` for skeletal sanity verification.
    """
    selected_ctv = select_minimal_27_keypoints(holistic_keypoints)
    normalized_ctv = center_and_scale_normalize(selected_ctv)
    if not torch.isfinite(normalized_ctv).all():
        raise ValueError("Normalized skeletal tensor contains non-finite values.")
    coord_std = float(normalized_ctv.std().item())
    return normalized_ctv.unsqueeze(0).contiguous(), coord_std
