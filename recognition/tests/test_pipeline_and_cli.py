"""Unit and integration tests for Step 11.3 video processing, extraction, recognition, and CLI."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

os.environ.setdefault("MPLCONFIGDIR", tempfile.gettempdir())

RECOGNITION_ROOT = Path(__file__).resolve().parents[1]
WORKSPACE_ROOT = RECOGNITION_ROOT.parent
if str(WORKSPACE_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKSPACE_ROOT))

import cv2  # noqa: E402
import mediapipe as mp  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402

from recognition.src.landmark_extractor import (  # noqa: E402
    DetectionCoverage,
    HolisticLandmarkExtractor,
    LandmarkExtractionResult,
)
from recognition.src.preprocessing import (  # noqa: E402
    TOTAL_HOLISTIC_NON_FACE_LANDMARKS,
    prepare_slgcn_input,
)
from recognition.src.recognizer import (  # noqa: E402
    RecognitionThresholds,
    SignLanguageRecognizer,
)
from recognition.evaluation.evaluate import (  # noqa: E402
    compute_summary_metrics,
    normalize_for_match,
    parse_config_spec,
)
from recognition.src.video_reader import (  # noqa: E402
    DEFAULT_MAX_FRAMES,
    DEFAULT_MAX_VIDEO_DURATION_SECONDS,
    VideoReadResult,
    VideoValidationError,
    read_video_frames,
)


def _run_ffmpeg(args: list[str]) -> None:
    proc = subprocess.run(
        ["ffmpeg", "-y", "-v", "error", *args],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg failed ({proc.returncode}): {proc.stderr}")


def _make_synthetic_video(
    out_path: Path,
    *,
    color: str = "black",
    width: int = 320,
    height: int = 240,
    fps: int = 25,
    duration_sec: float = 1.2,
    codec: str = "libx264",
    extra_args: list[str] | None = None,
) -> Path:
    cmd = [
        "-f",
        "lavfi",
        "-i",
        f"color=c={color}:s={width}x{height}:r={fps}:d={duration_sec}",
        "-c:v",
        codec,
        "-pix_fmt",
        "yuv420p",
    ]
    if extra_args:
        cmd.extend(extra_args)
    cmd.append(str(out_path))
    _run_ffmpeg(cmd)
    return out_path


def _make_fake_landmarks(
    n_points: int,
    base_val: float,
    *,
    with_visibility: bool = False,
) -> SimpleNamespace:
    items = []
    for idx in range(n_points):
        ns = SimpleNamespace(
            x=base_val + idx * 0.001,
            y=base_val + 0.1 + idx * 0.001,
            z=-0.05,
        )
        if with_visibility:
            ns.visibility = 0.95
        items.append(ns)
    return SimpleNamespace(landmark=items)


def _make_valid_coverage(
    total_frames: int = 20,
    *,
    pose_frames: int = 20,
    lh_frames: int = 0,
    rh_frames: int = 16,
    any_hand_frames: int | None = None,
    usable_frames: int | None = None,
    mean_shoulder_span: float = 0.15,
) -> DetectionCoverage:
    any_h = any_hand_frames if any_hand_frames is not None else max(lh_frames, rh_frames)
    usable = usable_frames if usable_frames is not None else min(pose_frames, any_h)
    both_h = min(lh_frames, rh_frames)
    return DetectionCoverage(
        total_frames=total_frames,
        pose_detected_frames=pose_frames,
        left_hand_detected_frames=lh_frames,
        right_hand_detected_frames=rh_frames,
        any_hand_detected_frames=any_h,
        both_hands_detected_frames=both_h,
        usable_frames=usable,
        pose_coverage=pose_frames / total_frames,
        left_hand_coverage=lh_frames / total_frames,
        right_hand_coverage=rh_frames / total_frames,
        any_hand_coverage=any_h / total_frames,
        usable_frame_ratio=usable / total_frames,
        mean_shoulder_span=mean_shoulder_span,
    )


def _make_video_result(frames: int = 20) -> VideoReadResult:
    return VideoReadResult(
        frames_rgb=np.zeros((frames, 240, 320, 3), dtype=np.uint8),
        container_format="mp4",
        file_size_bytes=4096,
        fps=25.0,
        duration_seconds=round(frames / 25.0, 3),
        original_resolution=(640, 480),
        processed_resolution=(640, 480),
        total_frames_decoded=frames,
        frames_kept=frames,
        temporal_sampled=False,
    )


def _make_varying_holistic_keypoints(frames: int = 20) -> np.ndarray:
    rng = np.random.default_rng(7)
    kps = np.zeros((frames, TOTAL_HOLISTIC_NON_FACE_LANDMARKS, 3), dtype=np.float32)
    # Shoulder landmarks at pose indices 11 and 12 with clear non-zero separation
    kps[:, 11, 0] = 0.40
    kps[:, 11, 1] = 0.45
    kps[:, 12, 0] = 0.60
    kps[:, 12, 1] = 0.45
    # Right hand dynamic movement across frames
    for t in range(frames):
        kps[t, 54:75, 0] = 0.55 + 0.005 * t + rng.uniform(-0.002, 0.002, size=21)
        kps[t, 54:75, 1] = 0.50 + 0.003 * t + rng.uniform(-0.002, 0.002, size=21)
    return kps


class VideoReaderTests(unittest.TestCase):
    """Tests for MP4/WebM video validation, RGB decoding, bounds, and resource release."""

    def test_reads_valid_mp4_and_webm_preserving_rgb_order_and_native_cadence(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            mp4_path = _make_synthetic_video(
                tmp / "red.mp4", color="red", width=160, height=120, fps=25, duration_sec=1.0
            )
            webm_path = _make_synthetic_video(
                tmp / "blue.webm",
                color="blue",
                width=160,
                height=120,
                fps=25,
                duration_sec=1.0,
                codec="libvpx",
            )

            mp4_res = read_video_frames(mp4_path)
            self.assertEqual(mp4_res.container_format, "mp4")
            self.assertGreaterEqual(mp4_res.frames_kept, 20)
            self.assertEqual(mp4_res.frames_rgb.shape[1:], (120, 160, 3))
            self.assertFalse(mp4_res.temporal_sampled)
            # Red image in RGB should have R > B at center pixel.
            center_pixel = mp4_res.frames_rgb[0, 60, 80]
            self.assertGreater(int(center_pixel[0]), int(center_pixel[2]) + 100)

            webm_res = read_video_frames(webm_path)
            self.assertEqual(webm_res.container_format, "webm")
            self.assertGreaterEqual(webm_res.frames_kept, 20)
            center_blue = webm_res.frames_rgb[0, 60, 80]
            self.assertGreater(int(center_blue[2]), int(center_blue[0]) + 100)

    def test_rejects_missing_empty_corrupt_disguised_oversized_and_overduration(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)

            with self.assertRaises(VideoValidationError):
                read_video_frames(tmp / "missing.mp4")

            empty_file = tmp / "empty.mp4"
            empty_file.write_bytes(b"")
            with self.assertRaises(VideoValidationError):
                read_video_frames(empty_file)

            corrupt_file = tmp / "corrupt.mp4"
            corrupt_file.write_bytes(b"NOT_A_VIDEO" * 20)
            with self.assertRaises(VideoValidationError):
                read_video_frames(corrupt_file)

            disguised_mov = tmp / "fake_mov.mp4"
            disguised_mov.write_bytes(b"\x00\x00\x00\x14ftypqt  \x00\x00\x00\x00qt  ")
            with self.assertRaises(VideoValidationError):
                read_video_frames(disguised_mov)

            valid_mp4 = _make_synthetic_video(tmp / "clip.mp4", duration_sec=0.8)
            with self.assertRaises(VideoValidationError):
                read_video_frames(valid_mp4, max_size_bytes=100)

            long_mp4 = _make_synthetic_video(tmp / "too_long.mp4", fps=25, duration_sec=2.0)
            with self.assertRaises(VideoValidationError):
                read_video_frames(long_mp4, max_duration_seconds=1.0)

            one_frame_mp4 = _make_synthetic_video(tmp / "one_frame.mp4", fps=25, duration_sec=0.04)
            with self.assertRaises(VideoValidationError):
                read_video_frames(one_frame_mp4)

    def test_bounds_resolution_high_fps_and_always_releases_capture(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            high_mp4 = _make_synthetic_video(
                tmp / "big_fast.mp4", width=1280, height=720, fps=60, duration_sec=1.5
            )
            res = read_video_frames(high_mp4, max_frames=30, max_dimension=480)
            self.assertEqual(res.original_resolution, (1280, 720))
            self.assertEqual(res.processed_resolution, (480, 270))
            self.assertLessEqual(res.frames_kept, 30)
            self.assertTrue(res.temporal_sampled)

            # Verify cap.release() is called even when frame reading raises an error.
            real_capture = cv2.VideoCapture
            captured_instances = []

            class BrokenCapture:
                def __init__(self, path: str) -> None:
                    self._inner = real_capture(path)
                    self.released = False
                    captured_instances.append(self)

                def isOpened(self) -> bool:
                    return True

                def get(self, prop_id: int) -> float:
                    if prop_id == cv2.CAP_PROP_FPS:
                        return 25.0
                    if prop_id in (cv2.CAP_PROP_FRAME_WIDTH, cv2.CAP_PROP_FRAME_HEIGHT):
                        return 320.0
                    return 0.0

                def read(self):
                    raise RuntimeError("Simulated decode failure")

                def release(self) -> None:
                    self.released = True
                    self._inner.release()

            with mock.patch("recognition.src.video_reader.cv2.VideoCapture", side_effect=BrokenCapture):
                with self.assertRaises(RuntimeError):
                    read_video_frames(high_mp4)

            self.assertEqual(len(captured_instances), 1)
            self.assertTrue(captured_instances[0].released)

    def test_supports_30s_limit_trim_range_and_preserves_full_duration_validation(self) -> None:
        self.assertEqual(DEFAULT_MAX_VIDEO_DURATION_SECONDS, 30.0)
        self.assertEqual(DEFAULT_MAX_FRAMES, 300)

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            clip_3s = _make_synthetic_video(tmp / "clip_3s.mp4", fps=25, duration_sec=3.0)

            trimmed = read_video_frames(
                clip_3s,
                trim_start_seconds=0.5,
                trim_end_seconds=2.0,
            )
            self.assertTrue(trimmed.trim_applied)
            self.assertEqual(trimmed.trim_range, (0.5, 2.0))
            self.assertGreaterEqual(trimmed.duration_seconds, 2.8)
            self.assertGreaterEqual(trimmed.analyzed_duration_seconds, 1.3)
            self.assertLessEqual(trimmed.analyzed_duration_seconds, 1.7)
            self.assertLess(trimmed.frames_kept, trimmed.total_frames_decoded)

            # Trimming must never bypass full-video max_duration validation.
            with self.assertRaises(VideoValidationError):
                read_video_frames(
                    clip_3s,
                    max_duration_seconds=2.0,
                    trim_start_seconds=0.0,
                    trim_end_seconds=1.2,
                )

            with self.assertRaises(VideoValidationError):
                read_video_frames(clip_3s, trim_start_seconds=2.0, trim_end_seconds=1.0)


class LandmarkExtractorAndPreprocessingTests(unittest.TestCase):
    """Tests for MediaPipe Holistic coordinate layout, zero missing values, and cleanup."""

    def test_blank_frames_yield_zero_landmarks_without_inventing_coordinates(self) -> None:
        frames = np.zeros((4, 240, 320, 3), dtype=np.uint8)
        extractor = HolisticLandmarkExtractor(model_complexity=2)
        res = extractor.extract(frames)
        self.assertEqual(res.keypoints.shape, (4, TOTAL_HOLISTIC_NON_FACE_LANDMARKS, 3))
        self.assertEqual(res.confidences.shape, (4, TOTAL_HOLISTIC_NON_FACE_LANDMARKS))
        self.assertTrue(np.all(res.keypoints == 0.0))
        self.assertEqual(res.coverage.pose_detected_frames, 0)
        self.assertEqual(res.coverage.any_hand_detected_frames, 0)
        self.assertEqual(res.coverage.usable_frames, 0)

    def test_preserves_frame_order_handedness_and_closes_holistic(self) -> None:
        close_flags = {"closed": False}

        class MockHolistic:
            def __init__(self, **kwargs) -> None:
                self._step = 0

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb) -> None:
                close_flags["closed"] = True

            def process(self, image: np.ndarray) -> SimpleNamespace:
                idx = self._step
                self._step += 1
                pose = _make_fake_landmarks(33, 0.20 + idx * 0.02, with_visibility=True)
                # Differentiate left vs right hand explicitly to prove handedness order
                lh = _make_fake_landmarks(21, 0.10 + idx * 0.01) if idx % 2 == 0 else None
                rh = _make_fake_landmarks(21, 0.70 + idx * 0.01)
                return SimpleNamespace(
                    pose_landmarks=pose,
                    left_hand_landmarks=lh,
                    right_hand_landmarks=rh,
                )

        frames = np.zeros((4, 240, 320, 3), dtype=np.uint8)
        with mock.patch("recognition.src.landmark_extractor.mp.solutions.holistic.Holistic", MockHolistic):
            extractor = HolisticLandmarkExtractor(model_complexity=2)
            res = extractor.extract(frames)

        self.assertTrue(close_flags["closed"])
        # Verify frame ordering monotonically preserved in pose coordinates
        self.assertAlmostEqual(float(res.keypoints[0, 0, 0]), 0.20, places=5)
        self.assertAlmostEqual(float(res.keypoints[3, 0, 0]), 0.26, places=5)
        # Frame 0 has both LH (0.10) and RH (0.70); frame 1 has missing LH (zeros) and present RH
        self.assertAlmostEqual(float(res.keypoints[0, 33, 0]), 0.10, places=5)
        self.assertAlmostEqual(float(res.keypoints[0, 54, 0]), 0.70, places=5)
        self.assertTrue(np.all(res.keypoints[1, 33:54, :] == 0.0))
        self.assertAlmostEqual(float(res.keypoints[1, 54, 0]), 0.71, places=5)
        self.assertEqual(res.coverage.left_hand_detected_frames, 2)
        self.assertEqual(res.coverage.right_hand_detected_frames, 4)
        self.assertEqual(res.coverage.any_hand_detected_frames, 4)

        tensor, coord_std = prepare_slgcn_input(res.keypoints)
        self.assertEqual(tuple(tensor.shape), (1, 2, 4, 27))
        self.assertTrue(torch.isfinite(tensor).all())
        self.assertGreater(coord_std, 0.0)


class RecognizerAndCLITests(unittest.TestCase):
    """Tests for inference, confidence/rejection policies, vocabulary mapping, and CLI JSON."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.recognizer = SignLanguageRecognizer()

    def test_rejects_no_person_insufficient_pose_hands_frames_and_degenerate_skeleton(self) -> None:
        video_res = _make_video_result(20)
        kps = _make_varying_holistic_keypoints(20)
        confs = np.ones((20, TOTAL_HOLISTIC_NON_FACE_LANDMARKS), dtype=np.float32)

        # 1. No person
        res_no_person = self.recognizer.recognize_landmarks(
            video_res,
            LandmarkExtractionResult(kps, confs, _make_valid_coverage(20, pose_frames=0, rh_frames=0)),
        )
        self.assertEqual(res_no_person.recognition_status, "no_person_detected")
        self.assertIsNone(res_no_person.predicted_sign)
        self.assertEqual(res_no_person.top_predictions, [])

        # 2. Insufficient pose coverage
        res_low_pose = self.recognizer.recognize_landmarks(
            video_res,
            LandmarkExtractionResult(kps, confs, _make_valid_coverage(20, pose_frames=5, rh_frames=15)),
        )
        self.assertEqual(res_low_pose.recognition_status, "insufficient_pose_coverage")
        self.assertIsNone(res_low_pose.predicted_sign)

        # 3. Pose present, insufficient hands
        res_no_hands = self.recognizer.recognize_landmarks(
            video_res,
            LandmarkExtractionResult(
                kps, confs, _make_valid_coverage(20, pose_frames=20, lh_frames=0, rh_frames=2)
            ),
        )
        self.assertEqual(res_no_hands.recognition_status, "insufficient_hand_coverage")
        self.assertIsNone(res_no_hands.predicted_sign)

        # 4. Insufficient usable frames
        short_video = _make_video_result(6)
        short_kps = _make_varying_holistic_keypoints(6)
        short_confs = np.ones((6, TOTAL_HOLISTIC_NON_FACE_LANDMARKS), dtype=np.float32)
        res_short = self.recognizer.recognize_landmarks(
            short_video,
            LandmarkExtractionResult(
                short_kps,
                short_confs,
                _make_valid_coverage(6, pose_frames=6, rh_frames=6, usable_frames=6),
            ),
        )
        self.assertEqual(res_short.recognition_status, "insufficient_usable_frames")

        # 5. Degenerate skeleton (tiny shoulder span)
        res_tiny_span = self.recognizer.recognize_landmarks(
            video_res,
            LandmarkExtractionResult(
                kps, confs, _make_valid_coverage(20, pose_frames=20, rh_frames=16, mean_shoulder_span=0.001)
            ),
        )
        self.assertEqual(res_tiny_span.recognition_status, "degenerate_skeleton")

        # 6. Degenerate constant coordinates
        identical_kps = np.ones_like(kps) * 0.5
        res_flat = self.recognizer.recognize_landmarks(
            video_res,
            LandmarkExtractionResult(identical_kps, confs, _make_valid_coverage(20, pose_frames=20, rh_frames=16)),
        )
        self.assertEqual(res_flat.recognition_status, "degenerate_skeleton")

    def test_one_handed_sign_accepted_and_confidence_gating_marks_uncertain(self) -> None:
        video_res = _make_video_result(20)
        kps = _make_varying_holistic_keypoints(20)
        confs = np.ones((20, TOTAL_HOLISTIC_NON_FACE_LANDMARKS), dtype=np.float32)
        # Strict single-hand coverage (left=0, right=0.80) must pass hand quality check
        one_hand_cov = _make_valid_coverage(20, pose_frames=20, lh_frames=0, rh_frames=16)

        # Low-logit uniform output should produce top1 ~= 1/263 and status == "uncertain"
        low_logits = torch.zeros((1, 263), dtype=torch.float32)
        low_logits[0, 6] = 0.5  # slightly favors index 6 ('Car') at ~0.006 probability
        with mock.patch.object(self.recognizer, "model", return_value=low_logits):
            res_uncertain = self.recognizer.recognize_landmarks(
                video_res, LandmarkExtractionResult(kps, confs, one_hand_cov)
            )
        self.assertEqual(res_uncertain.recognition_status, "uncertain")
        self.assertIsNone(res_uncertain.predicted_sign)
        self.assertEqual(len(res_uncertain.top_predictions), 5)
        self.assertEqual(res_uncertain.top_predictions[0].label, self.recognizer.vocabulary.id_to_label[6])

        # High-confidence logit on index 0 ('Dog') should return status == "recognized"
        high_logits = torch.zeros((1, 263), dtype=torch.float32)
        high_logits[0, 0] = 20.0
        with mock.patch.object(self.recognizer, "model", return_value=high_logits):
            res_ok = self.recognizer.recognize_landmarks(
                video_res, LandmarkExtractionResult(kps, confs, one_hand_cov)
            )
        self.assertEqual(res_ok.recognition_status, "recognized")
        self.assertEqual(res_ok.predicted_sign, "Dog")
        self.assertGreater(res_ok.prediction_score, 0.99)
        self.assertEqual(res_ok.language_scope, "ISL")
        payload = res_ok.to_dict()
        self.assertEqual(payload["model"]["numClasses"], 263)
        self.assertIn("stageTimingsMs", payload)
        self.assertIn("modelInferenceMs", payload["stageTimingsMs"])

    def test_evaluation_metrics_helper_counts_rejected_as_top1_unsuccessful(self) -> None:
        self.assertEqual(normalize_for_match("train ticket"), normalize_for_match("trainticket"))
        self.assertEqual(parse_config_spec("1:960"), (1, 960))
        metrics = compute_summary_metrics(
            [
                {
                    "status": "recognized",
                    "acceptedMatched": True,
                    "top1Matched": True,
                    "top5Matched": True,
                    "poseCoverage": 1.0,
                    "anyHandCoverage": 0.9,
                    "usableFrameRatio": 0.9,
                    "processingTimeMs": 5000.0,
                    "decodeMs": 500.0,
                    "landmarkExtractionMs": 4450.0,
                    "preprocessingMs": 1.0,
                    "modelInferenceMs": 49.0,
                },
                {
                    "status": "recognized",
                    "acceptedMatched": False,
                    "top1Matched": False,
                    "top5Matched": True,
                    "poseCoverage": 1.0,
                    "anyHandCoverage": 0.8,
                    "usableFrameRatio": 0.8,
                    "processingTimeMs": 6000.0,
                    "decodeMs": 600.0,
                    "landmarkExtractionMs": 5350.0,
                    "preprocessingMs": 1.0,
                    "modelInferenceMs": 49.0,
                },
                {
                    "status": "uncertain",
                    "acceptedMatched": False,
                    "top1Matched": True,
                    "top5Matched": True,
                    "poseCoverage": 1.0,
                    "anyHandCoverage": 0.6,
                    "usableFrameRatio": 0.6,
                    "processingTimeMs": 4000.0,
                    "decodeMs": 400.0,
                    "landmarkExtractionMs": 3550.0,
                    "preprocessingMs": 1.0,
                    "modelInferenceMs": 49.0,
                },
            ]
        )
        self.assertEqual(metrics["testedCount"], 3)
        self.assertEqual(metrics["top1CorrectCount"], 1)
        self.assertEqual(metrics["rawTop1CorrectCount"], 2)
        self.assertEqual(metrics["acceptedCount"], 2)
        self.assertEqual(metrics["incorrectCount"], 1)
        self.assertEqual(metrics["rejectedCount"], 1)
        self.assertAlmostEqual(metrics["top1Accuracy"], round(1 / 3, 4))
        self.assertAlmostEqual(metrics["accuracyAmongAccepted"], 0.5)

    def test_cli_predict_outputs_clean_json_on_blank_and_corrupt_videos(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            blank_mp4 = _make_synthetic_video(tmp / "blank.mp4", duration_sec=1.2)
            corrupt_mp4 = tmp / "corrupt.mp4"
            corrupt_mp4.write_bytes(b"corrupt_invalid_video_bytes_" * 4)

            proc_blank = subprocess.run(
                [sys.executable, "-m", "recognition.src.predict", "--video", str(blank_mp4)],
                cwd=str(WORKSPACE_ROOT),
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc_blank.returncode, 0, proc_blank.stderr)
            parsed_blank = json.loads(proc_blank.stdout)
            self.assertEqual(parsed_blank["recognitionStatus"], "no_person_detected")
            self.assertIsNone(parsed_blank["predictedSign"])

            proc_corrupt = subprocess.run(
                [sys.executable, "-m", "recognition.src.predict", "--video", str(corrupt_mp4)],
                cwd=str(WORKSPACE_ROOT),
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc_corrupt.returncode, 1)
            parsed_err = json.loads(proc_corrupt.stdout)
            self.assertEqual(parsed_err["recognitionStatus"], "error")
            self.assertIn("container", parsed_err["error"].lower())

    def test_persistent_ndjson_worker_handles_requests_and_rejects_invalid_scope(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            blank_mp4 = _make_synthetic_video(tmp / "blank.mp4", duration_sec=1.2)

            requests = "\n".join(
                [
                    json.dumps({"requestId": "req-ping", "command": "ping"}),
                    "not-valid-json",
                    json.dumps(
                        {
                            "requestId": "req-asl",
                            "command": "recognize",
                            "videoPath": str(blank_mp4),
                            "language": "ASL",
                        }
                    ),
                    json.dumps(
                        {
                            "requestId": "req-mode",
                            "command": "recognize",
                            "videoPath": str(blank_mp4),
                            "language": "ISL",
                            "mode": "continuous",
                        }
                    ),
                    json.dumps(
                        {
                            "requestId": "req-blank",
                            "command": "recognize",
                            "videoPath": str(blank_mp4),
                            "language": "ISL",
                            "mode": "isolated",
                        }
                    ),
                    json.dumps({"requestId": "req-stop", "command": "shutdown"}),
                ]
            ) + "\n"

            proc = subprocess.run(
                [sys.executable, "-u", "-m", "recognition.src.worker"],
                cwd=str(WORKSPACE_ROOT),
                input=requests,
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            lines = [line for line in proc.stdout.splitlines() if line.strip()]
            self.assertEqual(len(lines), 7)

            messages = [json.loads(line) for line in lines]
            self.assertEqual(messages[0]["type"], "ready")
            self.assertEqual(messages[0]["model"]["numClasses"], 263)
            self.assertEqual(messages[0]["config"]["modelComplexity"], 2)
            self.assertEqual(messages[0]["config"]["maxDimension"], 960)

            self.assertEqual(messages[1], {"requestId": "req-ping", "ok": True, "type": "pong"})
            self.assertEqual(messages[2]["ok"], False)
            self.assertEqual(messages[2]["errorCode"], "INVALID_JSON")

            self.assertEqual(messages[3]["requestId"], "req-asl")
            self.assertEqual(messages[3]["ok"], False)
            self.assertEqual(messages[3]["errorCode"], "UNSUPPORTED_LANGUAGE")

            self.assertEqual(messages[4]["requestId"], "req-mode")
            self.assertEqual(messages[4]["ok"], False)
            self.assertEqual(messages[4]["errorCode"], "UNSUPPORTED_MODE")

            self.assertEqual(messages[5]["requestId"], "req-blank")
            self.assertEqual(messages[5]["ok"], True)
            self.assertEqual(messages[5]["result"]["recognitionStatus"], "no_person_detected")
            self.assertIsNone(messages[5]["result"]["predictedSign"])

            self.assertEqual(messages[6], {"requestId": "req-stop", "ok": True, "type": "shutdown"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
