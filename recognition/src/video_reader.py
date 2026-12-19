"""Bounded MP4/WebM video reader and validator matching OpenHands temporal expectations."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

DEFAULT_MAX_VIDEO_SIZE_BYTES = 25 * 1024 * 1024  # 25 MB
DEFAULT_MAX_VIDEO_DURATION_SECONDS = 30.0
DEFAULT_MAX_FRAMES = 300  # Keeps <=10-12s clips at native stride=1 and bounds 30s CPU memory/latency
DEFAULT_MAX_DIMENSION = 960  # Bounds memory for high-res streams while preserving aspect ratio
MIN_READABLE_FRAMES = 2
MIN_VALID_FPS = 1.0
MAX_VALID_FPS = 240.0
TARGET_HIGH_FPS_CAP = 30.0
MIN_TRIM_DURATION_SECONDS = 0.2

_MP4_MAJOR_BRANDS = frozenset(
    {
        b"isom",
        b"iso2",
        b"iso3",
        b"iso4",
        b"iso5",
        b"iso6",
        b"mp41",
        b"mp42",
        b"avc1",
        b"hvc1",
        b"hev1",
        b"M4V ",
        b"M4A ",
        b"dash",
    }
)


class VideoValidationError(ValueError):
    """Raised when an input video violates format, size, duration, or integrity rules."""


@dataclass(frozen=True)
class VideoReadResult:
    """Validated RGB video frames and stream metadata."""

    frames_rgb: np.ndarray
    container_format: str
    file_size_bytes: int
    fps: float
    duration_seconds: float
    original_resolution: tuple[int, int]
    processed_resolution: tuple[int, int]
    total_frames_decoded: int
    frames_kept: int
    temporal_sampled: bool
    analyzed_duration_seconds: float | None = None
    trim_applied: bool = False
    trim_range: tuple[float, float] | None = None

    def __post_init__(self) -> None:
        if self.analyzed_duration_seconds is None:
            object.__setattr__(self, "analyzed_duration_seconds", self.duration_seconds)


def detect_video_container(
    file_path: str | Path,
    allowed_formats: tuple[str, ...] = ("mp4", "webm"),
) -> str:
    """Inspect magic bytes in header to verify actual MP4/WebM (or explicitly allowed MOV) container."""
    path = Path(file_path)
    with open(path, "rb") as handle:
        header = handle.read(64)

    if len(header) < 12:
        raise VideoValidationError("Video file is empty or truncated.")

    detected: str | None = None
    if header[4:8] == b"ftyp":
        major_brand = header[8:12]
        if major_brand == b"qt  ":
            detected = "mov"
        elif major_brand in _MP4_MAJOR_BRANDS or b"mp4" in header[8:64]:
            detected = "mp4"
    elif header[:4] == b"\x1a\x45\xdf\xa3":
        lowered = header.lower()
        if b"webm" in lowered:
            detected = "webm"
        elif b"matroska" in lowered:
            detected = "mkv"

    if detected is None or detected not in allowed_formats:
        raise VideoValidationError(
            f"Unsupported or invalid video container (detected={detected!r}; "
            f"allowed={allowed_formats})."
        )
    return detected


def _resize_if_oversized(frame_rgb: np.ndarray, max_dimension: int) -> np.ndarray:
    """Preserve aspect ratio while bounding maximum pixel dimension to prevent 4K memory spikes."""
    height, width = frame_rgb.shape[:2]
    largest = max(height, width)
    if largest <= max_dimension:
        return frame_rgb
    scale = max_dimension / float(largest)
    new_w = max(1, int(round(width * scale)))
    new_h = max(1, int(round(height * scale)))
    return cv2.resize(frame_rgb, (new_w, new_h), interpolation=cv2.INTER_AREA)


def read_video_frames(
    video_path: str | Path,
    *,
    max_size_bytes: int = DEFAULT_MAX_VIDEO_SIZE_BYTES,
    max_duration_seconds: float = DEFAULT_MAX_VIDEO_DURATION_SECONDS,
    max_frames: int = DEFAULT_MAX_FRAMES,
    max_dimension: int = DEFAULT_MAX_DIMENSION,
    allowed_formats: tuple[str, ...] = ("mp4", "webm"),
    trim_start_seconds: float | None = None,
    trim_end_seconds: float | None = None,
) -> VideoReadResult:
    """
    Validate and decode local video frames in sequential RGB order with guaranteed VideoCapture release.

    Validates the complete video against duration and container rules, applies optional user-selected
    trim boundaries [trim_start_seconds, trim_end_seconds], and applies bounded uniform temporal stride
    only when the analyzed span exceeds `max_frames` or `TARGET_HIGH_FPS_CAP`.
    """
    trim_applied = trim_start_seconds is not None or trim_end_seconds is not None
    if trim_applied:
        if trim_start_seconds is None or trim_end_seconds is None:
            raise VideoValidationError("Both trim_start_seconds and trim_end_seconds must be specified together.")
        if not np.isfinite(trim_start_seconds) or not np.isfinite(trim_end_seconds):
            raise VideoValidationError("Trim boundaries must be finite numbers.")
        if trim_start_seconds < 0.0 or trim_end_seconds <= trim_start_seconds:
            raise VideoValidationError("Trim end time must be strictly greater than non-negative start time.")
        if (trim_end_seconds - trim_start_seconds) < MIN_TRIM_DURATION_SECONDS:
            raise VideoValidationError(
                f"Trimmed segment must be at least {MIN_TRIM_DURATION_SECONDS:.1f}s long."
            )

    path = Path(video_path)
    if not path.exists() or not path.is_file():
        raise VideoValidationError(f"Video file does not exist: {path}")

    file_size = path.stat().st_size
    if file_size <= 0:
        raise VideoValidationError("Video file is empty (0 bytes).")
    if file_size > max_size_bytes:
        raise VideoValidationError(
            f"Video file size ({file_size} bytes) exceeds limit ({max_size_bytes} bytes)."
        )

    container_format = detect_video_container(path, allowed_formats=allowed_formats)

    cap = cv2.VideoCapture(str(path))
    try:
        if not cap.isOpened():
            raise VideoValidationError(f"Unable to open video stream with OpenCV: {path.name}")

        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        header_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)

        if orig_w <= 0 or orig_h <= 0:
            raise VideoValidationError("Video stream has invalid zero frame dimensions.")
        if not np.isfinite(fps) or fps < MIN_VALID_FPS or fps > MAX_VALID_FPS:
            raise VideoValidationError(f"Video stream reports invalid FPS metadata: {fps}.")

        if header_frames > 0:
            estimated_duration = header_frames / fps
            if estimated_duration > max_duration_seconds + 0.05:
                raise VideoValidationError(
                    f"Video duration (~{estimated_duration:.2f}s) exceeds maximum "
                    f"allowed duration of {max_duration_seconds:.2f}s."
                )

        trim_start_idx = int(np.floor(trim_start_seconds * fps)) if trim_applied else 0
        trim_end_idx = int(np.ceil(trim_end_seconds * fps)) if trim_applied else None

        expected_span_frames = (
            max(0, min(header_frames, trim_end_idx) - trim_start_idx)
            if (trim_applied and header_frames > 0 and trim_end_idx is not None)
            else (header_frames if not trim_applied else 0)
        )

        # Preserve native frames within max_frames budget; apply uniform stride on longer clips.
        keep_stride = 1
        temporal_sampled = False
        if expected_span_frames > max_frames or fps > TARGET_HIGH_FPS_CAP + 5.0:
            est_total = (
                expected_span_frames
                if expected_span_frames > 0
                else int(round(max_duration_seconds * fps))
            )
            keep_stride = max(1, int(np.ceil(est_total / float(max_frames))))
            if expected_span_frames > 0 and expected_span_frames <= max_frames and fps <= TARGET_HIGH_FPS_CAP + 5.0:
                keep_stride = 1
            temporal_sampled = keep_stride > 1

        max_allowed_decoded = int(np.ceil(max_duration_seconds * fps)) + 2
        frames: list[np.ndarray] = []
        total_stream_frames = 0
        span_decoded_count = 0

        while True:
            in_trim_window = not trim_applied or (
                total_stream_frames >= trim_start_idx
                and (trim_end_idx is None or total_stream_frames < trim_end_idx)
            )

            if in_trim_window:
                ok, frame_bgr = cap.read()
                if not ok:
                    break
                total_stream_frames += 1
                if total_stream_frames > max_allowed_decoded:
                    actual_duration = total_stream_frames / fps
                    raise VideoValidationError(
                        f"Decoded video duration ({actual_duration:.2f}s) exceeds maximum "
                        f"allowed duration of {max_duration_seconds:.2f}s."
                    )
                if frame_bgr is None or frame_bgr.size == 0:
                    continue

                span_decoded_count += 1
                if (span_decoded_count - 1) % keep_stride != 0:
                    continue
                if len(frames) >= max_frames:
                    temporal_sampled = True
                    continue

                frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
                frame_rgb = _resize_if_oversized(frame_rgb, max_dimension=max_dimension)
                frames.append(frame_rgb)
            else:
                ok = cap.grab()
                if not ok:
                    break
                total_stream_frames += 1
                if total_stream_frames > max_allowed_decoded:
                    actual_duration = total_stream_frames / fps
                    raise VideoValidationError(
                        f"Decoded video duration ({actual_duration:.2f}s) exceeds maximum "
                        f"allowed duration of {max_duration_seconds:.2f}s."
                    )
    finally:
        cap.release()

    duration_seconds = round(total_stream_frames / fps, 3)
    if duration_seconds > max_duration_seconds:
        raise VideoValidationError(
            f"Video duration ({duration_seconds:.2f}s) exceeds maximum "
            f"allowed duration of {max_duration_seconds:.2f}s."
        )

    if trim_applied and trim_start_seconds >= duration_seconds:
        raise VideoValidationError(
            f"Trim start ({trim_start_seconds:.2f}s) must be less than video duration ({duration_seconds:.2f}s)."
        )

    if span_decoded_count < MIN_READABLE_FRAMES or len(frames) < MIN_READABLE_FRAMES:
        raise VideoValidationError(
            f"Video contains insufficient readable frames (decoded={span_decoded_count})."
        )

    analyzed_duration_seconds = round(span_decoded_count / fps, 3) if trim_applied else duration_seconds
    clamped_trim_range = (
        (round(float(trim_start_seconds), 3), round(min(float(trim_end_seconds), duration_seconds), 3))
        if trim_applied
        else None
    )

    proc_h, proc_w = frames[0].shape[:2]
    frames_array = np.stack(frames, axis=0).astype(np.uint8, copy=False)

    return VideoReadResult(
        frames_rgb=frames_array,
        container_format=container_format,
        file_size_bytes=file_size,
        fps=round(fps, 3),
        duration_seconds=duration_seconds,
        original_resolution=(orig_w, orig_h),
        processed_resolution=(proc_w, proc_h),
        total_frames_decoded=total_stream_frames,
        frames_kept=len(frames),
        temporal_sampled=temporal_sampled,
        analyzed_duration_seconds=analyzed_duration_seconds,
        trim_applied=trim_applied,
        trim_range=clamped_trim_range,
    )
