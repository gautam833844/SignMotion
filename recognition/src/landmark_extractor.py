"""MediaPipe Holistic landmark extraction matching AI4Bharat OpenHands preprocessing."""

from __future__ import annotations

from dataclasses import dataclass

import mediapipe as mp
import numpy as np

from .preprocessing import (
    MINIMAL_27_KEYPOINT_INDICES,
    SHOULDER_REFERENCE_INDEXES,
    TOTAL_HOLISTIC_NON_FACE_LANDMARKS,
)

NUM_BODY_LANDMARKS = 33
NUM_HAND_LANDMARKS = 21


@dataclass(frozen=True)
class DetectionCoverage:
    """Detection coverage statistics across processed RGB frames."""

    total_frames: int
    pose_detected_frames: int
    left_hand_detected_frames: int
    right_hand_detected_frames: int
    any_hand_detected_frames: int
    both_hands_detected_frames: int
    usable_frames: int
    pose_coverage: float
    left_hand_coverage: float
    right_hand_coverage: float
    any_hand_coverage: float
    usable_frame_ratio: float
    mean_shoulder_span: float

    def to_dict(self) -> dict[str, int | float]:
        return {
            "totalFrames": self.total_frames,
            "poseDetectedFrames": self.pose_detected_frames,
            "leftHandDetectedFrames": self.left_hand_detected_frames,
            "rightHandDetectedFrames": self.right_hand_detected_frames,
            "anyHandDetectedFrames": self.any_hand_detected_frames,
            "bothHandsDetectedFrames": self.both_hands_detected_frames,
            "usableFrames": self.usable_frames,
            "poseCoverage": round(self.pose_coverage, 4),
            "leftHandCoverage": round(self.left_hand_coverage, 4),
            "rightHandCoverage": round(self.right_hand_coverage, 4),
            "anyHandCoverage": round(self.any_hand_coverage, 4),
            "usableFrameRatio": round(self.usable_frame_ratio, 4),
            "meanShoulderSpan": round(self.mean_shoulder_span, 4),
        }


@dataclass(frozen=True)
class LandmarkExtractionResult:
    """Sequential (T, 75, 3) Holistic landmarks, confidences, and coverage metrics."""

    keypoints: np.ndarray
    confidences: np.ndarray
    coverage: DetectionCoverage


def _extract_body_landmarks(component: object) -> tuple[np.ndarray, np.ndarray, bool]:
    """Extract 33 body coordinates & visibility; zero-filled without invention when undetected."""
    if component is None or not getattr(component, "landmark", None):
        return (
            np.zeros((NUM_BODY_LANDMARKS, 3), dtype=np.float32),
            np.zeros(NUM_BODY_LANDMARKS, dtype=np.float32),
            False,
        )
    landmarks = component.landmark
    coords = np.array([[lm.x, lm.y, lm.z] for lm in landmarks], dtype=np.float32)
    vis = np.array([lm.visibility for lm in landmarks], dtype=np.float32)
    return coords, vis, True


def _extract_hand_landmarks(component: object) -> tuple[np.ndarray, np.ndarray, bool]:
    """Extract 21 hand coordinates; zero-filled without invention when undetected."""
    if component is None or not getattr(component, "landmark", None):
        return (
            np.zeros((NUM_HAND_LANDMARKS, 3), dtype=np.float32),
            np.zeros(NUM_HAND_LANDMARKS, dtype=np.float32),
            False,
        )
    landmarks = component.landmark
    coords = np.array([[lm.x, lm.y, lm.z] for lm in landmarks], dtype=np.float32)
    conf = np.ones(NUM_HAND_LANDMARKS, dtype=np.float32)
    return coords, conf, True


