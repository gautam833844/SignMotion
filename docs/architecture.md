# SignMotion Architecture

## Overview

SignMotion is a MERN-stack **video-upload-based assistive communication prototype** providing isolated Indian Sign Language (ISL) word recognition (`Recognition`) powered by a persistent Python SL-GCN inference worker over newline-delimited JSON (NDJSON), alongside secondary pixel-difference motion diagnostics (`Analysis`). Uploaded video files are processed ephemerally and removed in `finally` blocks without storing videos or raw landmarks in MongoDB.

Sign recognition is strictly scoped to **263 isolated ISL word glosses** from the INCLUDE dataset; continuous sentence translation, live camera recognition, other sign languages (ASL/JSL), and animated videos are outside the current prototype scope.

## Implemented System Architecture

```text
+-----------------------+        HTTP (JSON / Multipart)       +------------------------+
|   React Client (UI)   | <----------------------------------> |  Express API (Node.js) |
|  client/src/*         |                                      |  server/* (ES Modules) |
+-----------------------+                                      +-----------+------------+
                                                                           |
                                           +-------------------------------+-------------------------------+
                                           |                                                               |
                                           v                                                               v
                           +-------------------------------+                               +-------------------------------+
                           |  Ephemeral Video Processing   |                               |      MongoDB Database         |
                           |  (Temp Upload + FFmpeg/probe) |                               |  (Analysis Metadata Storage)  |
                           +-------------------------------+                               +-------------------------------+
```

### Component Responsibilities

- **Frontend (`client/`):**
  - `src/components/`: Reusable UI components for video upload, preview/trim range controls, standalone **Recognized Text** workspace, Light/Dark/System themes, Accessibility Settings, searchable recognition history, printable/downloadable reports, and motion diagnostics charts.
  - `src/pages/`: Primary application views (`SignRecognitionPage` ("Sign Language to Text"), `RecognitionHistoryPage`, `VocabularyPage`, `AboutPage`), plus secondary `NewAnalysisPage` and `HistoryPage` accessible via Advanced Diagnostics.
  - `src/services/`: Fetch API client (`api.js`) supporting `VITE_API_BASE_URL` and `AbortController` cancellation.
  - `src/utils/`: Formatters, `.txt`/`.json` report builders, local settings persistence (`settings.js`), and client-side video validation (`<= 25 MB`, `<= 30s`).
- **Backend (`server/`):**
  - `config/`: Environment loading/validation (`env.js`) and MongoDB/Mongoose connection lifecycle (`database.js`).
  - `routes/`: Express route definitions (`health.routes.js`, `video.routes.js`, `analysis.routes.js`, and `recognition.routes.js` for `/api/recognition/status` and `/api/recognition/analyze`).
  - `controllers/`: Request/response orchestration (`health.controller.js`, `video.controller.js`, `analysis.controller.js`, `recognition.controller.js`).
  - `middleware/`: Centralized 404/error handling (`error.middleware.js`) and Multer single-video disk upload handling (`upload.middleware.js`).
  - `services/`: Shared analysis orchestration (`videoPipeline.service.js`), FFprobe validation (`videoProbe.service.js`), FFmpeg grayscale streaming (`frameExtractor.service.js`), pixel-difference motion analysis (`motionAnalysis.service.js`), MongoDB CRUD persistence (`analysis.service.js`), persistent Python worker manager (`recognitionWorker.service.js`), and recognition persistence (`recognition.service.js`).
  - `models/`: Mongoose schemas for motion metadata (`analysis.model.js`) and recognition metadata (`recognition.model.js`).
  - `utils/`: Temporary file cleanup (`fileCleanup.js`), local video path containment (`localVideoPath.js`), and concurrency limiting (`concurrencyLimiter.js`).
  - `tests/`: Automated backend tests using `node --test` and `supertest`.

> **Temporary Upload Cleanup Note:** Uploaded files are written to `TEMP_UPLOAD_DIR` (excluded from Git and never exposed via `express.static`), cleaned up on failed/aborted uploads, and deleted in controller `try/finally` blocks. Unexpected hard process termination (e.g., `SIGKILL` or power loss) may leave orphaned temporary files on disk, so absolute cleanup guarantees are not claimed.

### Motion Detection Engine (`POST /api/videos/analyze`)

1. Multer writes the uploaded MP4/WebM clip to a UUID filename inside `TEMP_UPLOAD_DIR`.
2. `videoProbe.service.js` validates container headers, streams, duration, and resolution via `ffprobe` (`-protocol_whitelist file`).
3. `frameExtractor.service.js` streams 8-bit grayscale frames (`-f rawvideo -pix_fmt gray pipe:1`, `-protocol_whitelist file,pipe`) at `ANALYSIS_SAMPLE_FPS` (`5` fps), scaled with aspect-preserving black padding to `ANALYSIS_WIDTH x ANALYSIS_HEIGHT` (`320x240`), capped at `MAX_ANALYSIS_FRAMES` (`75`), without writing extracted frames to disk.
4. `motionAnalysis.service.js` compares all `N - 1` consecutive frame pairs, counting pixels with `|curr[p] - prev[p]| > MOTION_THRESHOLD` (`25`), keeping floating-point precision internally and rounding at the JSON response boundary.
5. **Known Limitations:** Measures raw pixel intensity differences only (sensitive to camera shake, global lighting changes, and encoding noise); does not track hands or recognize sign language; limits concurrent analyses (`2` active operations) and extracted frames (`75` max).

