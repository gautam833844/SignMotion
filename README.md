# SignMotion

SignMotion is a **video-upload-based sign language recognition prototype** developed as an assistive communication project for the Software Developer Intern assessment at Frigga Cloud Labs.

**Repository:** https://github.com/gautam833844/SignMotion

Using the MERN stack alongside an isolated Python inference worker powered by **AI4Bharat OpenHands SL-GCN** and **MediaPipe Holistic**, SignMotion accepts uploaded Indian Sign Language (ISL) videos, translates isolated signs into readable text, supports user confirmation/correction, text-to-speech playback, exportable reports, and stores analysis metadata in MongoDB—without permanently storing uploaded video files or raw skeletal landmarks.

> **Experimental Prototype Notice:** SignMotion is intentionally finalized as an **isolated-sign video-upload prototype** for Indian Sign Language (ISL). It does **not** translate arbitrary sentences, and predictions are unconfirmed suggestions requiring user verification—prediction scores are **not** guaranteed accuracy, and unsupported gestures may produce incorrect predictions. **Do not rely on SignMotion for medical, emergency, or other critical communication.**

---

## Problem Statement

Deaf and hard-of-hearing individuals who communicate using sign language often experience barriers during everyday conversations with people who do not know sign language, and qualified human interpreters are not always available on demand.

## Objectives

1. Demonstrate the technical feasibility of genuine neural sign language recognition integrated cleanly into a full-stack web architecture.
2. Build an accessible communication interface featuring prominent recognized text, explicit user confirmation/editing separate from model output, large communication display, deliberate speech playback, customizable themes, and assistive settings.
3. Process uploaded videos ephemerally with strict validation and reliable temporary file cleanup, persisting only non-media metadata and confirmed text in MongoDB.
4. Measure honest model accuracy, failure modes, latency bottlenecks, and confidence-gating behavior before planning real-time mobile deployment.

---

## Current Working Prototype Scope

### Implemented Features

- **Sign Language to Text Workspace:** Drag-and-drop or manual MP4/WebM upload (`<= 25 MB`, `<= 30 seconds`), local video preview, and optional user-controlled **Clip Trim Range** (`trimStartSeconds` / `trimEndSeconds`) to isolate an active sign inside longer videos.
- **Pretrained ISL Recognition Engine:** Genuine **OpenHands SL-GCN** (`263` isolated Indian Sign Language word glosses trained on INCLUDE) running on CPU inside a persistent Python NDJSON worker, returning Top-1 gloss, uncalibrated prediction scores, Top-5 candidates, and structured uncertainty/rejection statuses (`no_person_detected`, `insufficient_hand_coverage`, `uncertain`, etc.).
- **Accessible Recognized Text Controls:** Highlighted **Recognized Text** card separating unconfirmed model guesses from user-confirmed/corrected text, immediately followed by **Copy**, deliberate **Speak** (browser `SpeechSynthesis`, never auto-triggered on unconfirmed guesses), and **Large Display** mode.
- **Searchable History & Exportable Reports:** Newest-first MongoDB `recognitions` history supporting complete-database text search and status filtering prior to pagination, detail inspection, confirmation updates, deletion, plus `.txt`, `.json`, and browser print / Save as PDF report generation.
- **Theming & Accessibility Preferences:** Curated **Dark**, **Light**, and **System** theme modes (`localStorage` persisted without startup flash), font-scale options (**Normal / Large / Extra-Large**), configurable speech rate and voice selector, and reduced-motion preference.
- **Preserved Secondary Motion Diagnostics:** Ephemeral FFmpeg grayscale pixel-difference motion analyzer (`POST /api/videos/analyze`, `/api/analyses`) retained under **Advanced Diagnostics** on the About page.

### Explicitly Outside Current Scope

- Live mobile/webcam camera recognition or streaming video frames.
- Continuous sentence-level sign language translation or fingerspelling.
- Other sign languages (ASL, JSL, etc.) or anime/animated videos.
- Multi-user authentication or cloud object storage.

---

## System Architecture

