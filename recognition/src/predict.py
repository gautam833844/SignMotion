"""Command-line interface for local SignMotion ISL video recognition (JSON output)."""

from __future__ import annotations

import os
import tempfile

# Suppress noisy C++/cache initialization logs before importing MediaPipe or TensorFlow Lite.
os.environ.setdefault("MPLCONFIGDIR", tempfile.gettempdir())
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
os.environ.setdefault("GLOG_minloglevel", "2")
os.environ.setdefault("ABSL_MIN_LOG_LEVEL", "2")

import argparse  # noqa: E402
import json  # noqa: E402
import sys  # noqa: E402

from .openhands_slgcn import SafeCheckpointLoadError  # noqa: E402
from .recognizer import RecognitionThresholds, SignLanguageRecognizer  # noqa: E402
from .video_reader import VideoValidationError  # noqa: E402


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Run isolated Indian Sign Language recognition on a local MP4/WebM video."
    )
    parser.add_argument(
        "--video",
        required=True,
        help="Path to the local MP4 or WebM video file.",
    )
    parser.add_argument(
        "--confidence-threshold",
        type=float,
        default=0.40,
        help="Provisional minimum softmax score threshold (default: 0.40).",
    )
    parser.add_argument(
        "--top-k",
        type=int,
        default=5,
        help="Number of candidate predictions to include (default: 5).",
    )
    parser.add_argument(
        "--trim-start",
        type=float,
        default=None,
        help="Optional segment start time in seconds.",
    )
    parser.add_argument(
        "--trim-end",
        type=float,
        default=None,
        help="Optional segment end time in seconds.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        thresholds = RecognitionThresholds(min_confidence_threshold=args.confidence_threshold)
        recognizer = SignLanguageRecognizer(thresholds=thresholds)
        result = recognizer.recognize_video(
            args.video,
            top_k=max(1, args.top_k),
            trim_start_seconds=args.trim_start,
            trim_end_seconds=args.trim_end,
        )
        sys.stdout.write(json.dumps(result.to_dict(), indent=2) + "\n")
        return 0
    except (VideoValidationError, SafeCheckpointLoadError, FileNotFoundError, ValueError, OSError) as exc:
        error_payload = {
            "recognitionStatus": "error",
            "error": str(exc),
        }
        sys.stdout.write(json.dumps(error_payload, indent=2) + "\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