## Database Architecture & Analysis Schema

### Connection Lifecycle & Readiness

- `server/config/database.js` manages Mongoose connections with a `5000ms` selection/connect timeout (`connectDatabase`, `disconnectDatabase`, `getDatabaseStatus`), credential redaction (`sanitizeDatabaseError`), and integration into `server/server.js` graceful `SIGINT`/`SIGTERM` shutdown.
- `GET /api/health` reports Express process liveness (`200`), whereas `GET /api/ready` checks `mongoose.connection.readyState === 1` and returns HTTP `200` when connected or HTTP `503` when the database is unavailable or unconfigured.
- **Secret Management:** Database credentials must reside only in local `server/.env` (excluded from Git via `.gitignore`) or secure deployment environment variables—never in source code, documentation, or logs.

### `Analysis` Metadata Schema (`server/models/analysis.model.js`)

Only motion statistics and technical clip metadata are persisted (no raw video files, frames, file paths, or personal data; `strict: true`):

- `duration`: positive finite number (seconds).
- `fileSize`: positive integer (bytes).
- `resolution`: `{ width, height }` positive integers.
- `framesAnalyzed`: integer `>= 2`.
- `motionScore`: finite number between `0` and `100`.
- `motionTimeline`: array of `{ timestamp, motionPercentage }` entries (`1` to `framesAnalyzed - 1` entries, strictly increasing `timestamp >= 0` and `<= duration`, `motionPercentage` in `0..100`).
- `createdAt`, `updatedAt`: automatically managed via Mongoose `timestamps: true`.

### Analysis Persistence & History API (`/api/analyses`)

- `POST /api/analyses`: Uploads `video` (`multipart/form-data`), executes the shared validation/extraction/motion pipeline, saves only backend-computed metadata to MongoDB via `analysis.service.js`, returns HTTP `201`, and deletes the temporary video in `finally` (even if DB persistence fails).
- `GET /api/analyses`: Returns newest-first paginated summaries (`page`, `limit` default `10`, max `50`) excluding `motionTimeline` for compact history responses.
- `GET /api/analyses/:id`: Validates the 24-hex-character ObjectId (`400` if invalid, `404` if absent) and returns the complete document including `motionTimeline`.
- `DELETE /api/analyses/:id`: Validates the ObjectId and deletes the single matching record (`404` if absent).
- **Database Availability Guards:** `analysis.service.js` fails fast with HTTP `503` when MongoDB is disconnected (avoiding Mongoose command buffering hangs) and applies `5000ms` query timeouts without exposing credentials or stack traces.

### Database Connection & Testing Status

- Automated offline tests (`npm.cmd test`) verify schema validation, `GET /api/ready` (`200` and `503`), credential sanitization, and unreachable-URI timeout handling without requiring a live MongoDB server.
- Local MongoDB Community Server (`9.0.9`) is installed and running on `127.0.0.1:27017` (`bindIp: 127.0.0.1`), `server/.env` is configured for local `mongodb://127.0.0.1:27017/signmotion` (ignored by Git), `GET /api/ready` returns HTTP `200` (`"database": "connected"`), and synthetic `Analysis` create/retrieve/delete verification succeeded against `signmotion_test.analyses`.

## Sign Language Recognition Engine Integration (Steps 11.5 – 11.6.1)