```text
+------------------------------+   HTTP (JSON / Multipart)    +-------------------------------+
|    React Client (Vite 7)     | <--------------------------> |   Express 5 API (Node.js)     |
|  client/src/* (Port 5173)    |                              |   server/* (Port 5000, ESM)   |
+------------------------------+                              +------+-----------------+------+
                                                                     |                 |
                              +--------------------------------------+                 +------------------------------+
                              |  NDJSON over stdin/stdout (1 active, bounded queue)                                   |
                              v                                                                                       v
             +------------------------------------+     Temporary UUID MP4/WebM     +--------------------------------------+
             | Persistent Python Recognition Worker| <-----------------------------> |  FFprobe Validation + MongoDB         |
             | recognition/src/worker.py           |   (server/tmp/uploads, deleted |  (recognitions & analyses metadata,   |
             | MediaPipe Holistic -> SL-GCN CPU    |    in controller finally block) |   FFmpeg grayscale motion diagnostics)|
             +------------------------------------+                                 +--------------------------------------+
```

See [docs/architecture.md](docs/architecture.md) for detailed component responsibilities, schemas, concurrency bounds, and API behavior, and [recognition/README.md](recognition/README.md) for model architecture, safe `weights_only=True` extraction, and provenance.

### API Endpoints Summary

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Express API liveness check (`200`). |
| `GET` | `/api/ready` | MongoDB readiness check (`200` connected, `503` unavailable). |
| `GET` | `/api/recognition/status` | Persistent Python worker readiness, queue bounds, model ID, and DB status. |
| `GET` | `/api/recognition/vocabulary` | Returns the `263` supported isolated ISL word glosses. |
| `POST` | `/api/recognition/suggest-trim` | Advisory inactive-footage trim suggestion for uploaded MP4/WebM clips. |
| `POST` | `/api/recognition/analyze` | Validates upload (`<= 25 MB`, `<= 30 s`, `language=ISL`, `mode=isolated`), runs optional trimmed SL-GCN inference, saves metadata to `recognitions`, and deletes temp upload. |
| `GET` | `/api/recognition/records` | Newest-first paginated recognition history with DB-side `search` and `status` filters. |
| `GET` | `/api/recognition/records/:id` | Retrieves a single recognition record by ObjectId. |
| `PATCH` | `/api/recognition/records/:id` | Updates user-confirmed/corrected text independently from model output. |
| `DELETE` | `/api/recognition/records/:id` | Deletes a single recognition record. |
| `POST` | `/api/videos/validate` | FFprobe-only MP4/WebM upload validation (no persistence). |
| `POST` | `/api/videos/analyze` | Secondary FFmpeg grayscale pixel-difference motion analysis (no persistence). |
| `POST` | `/api/analyses` | Runs secondary motion analysis and saves metadata to `analyses`. |
| `GET` / `DELETE` | `/api/analyses`, `/api/analyses/:id` | Lists, fetches, or deletes secondary motion analysis records. |

---

## Technologies Used

- **Frontend:** React `^19.3.1`, Vite `^7.3.8`, `oxlint` (`^1.97.0`), native Fetch API + Web `SpeechSynthesis`, custom CSS design tokens (no external UI or runtime libraries added).
- **Backend:** Node.js (ES Modules), Express `^5.3.0`, Multer `^2.5.0`, Mongoose `^9.13.6`, CORS `^2.8.6`, dotenv `^18.0.10`, built-in `node --test` + Supertest `^7.3.2`.
- **Database:** Local MongoDB Community Server (`127.0.0.1:27017` only).
- **Video Processing:** FFmpeg & FFprobe (external binaries, invoked with `shell: false`).
- **Sign Recognition:** Python `3.11.9`, PyTorch `2.16.0+cpu`, MediaPipe `0.10.21` (Holistic), OpenCV (`opencv-contrib-python==4.11.0.86`), NumPy `1.26.4`, OmegaConf `2.4.0`.

---

## Installation & Setup Instructions

### Prerequisites

- **Node.js** and `npm.cmd` (PowerShell)
- **Python 3.11** (required for `mediapipe==0.10.21` `mp.solutions.holistic` Windows wheels)
- **FFmpeg** and **FFprobe** accessible via `PATH` or configured via `server/.env`
- **MongoDB Community Server** listening locally on `127.0.0.1:27017`

