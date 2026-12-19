"""Unit and smoke tests for SignMotion Step 11.2 recognition environment and SL-GCN setup."""

from __future__ import annotations

import io
import os
import pickletools
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

os.environ.setdefault("MPLCONFIGDIR", tempfile.gettempdir())

RECOGNITION_ROOT = Path(__file__).resolve().parents[1]
WORKSPACE_ROOT = RECOGNITION_ROOT.parent
MODELS_DIR = RECOGNITION_ROOT / "models"

if str(WORKSPACE_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKSPACE_ROOT))

import cv2  # noqa: E402
import mediapipe as mp  # noqa: E402
import numpy as np  # noqa: E402
import omegaconf  # noqa: E402
import torch  # noqa: E402

from recognition.src.convert_checkpoint import (  # noqa: E402
    EXPECTED_ORIGINAL_CKPT_SHA256,
    _InertEarlyStoppingKey,
    _InertModelCheckpointKey,
    extract_clean_slgcn_weights,
)
from recognition.src.metadata import load_include_vocabulary  # noqa: E402
from recognition.src.openhands_slgcn import (  # noqa: E402
    SafeCheckpointLoadError,
    build_slgcn_model_from_config,
    load_slgcn_safely,
)
from recognition.src.preprocessing import (  # noqa: E402
    COORDINATE_CHANNELS,
    MINIMAL_27_KEYPOINT_INDICES,
    TOTAL_HOLISTIC_NON_FACE_LANDMARKS,
    center_and_scale_normalize,
    select_minimal_27_keypoints,
)
from recognition.src.safe_archive import compute_sha256, safe_extract_zip  # noqa: E402

EXPECTED_SLGCN_SHA256 = "0aa8eb27091dff71e5ae721a648a7410abb827c495731d3da43c55f195757a52"
EXPECTED_SLGCN_SIZE = 40608718
EXPECTED_METADATA_SHA256 = "f4d229aaf56cc85266feb9d8526407513382113294dbe75fc3772f881d0fc6e3"
EXPECTED_METADATA_SIZE = 47041
EXPECTED_CLEAN_WEIGHTS_SHA256 = "650fc4bc7c0dacd9deebc033c16587fd2cae8131bb45fbe2b730ac03d27030f1"
EXPECTED_CLEAN_WEIGHTS_SIZE = 18998191

SLGCN_ARCHIVE = MODELS_DIR / "archives" / "include_slgcn.zip"
METADATA_ARCHIVE = MODELS_DIR / "archives" / "include_metadata.zip"
SLGCN_CONFIG = MODELS_DIR / "include_slgcn" / "include" / "sl_gcn" / "config.yaml"
SLGCN_CKPT = MODELS_DIR / "include_slgcn" / "include" / "sl_gcn" / "epoch=112-step=12203.ckpt"
CLEAN_WEIGHTS = MODELS_DIR / "include_slgcn_weights.pt"
TRAIN_CSV = MODELS_DIR / "include_metadata" / "Train_Test_Split" / "train_include.csv"
TEST_CSV = MODELS_DIR / "include_metadata" / "Train_Test_Split" / "test_include.csv"


def _static_ckpt_tensor_keys(ckpt_path: Path) -> set[str]:
    """Read-only static scan of state_dict tensor key strings without unpickling."""
    suffixes = (
        ".weight",
        ".bias",
        ".A",
        "decoupled_A",
        "eye_list",
        "linear_weight",
        "linear_bias",
        "running_mean",
        "running_var",
        "num_batches_tracked",
    )
    with zipfile.ZipFile(ckpt_path, "r") as zf:
        raw = zf.read("archive/data.pkl")
    strings = (
        arg
        for op, arg, _ in pickletools.genops(io.BytesIO(raw))
        if op.name in ("SHORT_BINUNICODE", "BINUNICODE") and isinstance(arg, str)
    )
    return {
        s[len("model.") :] for s in strings if s.startswith("model.") and s.endswith(suffixes)
    }