- **Persistent Python Worker (`recognition/src/worker.py`):** Loads `SignLanguageRecognizer` (`AI4Bharat/OpenHands-SL-GCN-INCLUDE-263`, `model_complexity=2`, `max_dimension=960`, `max_frames=300`, CPU) once at startup and serves NDJSON requests (`ping`, `recognize`, `shutdown`) cleanly over `stdin`/`stdout` while diverting library logs to `stderr`.
- **Node Worker Manager (`server/services/recognitionWorker.service.js`):** Spawns Python via `child_process.spawn` with `shell: false`, tracks `requestId` correlation, enforces `1` active job with a bounded waiting queue (`RECOGNITION_MAX_QUEUE_SIZE=5`), applies configurable inference timeout (`RECOGNITION_TIMEOUT_MS=180000` to accommodate up to `30s` uploads safely), passes configured `maxDurationSeconds` (`30`), handles async `stdin` errors (including `EPIPE` if Python exits during a write so Express does not crash and active requests settle exactly once), handles `AbortSignal` cancellation and automatic crash recovery, and shuts down cleanly during `SIGINT`/`SIGTERM`. Forced termination (`SIGTERM` → `SIGKILL`) is bounded by `exitWaitTimeoutMs` (`3000 ms` grace after escalation): when child exit is confirmed, Node settles and the controller unlinks immediately; if exit cannot be verified, the worker is marked poisoned against unsafe reuse/respawn, a controlled HTTP `503` is returned, and temporary file deletion is deferred until the child's `exitPromise` resolves (remaining limitation: abrupt Node `SIGKILL`, power loss, or a permanently unkillable OS child process can still leave an orphaned file in `server/tmp/uploads`).
- **API Endpoints:**
  - `GET /api/recognition/status` returns worker readiness, queue/concurrency bounds, configuration (`maxDurationSeconds: 30`, `timeoutMs: 180000`), loaded model identifier, and database status.
  - `POST /api/recognition/analyze` rejects unsupported `language` (`!= ISL`) and `mode` (`!= isolated`) with HTTP `400`, validates optional `trimStartSeconds` / `trimEndSeconds` (`0 <= start < end <= 30`, span `>= 0.2s`), validates full uploads through Multer (`<= 25 MB`, MP4/WebM) and FFprobe (`<= 30 s`, stream verification), verifies MongoDB availability, runs inference in the persistent worker (analyzing either the full clip up to `300` strided frames or only frames inside `[trimStart, trimEnd]` while recording `analyzedDurationSeconds`, `trimApplied`, and `trimRange`), persists metadata in the separate `recognitions` collection (`server/models/recognition.model.js`) without videos or raw landmarks, preserves existing `analyses` records, and deletes temporary uploads in `finally`.
  - `GET /api/recognition/records` supports newest-first MongoDB queries with complete-collection `search` (`predictedSign` / `confirmedText`) and `status` filtering applied before pagination, alongside `GET / PATCH / DELETE /api/recognition/records/:id`.

## Core User Workflow

1. **Upload & Optional Trim:** The user uploads an MP4 or WebM video (`<= 25 MB`, `<= 30 s`) in React, previews it locally, and optionally specifies a Clip Trim Range (`trimStartSeconds` to `trimEndSeconds`) to isolate the active sign.
2. **Validation & Temporary Disk Storage:** Express validates scope (`language=ISL`, `mode=isolated`), stores the file temporarily under a UUID filename inside unserved `TEMP_UPLOAD_DIR`, and verifies video content/duration via `ffprobe`.
3. **Ephemeral Inference & Persistence:** The persistent Python worker runs MediaPipe Holistic (`27`-node pose/hand landmarks) and OpenHands SL-GCN CPU inference (`<= 300` frames). Express stores metadata, model prediction scores, and Top-5 alternatives in MongoDB (`recognitions`) without videos or raw landmarks, then deletes the temp file in `finally`.
4. **Accessible Output & Communication:** The user reviews the highlighted **Recognized Text**, confirms or manually edits the word (keeping model output separate), and optionally copies, plays via browser speech synthesis, prints/exports `.txt`/`.json`/PDF reports, or manages history.

## Future Product Vision (Planned Roadmap — Not Implemented)

The long-term goal beyond this finalized video-upload prototype is a mobile accessibility app that points a phone camera toward a person communicating in sign language and renders readable translated captions below the live camera view:

- Mobile camera-based sign recognition without manual file upload.
- Real-time translated caption overlay beneath the live camera feed.
- Continuous sentence-level sign language translation.
- Multi-language sign recognition models and expanded vocabularies beyond 263 ISL glosses.
- Offline on-device mobile inference.

## Targeted Bug Fixes & Test Coverage (Step 17.1.1)

- **Stale Recognition Result Prevention (`client/src/context/RecognitionSessionContext.jsx`):** `selectFile()` now increments `activeRequestIdRef` and clears `recognitionRecord` (plus stale errors/notices) whenever a new video replaces a previous video or fails validation, preventing outdated results from appearing beside a newly chosen clip while leaving saved MongoDB history records and navigation persistence intact.
- **Worker `stdin` `EPIPE` Guard (`server/services/recognitionWorker.service.js`):** Added an explicit `spawned.stdin?.on('error', ...)` handler so unexpected child exits during write settle the active request once with HTTP `503` instead of crashing Express.
- **Bounded Forced Termination & Deferred Cleanup (`server/services/recognitionWorker.service.js`, `server/controllers/recognition.controller.js`):** `terminateChildAndWait()` now returns `{ exited }` under a bounded wait; unverified hangs poison the worker against unsafe reuse, return HTTP `503`, reject queued jobs, and defer `removeTempFile()` until the child exits (with the remaining orphan-file limitation noted above for unkillable OS processes or abrupt Node `SIGKILL`/power loss).
- **Frontend Utility Tests (`client/tests/utils.test.js`):** Added zero-dependency Node.js built-in test runner (`npm.cmd test` in `client/`) coverage for `qualityWarnings.js`, `formatters.js`, and `videoValidation.js`.