### 1. Recognition Environment & Model Weights

From the repository root (see [recognition/README.md](recognition/README.md) for exact hashes, licenses, and safe extraction instructions):

```powershell
py -3.11 -m venv recognition/.venv
recognition\.venv\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.16.0+cpu
recognition\.venv\Scripts\python.exe -m pip install -r recognition/requirements.txt
recognition\.venv\Scripts\python.exe -m pip check
```

Download `include_slgcn.zip` and `include_metadata.zip` from the official [AI4Bharat/OpenHands releases (`checkpoints_v1`)](https://github.com/AI4Bharat/OpenHands/releases), extract them into `recognition/models/` (excluded from Git), and convert to clean tensor-only weights:

```powershell
recognition\.venv\Scripts\python.exe recognition/src/convert_checkpoint.py
```

### 2. Backend Configuration & Database

From `server/`:

1. Copy [server/.env.example](server/.env.example) to `server/.env` (excluded from Git via `.gitignore`).
2. Configure local MongoDB and recognition defaults (never commit `.env` or log secrets):
   ```env
   MONGODB_URI=mongodb://127.0.0.1:27017/signmotion
   MAX_VIDEO_DURATION_SECONDS=30
   RECOGNITION_TIMEOUT_MS=180000
   ```
3. Install dependencies (`npm.cmd install`) and start MongoDB service (`127.0.0.1:27017`).

### 3. Frontend Configuration

From `client/`:

1. Optionally copy [client/.env.example](client/.env.example) to `client/.env` if overriding `VITE_API_BASE_URL` (defaults to `http://localhost:5000`).
2. Install dependencies (`npm.cmd install`).

### 4. Running & Testing

- **Start Backend (`server/`):** `npm.cmd start` (or `npm.cmd run dev`) -> listens on `http://127.0.0.1:5000`
- **Start Frontend (`client/`):** `npm.cmd run dev` -> listens on `http://localhost:5173`
- **Frontend Lint & Build (`client/`):** `npm.cmd run lint` and `npm.cmd run build`
- **Frontend Utility Tests (`client/`):** `npm.cmd test` (`node --test tests`, no extra framework)
- **Backend Automated Tests (`server/`):** `npm.cmd test`
- **Python Recognition Tests (repo root):** `recognition\.venv\Scripts\python.exe -m unittest discover -s recognition/tests -v`

---

## Verification Status

- **Automated Tests:** **`107 / 107` passing** (`76/76` backend `node --test`, `21/21` Python `unittest`, `10/10` frontend utility `node --test`).
- **Frontend Lint & Build:** `oxlint` **`0` warnings / `0` errors** (`33` files); `vite build` **passed**.
- **Manual Browser Testing:** **Passed** (user-confirmed end-to-end verification across upload, preview, trim, recognition, advisory warnings, confirmation, speech, reports, history, themes, and navigation persistence).

## Application Screenshots

All screenshots below are genuine captures from the local SignMotion application running against the Express API, local MongoDB, and the pretrained **AI4Bharat OpenHands SL-GCN** worker (`docs/screenshots/`).

### 1. Sign Recognition Workspace

![SignMotion Sign Recognition Workspace](docs/screenshots/Screenshot%202026-12-18%20205516.png)

*Primary Sign Recognition workspace displaying live readiness indicators (**API Online**, **Database Connected**, **SL-GCN Ready (ISL)**), explicit `263 INCLUDE glosses` scope notice, and MP4/WebM drag-and-drop upload controls. (Captured on `2026-12-18` under the earlier `15 s` limit prior to expanding uploads to `30 s` and adding the simplified "Sign Language to Text" heading and theme toggle in Step 11.6.1.)*

### 2. Recognition History & Authentic `Clock` Report Detail

![SignMotion Recognition History and Clock Report Detail](docs/screenshots/Screenshot%202026-12-18%20211823.png)

*MongoDB-backed Recognition History table and expanded report detail for an authentic held-out INCLUDE **Clock** sample (`100%` uncalibrated model prediction score, `100%` pose coverage, `98.8%` hand coverage, `54.2 s` CPU processing time), showing the **Unconfirmed** status kept strictly separate from user-confirmed communication text alongside JSON export and print options.*

### 3. Recognized Text Controls & Extended-Clip Limitation Example

![SignMotion Recognized Text Card Showing Extended-Clip Misclassification](docs/screenshots/Screenshot%202026-12-18%20225600.png)

*Dedicated **Recognized Text** output card with Top-5 candidate chips, editable confirmation workflow, **Copy / Speak / Large Display** controls (disabled until explicit user confirmation), report export buttons (`.txt`, `.json`, Print / PDF), landmark coverage bars, and video/model metadata. This real capture illustrates the documented limitation on an artificially extended **`20 s`** `Clock` clip containing trailing stationary frames, which the model misclassified as **`rich` (`61.95%` uncalibrated score)**—motivating the Clip Trim Range control and advisory quality warnings.*

### 4. Secondary Motion Diagnostics Workspace

![SignMotion Secondary Motion Diagnostics Workspace](docs/screenshots/Screenshot%202026-12-18%20142052.png)

*Preserved FFmpeg grayscale pixel-difference motion analysis view (retained under **Advanced Diagnostics** on the About page for secondary technical inspection).*

> **Archived Iteration Captures:** Five additional `2026-12-18` captures remain in `docs/screenshots/` documenting earlier pre-recognition dashboard iterations and empty history states; they are intentionally excluded from the main README gallery to avoid duplicating views or displaying superseded prototype text.

### Demonstration Video

*Demonstration video: **Not provided**.*

---

## Actual Evaluation Results & Limitations

Full reproducible results and per-stage profiling are recorded in [docs/recognition-evaluation.md](docs/recognition-evaluation.md).

### Measured Benchmark Highlights (Pretrained SL-GCN, `mc=2, max_dimension=960`, CPU)

- **Selected Held-Out ISL Subset (`N = 28` INCLUDE clips across 11 categories):**
  - **25 / 28** Top-1 correct predictions (**89.29%**).
  - **28 / 28** Top-5 matches (**100.00%**; all `3` Top-1 misses ranked `#2`).
- **Unsuitable, Degraded & Unsupported Inputs (`N = 11` clips):**
  - **4 / 11** cleanly rejected (`no_person_detected` or `insufficient_hand_coverage`).
  - **7 / 11** false acceptances (**63.64%**) above the provisional `0.40` confidence threshold—including walking pedestrians, ordinary hand/arm movements, partially cropped hands, and out-of-vocabulary ASL clips.
- **Performance Bottleneck:** MediaPipe Holistic CPU extraction accounts for **92.6%** of warm inference latency (~`9.36 s` mean on short `2–4 s` INCLUDE clips; `62.99 s` on a `3.52 s` trimmed segment vs. `171.16 s` untrimmed on a `30 s` test clip under heavy CPU load).
- **Prediction Instability Example (AI-Generated Clip, Step 16.1):** On a `10.03 s` AI-generated MP4 with no verified ISL ground truth (hands visible only during `1.0–4.2 s`, `31.67%` overall hand coverage), changing the analyzed window shifted the model's top prediction dramatically: **`Page`** (`72.40%`, untrimmed `0–10.03 s`) → **`Dog`** (`93.09%`, trimmed `0–4.0 s`) → **`Spring`** (`97.54%`, trimmed `1.0–3.5 s`). **None of these predictions is claimed as the verified meaning of that clip.** Pixel-difference Smart Trim did not trigger (`shouldSuggest: false`) because ambient/AI-render motion stayed active across `5–10 s` despite zero detected hands. To flag such cases without breaking authentic ISL signs (`Dog 37.4%`, `Cat 37.7%`), SignMotion now displays non-blocking **advisory quality warnings** when hand coverage is `< 50%` or the top-2 score gap is `< 15` percentage points.

> **Accuracy Disclaimer:** These metrics reflect only small sampled clips under controlled conditions and **do not guarantee real-world recognition accuracy** across unseen signers, environments, or out-of-vocabulary movements. Predictions are suggestions requiring user confirmation, and SignMotion must not be relied upon for medical, emergency, or other critical communication.

### Separate Research Extension: Experimental Phrase Recognition (Not Integrated)

An isolated `18`-phrase ISL classification study was conducted separately in `D:\SignMotion_SLT_Lab` using the **ISL-CSLTR** corpus (`DOI: 10.17632/kcmpdxky7p.1`, `CC BY 4.0`). Although adding an `UNKNOWN` class reduced unsupported-phrase false accepts (`0/10` on the frozen test subset), overall gated held-out accuracy was only **`6/36` (`16.7%`)**, accepted-prediction correctness was **`6/14` (`42.9%`)**, and the low-resolution session (`S07`) collapsed to **`0/18` (`0.0%`)**. That experimental model was **rejected for deployment and is not integrated into SignMotion**. See [docs/phrase-recognition-experiment.md](docs/phrase-recognition-experiment.md) for full methodology, verified metrics, failures, and limitations.

### Current Technical Limitations

1. **Vocabulary & Language Scope:** Restricted to `263` isolated ISL glosses; continuous phrases, ASL, JSL, and animated characters are not supported.
2. **Closed-Set Softmax Confidence:** Softmax scores (`modelScore`) are uncalibrated and cannot reliably filter out-of-distribution human motion (`7/11` false accepts above).
3. **Duration & Idle Frames:** Untrimmed `12–30 s` videos containing static holds or non-signing segments dilute clip-level spatial/temporal representations unless isolated via the **Clip Trim Range** control.
4. **Sequential CPU Execution:** One persistent worker processes one recognition job at a time (bounded waiting queue of `5`); abrupt `SIGKILL` or power loss cannot guarantee cleanup of in-flight temporary uploads.

---

## Future Product Vision & Roadmap

**Long-Term Objective:** Evolve SignMotion into a camera-based sign language communication application that translates signing into readable captions directly below the live feed—inspired by the interaction concept of tools such as **Google Lens**.

All items below represent **future scope only (not currently implemented)**:

1. **Larger & More Diverse Sentence-Level Datasets:** Gather substantially larger multi-signer corpora covering diverse resolutions, lighting conditions, camera distances, and regional signing styles.
2. **Reliable Continuous Sign Language Translation:** Transition from isolated single-word classification to sequence modeling and sign grammar understanding for multi-word sentences.
3. **Improved Unknown-Input Rejection:** Filter unsupported signs, non-signing human movement, and out-of-language clips without sacrificing valid recognition recall.
4. **Real-Time Camera Recognition:** Process live camera streams and render low-latency captions directly beneath the viewfinder instead of requiring manual file uploads.
5. **Multiple Sign Languages:** Train and serve distinct, validated model pipelines for additional sign languages (such as ASL and JSL) with explicit language selection.
6. **Animated Signing Research:** Study and evaluate synthetic or animated signing content separately from real human signing videos.

---

## Attribution & Development Log

- **Pretrained Model & Code:** [AI4Bharat/OpenHands](https://github.com/AI4Bharat/OpenHands) SL-GCN architecture and preprocessing logic (**Apache-2.0 License**).
- **Training Dataset (Primary Prototype):** **INCLUDE** Indian Sign Language dataset (`https://zenodo.org/record/4010759`, Sridhar et al., ACM MM 2020; **CC BY 4.0**). See [recognition/README.md](recognition/README.md) for artifact SHA-256 digests and provenance.
- **Research-Only Dataset (Not Integrated):** **ISL-CSLTR** corpus (`DOI: 10.17632/kcmpdxky7p.1`, **CC BY 4.0**), documented in [docs/phrase-recognition-experiment.md](docs/phrase-recognition-experiment.md).
- **Code0 Demonstration & Activity Log:** See [docs/code0-demonstration.md](docs/code0-demonstration.md) for the **5-scenario Code0 demonstration and comparative evaluation guide** (`1` observed user-reported architecture exploration session with raw transcript pending archive, plus `4` clearly labeled **reference-based examples** grounded in verified reviews, Step 17.1.1 bug fixes, and `107/107` test results) and [docs/code0-activity-log.md](docs/code0-activity-log.md) for the genuine activity log. See [docs/assessment-compliance.md](docs/assessment-compliance.md) for full assessment checklist status.