class EnvironmentAndMediaPipeTests(unittest.TestCase):
    """Verify isolated Python 3.11 environment, package imports, and MediaPipe init."""

    def test_python_version_and_required_imports(self) -> None:
        self.assertEqual(sys.version_info[:2], (3, 11))
        self.assertEqual(mp.__version__, "0.10.21")
        self.assertTrue(np.__version__.startswith("1."))
        self.assertTrue(torch.__version__.startswith("2."))
        self.assertTrue(hasattr(cv2, "VideoCapture"))
        self.assertTrue(hasattr(omegaconf, "OmegaConf"))

    def test_mediapipe_holistic_initializes_and_runs_on_blank_frame(self) -> None:
        self.assertTrue(hasattr(mp, "solutions"))
        self.assertTrue(hasattr(mp.solutions, "holistic"))
        blank_rgb = np.zeros((240, 320, 3), dtype=np.uint8)
        with mp.solutions.holistic.Holistic(
            static_image_mode=True, model_complexity=2
        ) as holistic:
            result = holistic.process(blank_rgb)
        self.assertIsNotNone(result)


class ArchiveAndVocabularyTests(unittest.TestCase):
    """Verify safe ZIP handling, official asset hashes, and INCLUDE 263-class metadata."""

    def test_safe_extract_rejects_traversal_and_absolute_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            for bad_name in ("../escape.txt", "/abs/path.txt", "C:\\drive\\bad.txt"):
                bad_zip = tmp / "bad.zip"
                with zipfile.ZipFile(bad_zip, "w") as zf:
                    zf.writestr(bad_name, "malicious")
                with self.assertRaises(ValueError):
                    safe_extract_zip(bad_zip, tmp / "out")

    def test_official_downloaded_archives_match_sizes_and_sha256(self) -> None:
        self.assertTrue(SLGCN_ARCHIVE.is_file(), f"Missing {SLGCN_ARCHIVE}")
        self.assertTrue(METADATA_ARCHIVE.is_file(), f"Missing {METADATA_ARCHIVE}")
        self.assertEqual(SLGCN_ARCHIVE.stat().st_size, EXPECTED_SLGCN_SIZE)
        self.assertEqual(METADATA_ARCHIVE.stat().st_size, EXPECTED_METADATA_SIZE)
        self.assertEqual(compute_sha256(SLGCN_ARCHIVE), EXPECTED_SLGCN_SHA256)
        self.assertEqual(compute_sha256(METADATA_ARCHIVE), EXPECTED_METADATA_SHA256)

    def test_include_vocabulary_count_and_train_test_alignment(self) -> None:
        train_vocab = load_include_vocabulary(TRAIN_CSV)
        test_vocab = load_include_vocabulary(TEST_CSV)
        self.assertEqual(train_vocab.num_classes, 263)
        self.assertEqual(test_vocab.num_classes, 263)
        for idx in range(263):
            self.assertEqual(
                train_vocab.id_to_label[idx].replace(" ", "").lower(),
                test_vocab.id_to_label[idx].replace(" ", "").lower(),
            )


