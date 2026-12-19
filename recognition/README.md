# SignMotion Recognition Module (Step 11.2 Setup)

Isolated Python inference workspace for Indian Sign Language (ISL) word recognition using **AI4Bharat OpenHands SL-GCN** trained on the **INCLUDE** dataset.

## Environment Specification

- **Python interpreter:** `3.11.9` (`py -3.11 -m venv recognition/.venv`)
- **Why Python 3.11:** `mediapipe==0.10.21` is the final release supporting `mp.solutions.holistic` and provides prebuilt `cp311-win_amd64` wheels; MediaPipe `>=0.10.31` removed `mp.solutions` and Python 3.13/3.14 lack `mediapipe==0.10.21` Windows wheels.
- **Installed core packages:**
  - `torch==2.16.0+cpu` (official PyTorch CPU index `https://download.pytorch.org/whl/cpu`)
  - `mediapipe==0.10.21`
  - `opencv-contrib-python==4.11.0.86` (single OpenCV package required by MediaPipe; no conflicting `opencv-python` / `opencv-python-headless` installed)
  - `numpy==1.26.4` (`numpy<2` constraint from MediaPipe)
  - `omegaconf==2.4.0`

> Do **not** run `pip install OpenHands` from PyPI—the PyPI package name now resolves to an unrelated AI coding agent (`openhands`), not `AI4Bharat/OpenHands`.

### Recreating the Environment

```powershell
py -3.11 -m venv recognition/.venv
recognition\.venv\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.16.0+cpu
recognition\.venv\Scripts\python.exe -m pip install -r recognition/requirements.txt
recognition\.venv\Scripts\python.exe -m pip check
```

## Official Model & Metadata Provenance

| Artifact | Source / Derivation | Size (bytes) | SHA256 |
| --- | --- | --- | --- |
| `include_slgcn.zip` | `AI4Bharat/OpenHands` (`checkpoints_v1` release) | `40,608,718` | `0aa8eb27091dff71e5ae721a648a7410abb827c495731d3da43c55f195757a52` |
| `epoch=112-step=12203.ckpt` | Extracted from `include_slgcn.zip` (preserved unmodified) | `48,518,201` | `28be94666e7941f795078c06d7ce22b2ea16e711c3d811e91cfafcb2b5e73df8` |
| `include_slgcn_weights.pt` | Tensor-only `state_dict` (`342` tensors) safely extracted from `epoch=112-step=12203.ckpt` via [convert_checkpoint.py](src/convert_checkpoint.py) | `18,998,191` | `650fc4bc7c0dacd9deebc033c16587fd2cae8131bb45fbe2b730ac03d27030f1` |
| `include_metadata.zip` | `AI4Bharat/OpenHands` (`checkpoints_v1` release) | `47,041` | `f4d229aaf56cc85266feb9d8526407513382113294dbe75fc3772f881d0fc6e3` |

