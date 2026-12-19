"""Persistent NDJSON worker process for isolated Indian Sign Language recognition."""

from __future__ import annotations

import os
import sys
import tempfile

# Suppress noisy C++/cache initialization logs before importing MediaPipe or TensorFlow Lite.
os.environ.setdefault("MPLCONFIGDIR", tempfile.gettempdir())
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
os.environ.setdefault("GLOG_minloglevel", "2")
os.environ.setdefault("ABSL_MIN_LOG_LEVEL", "2")

# Reserve real stdout exclusively for NDJSON protocol frames; divert accidental prints to stderr.
_PROTOCOL_STDOUT = sys.stdout
sys.stdout = sys.stderr

import argparse  # noqa: E402
import json  # noqa: E402
import traceback  # noqa: E402
from pathlib import Path  # noqa: E402

from .openhands_slgcn import SafeCheckpointLoadError  # noqa: E402
from .recognizer import (  # noqa: E402
    DEFAULT_MODEL_IDENTIFIER,
    RecognitionThresholds,
    SignLanguageRecognizer,
)
from .video_reader import (
    DEFAULT_MAX_DIMENSION,
    DEFAULT_MAX_VIDEO_DURATION_SECONDS,
    VideoValidationError,
)  # noqa: E402

SUPPORTED_LANGUAGE = "ISL"
SUPPORTED_MODE = "isolated"


def _emit(payload: dict[str, object]) -> None:
    """Write a single compact JSON object line to the protocol stdout stream."""
    _PROTOCOL_STDOUT.write(json.dumps(payload, separators=(",", ":")) + "\n")
    _PROTOCOL_STDOUT.flush()


def _normalize_language(raw_language: object) -> str:
    if raw_language is None:
        return SUPPORTED_LANGUAGE
    if not isinstance(raw_language, str):
        raise ValueError("Invalid language parameter; only isolated ISL is supported.")
    cleaned = raw_language.strip().upper()
    return cleaned or SUPPORTED_LANGUAGE


def _normalize_mode(raw_mode: object) -> str:
    if raw_mode is None:
        return SUPPORTED_MODE
    if not isinstance(raw_mode, str):
        raise ValueError("Invalid recognition mode parameter; only isolated sign recognition is supported.")
    cleaned = raw_mode.strip().lower()
    return cleaned or SUPPORTED_MODE


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Persistent NDJSON worker serving SignMotion isolated ISL recognition."
    )
    parser.add_argument(
        "--model-complexity",
        type=int,
        choices=(1, 2),
        default=2,
        help="MediaPipe Holistic model complexity (default: 2).",
    )
    parser.add_argument(
        "--max-dimension",
        type=int,
        default=DEFAULT_MAX_DIMENSION,
        help=f"Maximum pixel frame dimension while preserving aspect ratio (default: {DEFAULT_MAX_DIMENSION}).",
    )
    parser.add_argument(
        "--max-duration",
        type=float,
        default=DEFAULT_MAX_VIDEO_DURATION_SECONDS,
        help=f"Maximum video duration in seconds (default: {DEFAULT_MAX_VIDEO_DURATION_SECONDS}).",
    )
    parser.add_argument(
        "--confidence-threshold",
        type=float,
        default=0.40,
        help="Provisional minimum softmax threshold (default: 0.40).",
    )
    parser.add_argument("--config-path", type=str, default=None)
    parser.add_argument("--weights-path", type=str, default=None)
    parser.add_argument("--metadata-csv-path", type=str, default=None)
    return parser


def _handle_recognize(
    recognizer: SignLanguageRecognizer,
    payload: dict[str, object],
    request_id: str,
    *,
    max_duration_seconds: float = DEFAULT_MAX_VIDEO_DURATION_SECONDS,
) -> dict[str, object]:
    language = _normalize_language(payload.get("language"))
    if language != SUPPORTED_LANGUAGE:
        return {
            "requestId": request_id,
            "ok": False,
            "errorCode": "UNSUPPORTED_LANGUAGE",
            "error": (
                f'Unsupported sign language "{language}". '
                "SignMotion supports isolated Indian Sign Language (ISL) only."
            ),
        }

    mode = _normalize_mode(payload.get("mode"))
    if mode != SUPPORTED_MODE:
        return {
            "requestId": request_id,
            "ok": False,
            "errorCode": "UNSUPPORTED_MODE",
            "error": (
                f'Unsupported recognition mode "{mode}". '
                "Only isolated word-level sign recognition is supported."
            ),
        }

    raw_video_path = payload.get("videoPath")
    if not isinstance(raw_video_path, str) or not raw_video_path.strip():
        return {
            "requestId": request_id,
            "ok": False,
            "errorCode": "INVALID_VIDEO_PATH",
            "error": "A valid local videoPath is required.",
        }

    video_path = Path(raw_video_path.strip())
    if not video_path.exists() or not video_path.is_file():
        return {
            "requestId": request_id,
            "ok": False,
            "errorCode": "VIDEO_NOT_FOUND",
            "error": "Uploaded video file could not be found.",
        }

    raw_top_k = payload.get("topK", 5)
    top_k = int(raw_top_k) if isinstance(raw_top_k, int) and raw_top_k > 0 else 5
    top_k = min(top_k, 10)

    raw_trim_start = payload.get("trimStartSeconds")
    raw_trim_end = payload.get("trimEndSeconds")
    trim_start_seconds: float | None = None
    trim_end_seconds: float | None = None
    if raw_trim_start is not None or raw_trim_end is not None:
        if (
            not isinstance(raw_trim_start, (int, float))
            or isinstance(raw_trim_start, bool)
            or not isinstance(raw_trim_end, (int, float))
            or isinstance(raw_trim_end, bool)
        ):
            return {
                "requestId": request_id,
                "ok": False,
                "errorCode": "INVALID_REQUEST",
                "error": "Both trimStartSeconds and trimEndSeconds must be finite numbers when trimming.",
            }
        trim_start_seconds = float(raw_trim_start)
        trim_end_seconds = float(raw_trim_end)

    try:
        result = recognizer.recognize_video(
            video_path,
            max_duration_seconds=max_duration_seconds,
            top_k=top_k,
            trim_start_seconds=trim_start_seconds,
            trim_end_seconds=trim_end_seconds,
        )
        return {
            "requestId": request_id,
            "ok": True,
            "result": result.to_dict(),
        }
    except VideoValidationError as exc:
        return {
            "requestId": request_id,
            "ok": False,
            "errorCode": "VIDEO_VALIDATION_ERROR",
            "error": str(exc),
        }
    except (SafeCheckpointLoadError, FileNotFoundError, ValueError, OSError) as exc:
        return {
            "requestId": request_id,
            "ok": False,
            "errorCode": "RECOGNITION_PROCESSING_ERROR",
            "error": str(exc),
        }