class ModelArchitectureAndSafeLoadingTests(unittest.TestCase):
    """Verify SL-GCN architecture parity, preprocessing shapes, and strict weights_only loading."""

    def test_preprocessing_selects_27_keypoints_and_normalizes_shoulders(self) -> None:
        rng = np.random.default_rng(42)
        synthetic_holistic = rng.uniform(0.1, 0.9, size=(16, TOTAL_HOLISTIC_NON_FACE_LANDMARKS, 3))
        selected = select_minimal_27_keypoints(synthetic_holistic)
        self.assertEqual(tuple(selected.shape), (COORDINATE_CHANNELS, 16, len(MINIMAL_27_KEYPOINT_INDICES)))
        self.assertEqual(len(MINIMAL_27_KEYPOINT_INDICES), 27)

        normalized = center_and_scale_normalize(selected)
        self.assertEqual(tuple(normalized.shape), (2, 16, 27))
        self.assertTrue(torch.isfinite(normalized).all())

    def test_architecture_parameter_keys_match_checkpoint_and_synthetic_forward_pass(self) -> None:
        vocab = load_include_vocabulary(TRAIN_CSV)
        model = build_slgcn_model_from_config(SLGCN_CONFIG, num_classes=vocab.num_classes)
        model_keys = set(model.state_dict().keys())
        ckpt_keys = _static_ckpt_tensor_keys(SLGCN_CKPT)
        self.assertEqual(len(ckpt_keys), 342)
        self.assertEqual(model_keys, ckpt_keys)

        # Synthetic architecture shape check ONLY (untrained/unloaded model weights).
        torch.manual_seed(0)
        synthetic_input = torch.randn((1, 2, 32, 27), dtype=torch.float32)
        with torch.no_grad():
            logits = model(synthetic_input)
        self.assertEqual(tuple(logits.shape), (1, 263))
        self.assertTrue(torch.isfinite(logits).all())

    def test_safe_loader_enforces_weights_only_and_strict_keys(self) -> None:
        # 1. Upstream Lightning .ckpt embeds pickled callback classes; safe loader must refuse it.
        with self.assertRaises(SafeCheckpointLoadError):
            load_slgcn_safely(SLGCN_CONFIG, SLGCN_CKPT, TRAIN_CSV)

        # 2. Pure tensor state_dict saved safely must load cleanly with strict=True.
        vocab = load_include_vocabulary(TRAIN_CSV)
        ref_model = build_slgcn_model_from_config(SLGCN_CONFIG, num_classes=vocab.num_classes)
        with tempfile.TemporaryDirectory() as tmpdir:
            safe_path = Path(tmpdir) / "safe_state_dict.pt"
            torch.save(
                {"state_dict": {f"model.{k}": v for k, v in ref_model.state_dict().items()}},
                safe_path,
            )
            loaded_model, labels = load_slgcn_safely(SLGCN_CONFIG, safe_path, TRAIN_CSV)
            self.assertEqual(len(labels), 263)

            synthetic_input = torch.zeros((1, 2, 16, 27), dtype=torch.float32)
            with torch.no_grad():
                out = loaded_model(synthetic_input)
            self.assertEqual(tuple(out.shape), (1, 263))
            self.assertTrue(torch.isfinite(out).all())

            # 3. Missing key in state_dict must fail strict compatibility.
            partial_sd = {f"model.{k}": v for k, v in ref_model.state_dict().items()}
            partial_sd.pop("model.decoder.classifier.bias")
            bad_path = Path(tmpdir) / "partial.pt"
            torch.save({"state_dict": partial_sd}, bad_path)
            with self.assertRaises(SafeCheckpointLoadError):
                load_slgcn_safely(SLGCN_CONFIG, bad_path, TRAIN_CSV)

            # 4. Unexpected extra key, wrong dtype, NaN values, and corrupt files must fail.
            extra_sd = dict(ref_model.state_dict())
            extra_sd["unexpected.weight"] = torch.zeros(1)
            extra_path = Path(tmpdir) / "extra.pt"
            torch.save(extra_sd, extra_path)
            with self.assertRaises(SafeCheckpointLoadError):
                load_slgcn_safely(SLGCN_CONFIG, extra_path, TRAIN_CSV)

            wrong_dtype_sd = dict(ref_model.state_dict())
            wrong_dtype_sd["decoder.classifier.bias"] = wrong_dtype_sd[
                "decoder.classifier.bias"
            ].to(torch.float64)
            dtype_path = Path(tmpdir) / "wrong_dtype.pt"
            torch.save(wrong_dtype_sd, dtype_path)
            with self.assertRaises(SafeCheckpointLoadError):
                load_slgcn_safely(SLGCN_CONFIG, dtype_path, TRAIN_CSV)

            nan_sd = dict(ref_model.state_dict())
            nan_sd["decoder.classifier.bias"] = torch.full_like(
                nan_sd["decoder.classifier.bias"], float("nan")
            )
            nan_path = Path(tmpdir) / "nan_weights.pt"
            torch.save(nan_sd, nan_path)
            with self.assertRaises(SafeCheckpointLoadError):
                load_slgcn_safely(SLGCN_CONFIG, nan_path, TRAIN_CSV)

            corrupt_path = Path(tmpdir) / "corrupt.pt"
            corrupt_path.write_bytes(b"not a pytorch checkpoint")
            with self.assertRaises(SafeCheckpointLoadError):
                load_slgcn_safely(SLGCN_CONFIG, corrupt_path, TRAIN_CSV)

    def test_clean_pretrained_weights_load_safely_and_run_synthetic_cpu_inference(self) -> None:
        self.assertTrue(SLGCN_CKPT.is_file(), f"Missing original {SLGCN_CKPT}")
        self.assertEqual(compute_sha256(SLGCN_CKPT), EXPECTED_ORIGINAL_CKPT_SHA256)

        self.assertTrue(CLEAN_WEIGHTS.is_file(), f"Missing clean weights {CLEAN_WEIGHTS}")
        self.assertEqual(CLEAN_WEIGHTS.stat().st_size, EXPECTED_CLEAN_WEIGHTS_SIZE)
        self.assertEqual(compute_sha256(CLEAN_WEIGHTS), EXPECTED_CLEAN_WEIGHTS_SHA256)
        self.assertEqual(torch.serialization.get_unsafe_globals_in_checkpoint(str(CLEAN_WEIGHTS)), [])

        model, labels = load_slgcn_safely(SLGCN_CONFIG, CLEAN_WEIGHTS, TRAIN_CSV)
        self.assertEqual(len(labels), 263)
        self.assertFalse(model.training)

        fresh_model = build_slgcn_model_from_config(SLGCN_CONFIG, num_classes=263)
        loaded_sd = model.state_dict()
        fresh_sd = fresh_model.state_dict()
        self.assertEqual(set(loaded_sd.keys()), set(fresh_sd.keys()))
        for key, expected_tensor in fresh_sd.items():
            actual_tensor = loaded_sd[key]
            self.assertEqual(actual_tensor.shape, expected_tensor.shape)
            self.assertEqual(actual_tensor.dtype, expected_tensor.dtype)
            if actual_tensor.is_floating_point():
                self.assertTrue(torch.isfinite(actual_tensor).all())

        # Confirm parameters reflect actual OpenHands training (epoch 112 / step 12203).
        self.assertEqual(int(loaded_sd["encoder.data_bn.num_batches_tracked"].item()), 12204)
        self.assertFalse(
            torch.allclose(
                loaded_sd["decoder.classifier.weight"], fresh_sd["decoder.classifier.weight"]
            )
        )

        # Synthetic tensor inference checks shapes, determinism, and finite outputs only.
        torch.manual_seed(0)
        synthetic_input = torch.randn((1, 2, 32, 27), dtype=torch.float32)
        with torch.no_grad():
            logits_first = model(synthetic_input)
            logits_second = model(synthetic_input)
        self.assertEqual(tuple(logits_first.shape), (1, 263))
        self.assertTrue(torch.isfinite(logits_first).all())
        self.assertTrue(torch.allclose(logits_first, logits_second))

    def test_checkpoint_converter_guards_and_reproducible_export(self) -> None:
        with self.assertRaises(SafeCheckpointLoadError):
            _InertModelCheckpointKey()
        with self.assertRaises(SafeCheckpointLoadError):
            _InertEarlyStoppingKey()

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            exported_path = tmp / "include_slgcn_weights.pt"
            export_res = extract_clean_slgcn_weights(
                source_ckpt_path=SLGCN_CKPT,
                config_path=SLGCN_CONFIG,
                metadata_csv_path=TRAIN_CSV,
                output_weights_path=exported_path,
            )
            self.assertEqual(export_res.tensor_count, 342)
            self.assertEqual(export_res.source_ckpt_sha256, EXPECTED_ORIGINAL_CKPT_SHA256)
            self.assertEqual(
                torch.serialization.get_unsafe_globals_in_checkpoint(str(exported_path)), []
            )

            with self.assertRaises(SafeCheckpointLoadError):
                extract_clean_slgcn_weights(
                    source_ckpt_path=SLGCN_CKPT,
                    config_path=SLGCN_CONFIG,
                    metadata_csv_path=TRAIN_CSV,
                    output_weights_path=tmp / "bad_hash.pt",
                    expected_source_sha256="0" * 64,
                )

            # Craft a checkpoint referencing an unallowlisted pickle global and verify refusal.
            import math

            evil_ckpt = tmp / "unexpected_global.ckpt"
            torch.save({"state_dict": {}, "extra": math.sqrt}, evil_ckpt)
            with self.assertRaises(SafeCheckpointLoadError):
                extract_clean_slgcn_weights(
                    source_ckpt_path=evil_ckpt,
                    config_path=SLGCN_CONFIG,
                    metadata_csv_path=TRAIN_CSV,
                    output_weights_path=tmp / "never_written.pt",
                    expected_source_sha256=None,
                )


if __name__ == "__main__":
    unittest.main(verbosity=2)