- **Code Attribution & License:** Model architecture (`DecoupledGCN`, `SpatialGraph`, `FC`), keypoint preset (`mediapipe_holistic_minimal_27`), and shoulder normalization logic are adapted from [AI4Bharat/OpenHands](https://github.com/AI4Bharat/OpenHands) under the **Apache-2.0 License**.
- **Dataset & Weights Attribution & License:** Checkpoints were trained by AI4Bharat on the **INCLUDE** Indian Sign Language dataset (`https://zenodo.org/record/4010759`, Sridhar et al., ACM MM 2020; Selvaraj et al., OpenHands), licensed under **CC BY 4.0** (attribution required; academic and assessment usage permitted).

## Model Architecture & Preprocessing Specification

- **Architecture (`DecoupledGCN` + `FC`):**
  - Input tensor shape: `(N, C=2, T, V=27)` (x, y normalized coordinates over `T` frames and `27` skeleton nodes).
  - Encoder: 10 `DecoupledGCN_TCN_unit` layers with channels `2 -> 64 (x4) -> 128 (x3, stride 2 at l5) -> 256 (x3, stride 2 at l8)`, `groups=8`, `block_size=41`, spatial/temporal/channel attention, global spatial-temporal average pooling -> `256`-D embedding.
  - Decoder: `FC(256 -> 263, dropout_ratio=0.0)` classification head (`263` isolated ISL glosses).
- **Pose Extraction & Normalization (`preprocessing.py`):**
  - Extractor: `mp.solutions.holistic.Holistic(static_image_mode=False, model_complexity=2)` extracting 33 pose + 21 left hand + 21 right hand = 75 landmarks.
  - Node selection (`mediapipe_holistic_minimal_27`): `[0, 2, 5, 11, 12, 13, 14, 33, 37, 38, 41, 42, 45, 46, 49, 50, 53, 54, 58, 59, 62, 63, 66, 67, 70, 71, 74]`.
  - Graph edges: exact 26 inward edges from `config.yaml`.
  - Normalization (`CenterAndScaleNormalize`): clip-level shoulder centering using indices `(3, 4)` (left/right shoulder) and uniform scaling by `1 / mean_shoulder_distance` (`scale_factor=1`).
  - Temporal handling: variable clip length `T` processed directly (no subsampling configured in `include/sl_gcn/config.yaml`).
- **Vocabulary (`263` classes):** Extracted from `Train_Test_Split/train_include.csv` sorted lexicographically on `Word` (matching `INCLUDEDataset.read_glosses()`).

## Safe Checkpoint Loading & Tensor Extraction

The upstream Lightning checkpoint `epoch=112-step=12203.ckpt` stores `callbacks` dictionary keys referencing `pytorch_lightning.callbacks.model_checkpoint.ModelCheckpoint` and `pytorch_lightning.callbacks.early_stopping.EarlyStopping`. Static pickle disassembly confirmed these globals are used only as metadata dict keys and are never instantiated (`NEWOBJ`/`REDUCE`/`BUILD` are never called on them).

To preserve strict `weights_only=True` security at runtime without `weights_only=False`:
1. [convert_checkpoint.py](src/convert_checkpoint.py) verifies the SHA256 digest and `torch.serialization.get_unsafe_globals_in_checkpoint()`, temporarily allowlists only two non-instantiable inert class-key tokens via `torch.serialization.safe_globals(...)`, extracts only the `342` `state_dict` tensors (`encoder.*`, `decoder.*`), discards optimizer/callback/training metadata, and saves `recognition/models/include_slgcn_weights.pt`.
2. [openhands_slgcn.py](src/openhands_slgcn.py) (`load_slgcn_safely`) loads `include_slgcn_weights.pt` on CPU with pure `torch.load(..., map_location="cpu", weights_only=True)` (zero extra `safe_globals`), enforces `strict=True`, and verifies shape, dtype, and finiteness across every parameter.

Reproduce clean tensor extraction if re-downloading the archive:

```powershell
recognition\.venv\Scripts\python.exe recognition/src/convert_checkpoint.py
```

## Real Video Inference Pipeline (Step 11.3)

Implemented in [video_reader.py](src/video_reader.py), [landmark_extractor.py](src/landmark_extractor.py), [preprocessing.py](src/preprocessing.py), [recognizer.py](src/recognizer.py), and [predict.py](src/predict.py):

1. **Video Validation & Decoding (`video_reader.py`):** Validates MP4/WebM magic bytes, enforces `<= 25 MB` size and `<= 30 s` full-clip duration (even when an optional clip trim `[trim_start_seconds, trim_end_seconds]` is supplied), decodes sequential RGB frames using native model temporal cadence (not the 5 fps motion-analysis downsampler), caps resolution at `960 px` max dimension (preserving aspect ratio) and `300` frames max (bounded memory & latency across 30s clips while preserving `stride=1` on `<= 10–12 s` signs), and always releases `cv2.VideoCapture`.
2. **Holistic Pose Extraction (`landmark_extractor.py`):** Runs `mp.solutions.holistic.Holistic(static_image_mode=False, model_complexity=2)` preserving frame order and left/right handedness (`33` body + `21` left hand + `21` right hand = `75` landmarks, zero-filled without inventing missing points) while recording per-frame detection coverage.
3. **Preprocessing (`preprocessing.py`):** Selects the exact `27` SL-GCN nodes (`mediapipe_holistic_minimal_27`), keeps `(x, y)` dimensions, applies clip-level shoulder centering/scaling (`CenterAndScaleNormalize`), and outputs `(1, 2, T, 27)`.
4. **Provisional Rejection & Uncertainty Thresholds (`recognizer.py`):**
   - `min_pose_coverage = 0.50`, `min_any_hand_coverage = 0.25` (one-handed signs supported), `min_usable_frames = 8`, `min_shoulder_span = 0.02`, `min_coord_std = 1e-4`, `min_confidence_threshold = 0.40`, `min_confidence_margin = 0.10`.
   - Returns explicit rejection or `"uncertain"` status rather than guessing when person/hands/coordinates are missing or softmax scores fall below threshold. Softmax probabilities are model prediction scores, not calibrated confidence or recognition accuracy, and out-of-vocabulary signs, continuous sentences, other sign languages (ASL/JSL), and animated videos are outside model scope.

### CLI Usage

```powershell
recognition\.venv\Scripts\python.exe -m recognition.src.predict --video "path-to-test-video.mp4"
```

### Persistent NDJSON Worker (Express Integration)

```powershell
recognition\.venv\Scripts\python.exe -u -m recognition.src.worker --model-complexity 2 --max-dimension 960 --max-duration 30 --confidence-threshold 0.40
```

Loads `SignLanguageRecognizer` once, emits `{"type":"ready",...}` on `stdout`, accepts newline-delimited JSON commands (`ping`, `recognize`, `shutdown`) on `stdin`, rejects unsupported languages (`!= "ISL"`) or modes (`!= "isolated"`), and keeps library output off `stdout`.

## Verification Tests

```powershell
recognition\.venv\Scripts\python.exe -m unittest discover -s recognition/tests -v
```
