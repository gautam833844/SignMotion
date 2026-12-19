# SignMotion — Isolated ISL Recognition Evaluation & Profiling Report

## 1. Scope & Attribution

- **Model:** [AI4Bharat/OpenHands](https://github.com/AI4Bharat/OpenHands) `DecoupledGCN` (`SL-GCN`), `Apache-2.0` code license, weights `include_slgcn_weights.pt` extracted cleanly (`weights_only=True`) from `checkpoints_v1/include_slgcn.zip`.
- **Dataset:** **INCLUDE** (`https://zenodo.org/record/4010759`, Sridhar et al., ACM MM 2020), `CC BY 4.0`, `263` isolated Indian Sign Language (ISL) word glosses.
- **Additional Non-Signing / Out-of-Vocabulary Evaluation Clips:** [intel-iot-devkit/sample-videos](https://github.com/intel-iot-devkit/sample-videos), `CC BY 4.0`.
- **Reproducible Evaluation Runner:** [recognition/evaluation/evaluate.py](../recognition/evaluation/evaluate.py)
- **Raw Saved Outputs (paths scrubbed):** [recognition/evaluation/results.json](../recognition/evaluation/results.json), [recognition/evaluation/results.csv](../recognition/evaluation/results.csv)

> **Scope notice:** All evaluations test isolated word-level clips only. Results on this 28-clip subset do not represent full-dataset generalization, continuous signing, other sign languages (ASL/JSL), or animated videos. Raw downloaded video files remain temporary and Git-ignored.

---

## 2. Baseline Configuration & Provisional Thresholds

- **Runtime:** Python `3.11.9` CPU (`torch==2.16.0+cpu`, `mediapipe==0.10.21`, `opencv-contrib-python==4.11.0.86`, `numpy==1.26.4`).
- **Baseline Preprocessing:**
  - Step 11.4 evaluation container limits (prior to Step 11.6.1): MP4/WebM, `<= 25 MB`, `<= 15.0 s`, `<= 450` frames, native FPS preserved (application limits were subsequently updated in Step 11.6.1 to `<= 30.0 s` max duration, `<= 300` frames max, `180000 ms` worker timeout, and optional clip trimming).
  - Baseline MediaPipe config: `Holistic(static_image_mode=False, model_complexity=2)`, `max_dimension=960` px.
  - Tensor shape: `(1, 2, T, 27)` using OpenHands `mediapipe_holistic_minimal_27` and clip-level shoulder normalization.
- **Provisional Rejection & Uncertainty Thresholds:**
  - `min_pose_coverage = 0.50`
  - `min_any_hand_coverage = 0.25` (single-handed signs accepted)
  - `min_usable_frames = 8`
  - `min_shoulder_span = 0.02`, `min_coord_std = 1e-4`
  - `min_confidence_threshold = 0.40`, `min_confidence_margin = 0.10`

---

## 3. Expanded Real-Video INCLUDE Evaluation (`N = 28`)

Evaluated `28` distinct held-out `test_include.csv` `.MP4` signs across all `11` dataset categories containing native `.MP4` test files (`8` initial Step 11.3 signs + `20` newly sampled Step 11.4 signs).

| Subset (`mc=2, dim=960`) | Tested (`N`) | Top-1 Correct (Rejected=Fail) | Top-1 Accuracy | Top-5 Accuracy | Accepted (`status=recognized`) | Acceptance Rate | Accuracy Among Accepted | Incorrect | Rejected |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Step 11.4 Expanded New Clips** | `20` | `17` | `85.00%` | `100.00%` | `20` | `100.00%` | `85.00%` | `3` | `0` |
| **Combined All Held-Out Clips** | `28` | `25` | `89.29%` | `100.00%` | `28` | `100.00%` | `89.29%` | `3` | `0` |

### Baseline Misses (`3 / 28`, All Found in Top-5)

1. `Colours/54. Black/MVI_8619.MP4` (`Black`) → predicted `Attack` (`0.999764`); expected `Black` at rank 2 (`0.0002`).
2. `Days_and_Time/86. Time/MVI_9202.MP4` (`Time`) → predicted `Brown` (`0.644335`); expected `Time` at rank 2 (`0.1809`).
3. `Seasons/63. Winter/MVI_9129.MP4` (`Winter`) → predicted `cold` (`0.814383`); expected `Winter` at rank 2 (`0.1820`).

---

## 4. Unknown, Non-Signing, Degraded & Unsupported Sign Evaluation (`N = 11`)

Measured under baseline (`mc=2, dim=960, min_confidence_threshold=0.40`):

| Case ID | Input Type | Actual Status | Predicted Sign | Score | Result |
| --- | --- | --- | --- | ---: | --- |
| `standing_no_signing` | Person standing without signing (`head-pose-face-detection-female`, 8s) | `insufficient_hand_coverage` (`hand=0.00`) | `null` | `null` | Rejected cleanly |
| `no_hands_crop` | Upper-torso human without visible hands | `insufficient_hand_coverage` (`hand=0.00`) | `null` | `null` | Rejected cleanly |
| `low_light_blurred_clock` | Severe low-light + blurred `Clock` (`brightness=-0.45, gblur=5.0`) | `insufficient_hand_coverage` (`hand=0.2262`) | `null` | `null` | Rejected cleanly |
| `moving_object_no_person` | Synthetic moving object without person | `no_person_detected` (`pose=0.00`) | `null` | `null` | Rejected cleanly |
| `walking_person` | Walking pedestrian (`face-demographics-walking`, 8s) | `recognized` (`pose=0.6354, hand=0.4479`) | `Computer` | `0.998804` | **False Accept** |
| `ordinary_hand_movement` | Driver hand/arm actions (`driver-action-recognition`, 8s) | `recognized` (`pose=1.00, hand=0.9917`) | `Boat` | `0.787170` | **False Accept** |
| `partial_hands_clock` | Cropped `Clock` with partially clipped hands | `recognized` (`hand=0.4762`) | `Religion` | `0.694377` | **False Accept** (`Clock` `0.0110`) |
| `asl_please` | Unsupported ASL `please` (out of vocabulary) | `recognized` | `Grandfather` | `0.994063` | **False Accept** |
| `asl_want` | Unsupported ASL `want` (out of vocabulary) | `recognized` | `happy` | `0.949811` | **False Accept** |
| `asl_milk` | Unsupported ASL `milk` (out of vocabulary) | `recognized` | `Player` | `0.494740` | **False Accept** |
| `asl_hungry` | Unsupported ASL `hungry` (out of vocabulary) | `recognized` | `Pocket` | `0.967656` | **False Accept** |

- **False Acceptance Summary:** `7 / 11` non-ISL / degraded inputs (**`63.64%`** false acceptance rate) were confidently accepted above `0.40`.
- **Root Cause:** Closed-set `CrossEntropyLoss` models without an out-of-distribution rejection class assign high softmax mass even when pose/hand trajectories depict walking, driving, cropped hands, or ASL gestures. Coverage and softmax thresholds filter missing-person/missing-hand/dark scenes well, but **cannot reliably filter arbitrary visible human motion or non-ISL signs**.

---

## 5. Stage-Level Performance Profiling

- **Cold Subprocess Startup (`python -m ...` fresh import + weights + init):**
  - Python + package imports (`torch`, `mediapipe`, `cv2`, `numpy`, `omegaconf`): **`3,720.17 ms`**
  - `SignLanguageRecognizer()` init (`weights_only=True` load + vocab): **`156.27 ms`**
  - **Total cold-start tax per CLI subprocess:** **`3,876.44 ms` (~3.88 s)**
- **Warm Pipeline Stage Breakdown (Mean across 28 INCLUDE clips at Baseline `mc=2, dim=960`):**
  - Video decoding (`decodeMs`): **`656.28 ms`** (`7.0%`)
  - **MediaPipe Holistic extraction (`landmarkExtractionMs`):** **`8,659.05 ms` (`92.6%`)**
  - Coordinate selection + normalization (`preprocessingMs`): **`1.44 ms`** (`0.02%`)
  - PyTorch SL-GCN forward pass (`modelInferenceMs`): **`38.93 ms`** (`0.42%`)
  - **Total warm execution (`meanProcessingTimeMs`):** **`9,355.85 ms`** (`min = 7,054.29 ms`, `max = 14,273.40 ms`)

**Bottleneck:** MediaPipe Holistic CPU landmark detection accounts for **92.6%** of warm runtime (and cold Python imports add **3.88 s** when spawning a fresh process per request). Normalization and SL-GCN CPU inference combined take ~**40 ms**.

---

## 6. Controlled Optimization Benchmark (`N = 28` Held-Out Clips)

| Config (`mc : max_dim`) | All-28 Top-1 | Exp-20 Top-1 | Top-5 | Acceptance | Mean Hand Cov | Avg Time (ms) | Max Time (ms) | Extraction (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **`2 : 960` (Baseline)** | `89.29%` (`25/28`) | `85.00%` | `100.0%` | `100.0%` | `0.7545` | `9,355.85` | `14,273.40` | `8,659.05` |
| **`2 : 640`** | `92.86%` (`26/28`) | `90.00%` | `100.0%` | `100.0%` | `0.7402` | `10,573.29` | `21,594.22` | `9,833.21` |
| **`1 : 960`** | `85.71%` (`24/28`) | `80.00%` | `100.0%` | `96.43%` | `0.7525` | **`4,125.68`** | **`6,211.84`** | **`3,441.63`** |
| **`1 : 640`** | `82.14%` (`23/28`) | `80.00%` | `100.0%` | `100.0%` | `0.7319` | `4,075.07` | `6,248.21` | `3,358.23` |

### Selected Configuration & Rationale
- **Selected Default:** Keep **`model_complexity=2, max_dimension=960` on CPU** as the default configuration, preserving full accuracy parity (`89.29%` across `28` clips) and alignment with OpenHands pretraining (`model_complexity=2`), while exposing **`model_complexity=1` (`~4.1 s` mean, `~6.2 s` max, `-3.6%` Top-1 on this sample)** as an explicit configurable low-latency mode.
- **Why not lower `max_dimension` to `640`?** Reducing `max_dimension` below `960` degraded hand coverage (`0.7545 -> 0.7402`), worsened latency (`9.36 s -> 10.57 s`, max `21.59 s` due to internal Holistic hand ROI re-detection), and reduced accuracy at `mc=1` (`82.14%`).
- **CPU Default:** SL-GCN forward inference already runs in ~`39 ms` on CPU; GPU migration yields negligible speedup while MediaPipe CPU Holistic remains the bottleneck (`92.6%`).

---

## 7. Recommended Python–Express Integration Architecture

| Factor | Per-Request Python Subprocess | **Persistent Local Python Worker (Recommended)** |
| --- | --- | --- |
| **Model & Import Overhead** | Pays `~3.88 s` import/load penalty on **every** upload. | Pays `~3.88 s` **once at backend startup** (`0 ms` per request thereafter). |
| **Total Time per 3–4s Clip** | `~13.2 s` average (`~18 s+` max). | `~9.4 s` average (`~14.3 s` max) with `mc=2`; `~4.1 s` with `mc=1`. |
| **Concurrency & Memory** | Duplicates Python, PyTorch, and MediaPipe process memory per concurrent request; risks contention if unbounded. | Single resident worker serialized cleanly via Express `createConcurrencyLimiter(1)` (single model copy in memory and serialized CPU MediaPipe without thread thrashing). |
| **Communication** | `spawn`/`execFile` CLI (`--video <path>`), JSON on `stdout`. | Long-lived child process communicating via **newline-delimited JSON over `stdin`/`stdout`** (zero extra localhost HTTP port or firewall surface; falls back cleanly to subprocess restart on crash/timeout). |
| **Timeouts, Cancellation & Cleanup** | Kill child PID on `AbortSignal` / timeout; Express `try/finally` unlinks temp video in `TEMP_UPLOAD_DIR`. | Request timeout / `AbortSignal` cancels wait, kills & respawns worker if stuck mid-frame, and Express `try/finally` still unlinks the temporary upload immediately. |

**Recommendation:** Use a **single persistent local Python worker managed over `stdin`/`stdout` JSON lines** (guarded by Node's existing `createConcurrencyLimiter`, timeout/respawn recovery, and `TEMP_UPLOAD_DIR` `try/finally` cleanup, with a simple `execFile` subprocess mode supported cleanly as test fallback).

---

## 8. Prediction Instability Observation (User-Uploaded AI-Generated Clip, Step 16.1)

A `10.03 s` AI-generated MP4 video (`1280×720`, `24 fps`, `240` frames) with **no verified ISL ground truth** was evaluated across three window ranges using the default `mc=2, max_dimension=960` configuration (no model weights or thresholds were changed):

| Window | Frames | Any-Hand Coverage | Predicted Gloss | Score (Uncalibrated) | Top-2 Margin |
| --- | ---: | ---: | --- | ---: | ---: |
| `0.0–10.03 s` (untrimmed) | `240` | `31.67%` (`76/240`) | `Page` | `72.40%` | `59.3 pp` (`Dog 13.1%`, `Grandmother 13.0%`) |
| `0.0–4.0 s` (trimmed) | `96` | `74.0%` (`71/96`) | `Dog` | `93.09%` | `87.0 pp` (`Spring 6.1%`) |
| `1.0–3.5 s` (trimmed) | `60` | `100.0%` (`60/60`) | `Spring` | `97.54%` | `96.6 pp` (`Thankyou 1.0%`, `Howareyou 0.9%`) |

- **None of `Page`, `Dog`, or `Spring` is claimed to be the verified meaning of this video.** Shifting the crop window by `0.5–1.0 s` flipped confident closed-set predictions completely across unrelated classes.
- **Per-second hand visibility & Smart Trim limit:** Hand landmarks appeared almost exclusively between `1.0–4.2 s` (`0.0%` hands in `0–1 s` and `5–10 s`). Existing pixel-difference Smart Trim returned `shouldSuggest: false` (`no_excess_inactive_footage`) because continuous ambient/body/AI-render motion stayed above `0.45%` across all timestamps (`peak 8.89%`, `avg 3.50%`).
- **Why thresholds were kept unchanged:** Gate sweep over the existing `28` authentic INCLUDE clips + `11` OOD clips confirmed that raising `min_any_hand_coverage` to `0.50` immediately rejects `5` valid authentic signs (including `Dog 37.4%`, `Cat 37.7%`, `Pink 40.6%`, `Book 43.2%`), while still failing to stop well-framed non-signing motion or ASL gestures (`asl_please`, `asl_hungry`, `asl_want` all have `85–100%` hands and `95–99%` scores).
- **Mitigation implemented (Step 16.2):** Non-blocking advisory UI warnings appear when `anyHandCoverage < 50%` or the top-2 prediction score gap is `< 15` percentage points, clearly noting they are advisory indicators rather than guarantees of accuracy or language detection.

---

## 9. Reproduction Command

```powershell
D:\SignMotion\recognition\.venv\Scripts\python.exe -m recognition.evaluation.evaluate `
  --dataset-manifest recognition/tmp/include_eval/manifest.json `
  --unknown-manifest recognition/tmp/unknown_eval/manifest.json `
  --configs 2:960 2:640 1:960 1:640 `
  --output-json recognition/evaluation/results.json `
  --output-csv recognition/evaluation/results.csv
```
