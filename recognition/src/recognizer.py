"""Isolated Indian Sign Language recognition service using OpenHands SL-GCN (INCLUDE-263)."""

from __future__ import annotations

import time
from dataclasses import asdict, dataclass
from pathlib import Path

import torch

from .landmark_extractor import HolisticLandmarkExtractor, LandmarkExtractionResult
from .metadata import Vocabulary, load_include_vocabulary
from .openhands_slgcn import OpenHandsSLGCN, load_slgcn_safely
from .preprocessing import prepare_slgcn_input
from .video_reader import (
    DEFAULT_MAX_DIMENSION,
    DEFAULT_MAX_VIDEO_DURATION_SECONDS,
    DEFAULT_MAX_VIDEO_SIZE_BYTES,
    VideoReadResult,
    read_video_frames,
)

DEFAULT_MODEL_IDENTIFIER = "AI4Bharat/OpenHands-SL-GCN-INCLUDE-263"

BASE_SCOPE_WARNINGS: tuple[str, ...] = (
    "Scope is limited to 263 isolated Indian Sign Language (ISL) word glosses from the INCLUDE dataset.",
    "Model prediction scores are softmax probabilities, not calibrated confidence or verified accuracy.",
    "Out-of-vocabulary signs, continuous sentences, other sign languages (e.g., ASL/JSL), and animated videos cannot be reliably identified.",
)


@dataclass(frozen=True)
class RecognitionThresholds:
    """Configurable provisional quality and uncertainty thresholds."""

    min_usable_frames: int = 8
    min_pose_coverage: float = 0.50
    min_any_hand_coverage: float = 0.25
    min_shoulder_span: float = 0.02
    min_coord_std: float = 1e-4
    min_confidence_threshold: float = 0.40
    min_confidence_margin: float = 0.10


@dataclass(frozen=True)
class PredictionCandidate:
    """Ranked candidate class and softmax probability."""

    rank: int
    label: str
    raw_gloss: str
    class_id: int
    score: float

    def to_dict(self) -> dict[str, int | float | str]:
        return {
            "rank": self.rank,
            "label": self.label,
            "rawGloss": self.raw_gloss,
            "classId": self.class_id,
            "score": round(self.score, 6),
        }


@dataclass(frozen=True)
class RecognitionResult:
    """Structured output contract returned for sign-language video recognition."""

    recognition_status: str
    predicted_sign: str | None
    prediction_score: float | None
    top_predictions: list[PredictionCandidate]
    language_scope: str
    frames_processed: int
    detection_coverage: dict[str, int | float]
    video_metadata: dict[str, object]
    processing_time_ms: float
    stage_timings_ms: dict[str, float]
    model_identifier: str
    num_classes: int
    weights_file: str
    thresholds: dict[str, int | float]
    warnings: list[str]

    def to_dict(self) -> dict[str, object]:
        return {
            "recognitionStatus": self.recognition_status,
            "predictedSign": self.predicted_sign,
            "predictionScore": (
                round(self.prediction_score, 6)
                if self.prediction_score is not None
                else None
            ),
            "topPredictions": [c.to_dict() for c in self.top_predictions],
            "languageScope": self.language_scope,
            "framesProcessed": self.frames_processed,
            "detectionCoverage": self.detection_coverage,
            "videoMetadata": self.video_metadata,
            "processingTimeMs": round(self.processing_time_ms, 2),
            "stageTimingsMs": self.stage_timings_ms,
            "model": {
                "identifier": self.model_identifier,
                "numClasses": self.num_classes,
                "weightsFile": self.weights_file,
            },
            "thresholds": self.thresholds,
            "warnings": self.warnings,
        }