def run_worker_loop(
    recognizer: SignLanguageRecognizer,
    *,
    max_duration_seconds: float = DEFAULT_MAX_VIDEO_DURATION_SECONDS,
) -> int:
    """Process NDJSON request lines from stdin until shutdown or EOF."""
    _emit(
        {
            "type": "ready",
            "model": {
                "identifier": DEFAULT_MODEL_IDENTIFIER,
                "numClasses": recognizer.vocabulary.num_classes,
                "weightsFile": recognizer.weights_path.name,
            },
            "config": {
                "modelComplexity": recognizer.model_complexity,
                "maxDimension": recognizer.max_dimension,
                "maxDurationSeconds": max_duration_seconds,
                "confidenceThreshold": recognizer.thresholds.min_confidence_threshold,
                "languageScope": SUPPORTED_LANGUAGE,
                "recognitionMode": SUPPORTED_MODE,
            },
        }
    )

    while True:
        line = sys.stdin.readline()
        if line == "":
            # EOF reached cleanly (Node closed stdin or exited).
            return 0

        stripped = line.strip()
        if not stripped:
            continue

        try:
            payload = json.loads(stripped)
        except json.JSONDecodeError:
            _emit(
                {
                    "requestId": None,
                    "ok": False,
                    "errorCode": "INVALID_JSON",
                    "error": "Malformed JSON request line.",
                }
            )
            continue

        if not isinstance(payload, dict):
            _emit(
                {
                    "requestId": None,
                    "ok": False,
                    "errorCode": "INVALID_REQUEST",
                    "error": "Request line must be a JSON object.",
                }
            )
            continue

        request_id = payload.get("requestId")
        if not isinstance(request_id, str) or not request_id.strip():
            _emit(
                {
                    "requestId": None,
                    "ok": False,
                    "errorCode": "MISSING_REQUEST_ID",
                    "error": "Request payload must include a non-empty string requestId.",
                }
            )
            continue

        command = payload.get("command", "recognize")
        if command == "ping":
            _emit({"requestId": request_id, "ok": True, "type": "pong"})
            continue

        if command == "shutdown":
            _emit({"requestId": request_id, "ok": True, "type": "shutdown"})
            return 0

        if command == "recognize":
            try:
                response = _handle_recognize(
                    recognizer,
                    payload,
                    request_id,
                    max_duration_seconds=max_duration_seconds,
                )
            except ValueError as exc:
                response = {
                    "requestId": request_id,
                    "ok": False,
                    "errorCode": "INVALID_REQUEST",
                    "error": str(exc),
                }
            except Exception:
                traceback.print_exc(file=sys.stderr)
                response = {
                    "requestId": request_id,
                    "ok": False,
                    "errorCode": "RECOGNITION_INTERNAL_ERROR",
                    "error": "Sign language recognition worker encountered an internal error.",
                }
            _emit(response)
            continue

        _emit(
            {
                "requestId": request_id,
                "ok": False,
                "errorCode": "UNKNOWN_COMMAND",
                "error": f"Unsupported worker command: {command}",
            }
        )


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        thresholds = RecognitionThresholds(min_confidence_threshold=args.confidence_threshold)
        recognizer = SignLanguageRecognizer(
            config_path=args.config_path,
            weights_path=args.weights_path,
            metadata_csv_path=args.metadata_csv_path,
            thresholds=thresholds,
            model_complexity=args.model_complexity,
            max_dimension=args.max_dimension,
        )
    except Exception as exc:
        traceback.print_exc(file=sys.stderr)
        _emit({"type": "startup_error", "error": str(exc)})
        return 1

    return run_worker_loop(recognizer, max_duration_seconds=args.max_duration)


if __name__ == "__main__":
    raise SystemExit(main())