class HolisticLandmarkExtractor:
    """
    Stateful MediaPipe Holistic landmark extractor aligned with OpenHands MediaPipePoseGenerator.

    Preserves frame order, left/right handedness, and 75 non-face landmark concatenation
    (33 pose + 21 left hand + 21 right hand), filling missing landmarks strictly with zeros.
    """

    def __init__(
        self,
        *,
        model_complexity: int = 2,
        min_detection_confidence: float = 0.5,
        min_tracking_confidence: float = 0.5,
    ) -> None:
        self.model_complexity = model_complexity
        self.min_detection_confidence = min_detection_confidence
        self.min_tracking_confidence = min_tracking_confidence

    def extract(self, frames_rgb: np.ndarray) -> LandmarkExtractionResult:
        """Process sequential RGB frames `(T, H, W, 3)` and return `(T, 75, 3)` keypoints."""
        if frames_rgb.ndim != 4 or frames_rgb.shape[-1] != 3:
            raise ValueError(
                f"Expected RGB frame tensor (T, H, W, 3), got {tuple(frames_rgb.shape)}"
            )
        total_frames = int(frames_rgb.shape[0])
        if total_frames < 1:
            raise ValueError("Cannot extract landmarks from empty frame sequence.")

        frame_keypoints: list[np.ndarray] = []
        frame_confs: list[np.ndarray] = []
        pose_count = 0
        lh_count = 0
        rh_count = 0
        any_hand_count = 0
        both_hands_count = 0
        usable_count = 0
        shoulder_spans: list[float] = []

        # Shoulder indices in the 75-landmark Holistic array match indices 11 and 12 of pose.
        pose_left_shoulder_idx = MINIMAL_27_KEYPOINT_INDICES[SHOULDER_REFERENCE_INDEXES[0]]
        pose_right_shoulder_idx = MINIMAL_27_KEYPOINT_INDICES[SHOULDER_REFERENCE_INDEXES[1]]

        with mp.solutions.holistic.Holistic(
            static_image_mode=False,
            model_complexity=self.model_complexity,
            min_detection_confidence=self.min_detection_confidence,
            min_tracking_confidence=self.min_tracking_confidence,
        ) as holistic:
            for frame_rgb in frames_rgb:
                contiguous = np.ascontiguousarray(frame_rgb, dtype=np.uint8)
                results = holistic.process(contiguous)

                body_kps, body_conf, has_pose = _extract_body_landmarks(results.pose_landmarks)
                lh_kps, lh_conf, has_lh = _extract_hand_landmarks(results.left_hand_landmarks)
                rh_kps, rh_conf, has_rh = _extract_hand_landmarks(results.right_hand_landmarks)

                combined_kps = np.concatenate([body_kps, lh_kps, rh_kps], axis=0)
                combined_conf = np.concatenate([body_conf, lh_conf, rh_conf], axis=0)
                assert combined_kps.shape == (TOTAL_HOLISTIC_NON_FACE_LANDMARKS, 3)

                frame_keypoints.append(combined_kps)
                frame_confs.append(combined_conf)

                if has_pose:
                    pose_count += 1
                    p1 = combined_kps[pose_left_shoulder_idx, :2]
                    p2 = combined_kps[pose_right_shoulder_idx, :2]
                    shoulder_spans.append(float(np.linalg.norm(p1 - p2)))
                if has_lh:
                    lh_count += 1
                if has_rh:
                    rh_count += 1
                if has_lh or has_rh:
                    any_hand_count += 1
                if has_lh and has_rh:
                    both_hands_count += 1
                if has_pose and (has_lh or has_rh):
                    usable_count += 1

        keypoints = np.stack(frame_keypoints, axis=0)
        confidences = np.stack(frame_confs, axis=0)
        mean_span = float(np.mean(shoulder_spans)) if shoulder_spans else 0.0

        coverage = DetectionCoverage(
            total_frames=total_frames,
            pose_detected_frames=pose_count,
            left_hand_detected_frames=lh_count,
            right_hand_detected_frames=rh_count,
            any_hand_detected_frames=any_hand_count,
            both_hands_detected_frames=both_hands_count,
            usable_frames=usable_count,
            pose_coverage=pose_count / total_frames,
            left_hand_coverage=lh_count / total_frames,
            right_hand_coverage=rh_count / total_frames,
            any_hand_coverage=any_hand_count / total_frames,
            usable_frame_ratio=usable_count / total_frames,
            mean_shoulder_span=mean_span,
        )

        return LandmarkExtractionResult(
            keypoints=keypoints,
            confidences=confidences,
            coverage=coverage,
        )