class SignLanguageRecognizer:
    """End-to-end CPU sign recognizer combining OpenCV, MediaPipe Holistic, and SL-GCN."""

    def __init__(
        self,
        *,
        config_path: str | Path | None = None,
        weights_path: str | Path | None = None,
        metadata_csv_path: str | Path | None = None,
        thresholds: RecognitionThresholds | None = None,
        model_complexity: int = 2,
        max_dimension: int = DEFAULT_MAX_DIMENSION,
    ) -> None:
        root = Path(__file__).resolve().parents[1]
        self.config_path = (
            Path(config_path)
            if config_path is not None
            else root / "models" / "include_slgcn" / "include" / "sl_gcn" / "config.yaml"
        )
        self.weights_path = (
            Path(weights_path)
            if weights_path is not None
            else root / "models" / "include_slgcn_weights.pt"
        )
        self.metadata_csv_path = (
            Path(metadata_csv_path)
            if metadata_csv_path is not None
            else root / "models" / "include_metadata" / "Train_Test_Split" / "train_include.csv"
        )
        self.thresholds = thresholds or RecognitionThresholds()
        self.max_dimension = max_dimension
        self.model_complexity = model_complexity
        self.vocabulary: Vocabulary = load_include_vocabulary(self.metadata_csv_path)
        self.model: OpenHandsSLGCN
        self.model, _labels = load_slgcn_safely(
            config_path=self.config_path,
            checkpoint_path=self.weights_path,
            metadata_csv_path=self.metadata_csv_path,
        )
        self.model.eval()
        self.extractor = HolisticLandmarkExtractor(model_complexity=model_complexity)

    def _build_video_metadata(self, video_result: VideoReadResult) -> dict[str, object]:
        return {
            "containerFormat": video_result.container_format,
            "fileSizeBytes": video_result.file_size_bytes,
            "fps": video_result.fps,
            "durationSeconds": video_result.duration_seconds,
            "analyzedDurationSeconds": video_result.analyzed_duration_seconds,
            "trimApplied": video_result.trim_applied,
            "trimRange": (
                {
                    "startSeconds": video_result.trim_range[0],
                    "endSeconds": video_result.trim_range[1],
                }
                if video_result.trim_range is not None
                else None
            ),
            "originalResolution": {
                "width": video_result.original_resolution[0],
                "height": video_result.original_resolution[1],
            },
            "processedResolution": {
                "width": video_result.processed_resolution[0],
                "height": video_result.processed_resolution[1],
            },
            "totalFramesDecoded": video_result.total_frames_decoded,
            "temporalSampled": video_result.temporal_sampled,
        }

    def _rejected_result(
        self,
        *,
        status: str,
        reason: str,
        video_result: VideoReadResult,
        landmarks: LandmarkExtractionResult,
        start_time: float,
        stage_timings_ms: dict[str, float],
    ) -> RecognitionResult:
        warnings = [reason, *BASE_SCOPE_WARNINGS]
        total_ms = (time.perf_counter() - start_time) * 1000.0
        timings = {**stage_timings_ms, "totalMs": round(total_ms, 2)}
        return RecognitionResult(
            recognition_status=status,
            predicted_sign=None,
            prediction_score=None,
            top_predictions=[],
            language_scope="ISL",
            frames_processed=video_result.frames_kept,
            detection_coverage=landmarks.coverage.to_dict(),
            video_metadata=self._build_video_metadata(video_result),
            processing_time_ms=total_ms,
            stage_timings_ms=timings,
            model_identifier=DEFAULT_MODEL_IDENTIFIER,
            num_classes=self.vocabulary.num_classes,
            weights_file=self.weights_path.name,
            thresholds=asdict(self.thresholds),
            warnings=warnings,
        )

    def recognize_landmarks(
        self,
        video_result: VideoReadResult,
        landmarks: LandmarkExtractionResult,
        *,
        top_k: int = 5,
        start_time: float | None = None,
        decode_ms: float = 0.0,
        extraction_ms: float = 0.0,
    ) -> RecognitionResult:
        """Evaluate landmark quality gates, run SL-GCN CPU inference, and build result."""
        t0 = time.perf_counter() if start_time is None else start_time
        cov = landmarks.coverage
        cfg = self.thresholds
        stage_timings_ms: dict[str, float] = {
            "decodeMs": round(decode_ms, 2),
            "landmarkExtractionMs": round(extraction_ms, 2),
            "preprocessingMs": 0.0,
            "modelInferenceMs": 0.0,
        }

        if cov.pose_detected_frames == 0:
            return self._rejected_result(
                status="no_person_detected",
                reason="No human pose landmarks were detected in any frame.",
                video_result=video_result,
                landmarks=landmarks,
                start_time=t0,
                stage_timings_ms=stage_timings_ms,
            )

        if cov.pose_coverage < cfg.min_pose_coverage:
            return self._rejected_result(
                status="insufficient_pose_coverage",
                reason=(
                    f"Pose detection coverage ({cov.pose_coverage:.2f}) is below "
                    f"provisional threshold ({cfg.min_pose_coverage:.2f})."
                ),
                video_result=video_result,
                landmarks=landmarks,
                start_time=t0,
                stage_timings_ms=stage_timings_ms,
            )

        if cov.any_hand_coverage < cfg.min_any_hand_coverage:
            return self._rejected_result(
                status="insufficient_hand_coverage",
                reason=(
                    f"Hand detection coverage ({cov.any_hand_coverage:.2f}) is below "
                    f"provisional threshold ({cfg.min_any_hand_coverage:.2f})."
                ),
                video_result=video_result,
                landmarks=landmarks,
                start_time=t0,
                stage_timings_ms=stage_timings_ms,
            )

        if cov.usable_frames < cfg.min_usable_frames:
            return self._rejected_result(
                status="insufficient_usable_frames",
                reason=(
                    f"Usable pose+hand frames ({cov.usable_frames}) are below "
                    f"provisional threshold ({cfg.min_usable_frames})."
                ),
                video_result=video_result,
                landmarks=landmarks,
                start_time=t0,
                stage_timings_ms=stage_timings_ms,
            )

        if cov.mean_shoulder_span < cfg.min_shoulder_span:
            return self._rejected_result(
                status="degenerate_skeleton",
                reason=(
                    f"Mean normalized shoulder span ({cov.mean_shoulder_span:.4f}) is below "
                    f"minimum skeletal threshold ({cfg.min_shoulder_span:.4f})."
                ),
                video_result=video_result,
                landmarks=landmarks,
                start_time=t0,
                stage_timings_ms=stage_timings_ms,
            )

        t_prep = time.perf_counter()
        try:
            input_tensor, coord_std = prepare_slgcn_input(landmarks.keypoints)
        except ValueError as exc:
            stage_timings_ms["preprocessingMs"] = round((time.perf_counter() - t_prep) * 1000.0, 2)
            return self._rejected_result(
                status="degenerate_skeleton",
                reason=f"Invalid skeletal coordinates after normalization: {exc}",
                video_result=video_result,
                landmarks=landmarks,
                start_time=t0,
                stage_timings_ms=stage_timings_ms,
            )
        stage_timings_ms["preprocessingMs"] = round((time.perf_counter() - t_prep) * 1000.0, 2)

        if coord_std < cfg.min_coord_std:
            return self._rejected_result(
                status="degenerate_skeleton",
                reason=(
                    f"Normalized skeletal coordinate variation ({coord_std:.6f}) is below "
                    f"minimum threshold ({cfg.min_coord_std:.6f})."
                ),
                video_result=video_result,
                landmarks=landmarks,
                start_time=t0,
                stage_timings_ms=stage_timings_ms,
            )

        t_inf = time.perf_counter()
        with torch.inference_mode():
            logits = self.model(input_tensor)
            probs = torch.softmax(logits[0], dim=-1)
        stage_timings_ms["modelInferenceMs"] = round((time.perf_counter() - t_inf) * 1000.0, 2)

        k = min(top_k, self.vocabulary.num_classes)
        top_probs, top_ids = torch.topk(probs, k=k)
        candidates = [
            PredictionCandidate(
                rank=rank_idx + 1,
                label=self.vocabulary.id_to_label[int(cls_id)],
                raw_gloss=self.vocabulary.id_to_gloss[int(cls_id)],
                class_id=int(cls_id),
                score=float(prob),
            )
            for rank_idx, (cls_id, prob) in enumerate(zip(top_ids, top_probs))
        ]

        top1 = candidates[0]
        top2_score = candidates[1].score if len(candidates) > 1 else 0.0
        warnings: list[str] = []

        if top1.score < cfg.min_confidence_threshold:
            status = "uncertain"
            predicted_sign = None
            warnings.append(
                f"Top prediction score ({top1.score:.4f}) is below provisional threshold "
                f"({cfg.min_confidence_threshold:.2f}); sign prediction treated as uncertain."
            )
        else:
            status = "recognized"
            predicted_sign = top1.label
            if (top1.score - top2_score) < cfg.min_confidence_margin:
                warnings.append(
                    f"Narrow score margin ({top1.score - top2_score:.4f}) between top-1 and top-2 candidates."
                )

        if video_result.temporal_sampled:
            warnings.append(
                f"High-FPS video was uniformly bounded from {video_result.total_frames_decoded} "
                f"to {video_result.frames_kept} frames."
            )

        warnings.extend(BASE_SCOPE_WARNINGS)
        total_ms = (time.perf_counter() - t0) * 1000.0
        stage_timings_ms["totalMs"] = round(total_ms, 2)

        return RecognitionResult(
            recognition_status=status,
            predicted_sign=predicted_sign,
            prediction_score=top1.score,
            top_predictions=candidates,
            language_scope="ISL",
            frames_processed=video_result.frames_kept,
            detection_coverage=cov.to_dict(),
            video_metadata=self._build_video_metadata(video_result),
            processing_time_ms=total_ms,
            stage_timings_ms=stage_timings_ms,
            model_identifier=DEFAULT_MODEL_IDENTIFIER,
            num_classes=self.vocabulary.num_classes,
            weights_file=self.weights_path.name,
            thresholds=asdict(cfg),
            warnings=warnings,
        )

    def recognize_video(
        self,
        video_path: str | Path,
        *,
        max_size_bytes: int = DEFAULT_MAX_VIDEO_SIZE_BYTES,
        max_duration_seconds: float = DEFAULT_MAX_VIDEO_DURATION_SECONDS,
        max_dimension: int | None = None,
        allowed_formats: tuple[str, ...] = ("mp4", "webm"),
        top_k: int = 5,
        trim_start_seconds: float | None = None,
        trim_end_seconds: float | None = None,
    ) -> RecognitionResult:
        """Validate video, extract MediaPipe Holistic landmarks, and recognize isolated ISL sign."""
        start_time = time.perf_counter()
        t_dec = time.perf_counter()
        video_result = read_video_frames(
            video_path,
            max_size_bytes=max_size_bytes,
            max_duration_seconds=max_duration_seconds,
            max_dimension=self.max_dimension if max_dimension is None else max_dimension,
            allowed_formats=allowed_formats,
            trim_start_seconds=trim_start_seconds,
            trim_end_seconds=trim_end_seconds,
        )
        decode_ms = (time.perf_counter() - t_dec) * 1000.0

        t_ext = time.perf_counter()
        landmarks = self.extractor.extract(video_result.frames_rgb)
        extraction_ms = (time.perf_counter() - t_ext) * 1000.0

        return self.recognize_landmarks(
            video_result,
            landmarks,
            top_k=top_k,
            start_time=start_time,
            decode_ms=decode_ms,
            extraction_ms=extraction_ms,
        )
