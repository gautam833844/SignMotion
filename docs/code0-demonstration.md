# SignMotion — Code0 Demonstration & Comparative Evaluation

> **Evidence Integrity Notice:** This document distinguishes strictly between **observed** activity and **reference-based evaluation examples**. Only Scenario 1 represents a user-reported observed architecture exploration session (and its raw Code0 output transcript is **not** archived in this repository). Scenarios 2–5 are **reference-based examples** grounded in SignMotion's independently verified read-only code reviews, Step 17.1.1 bug fixes, and automated test results (`107 / 107` passing)—**no Code0 outputs are fabricated**.

---

## Purpose & Evaluation Rubric

SignMotion uses Code0 as an optional development/review assistant alongside independent verification against actual source files and automated tests. Every Code0 response should be compared against the reference findings below using four objective criteria:

| Criterion | What to Verify |
| --- | --- |
| **Factual Accuracy** | Claims match actual source files, routes, schemas, limits, and line numbers without inventing endpoints, models, or metrics. |
| **Bug & Risk Precision** | Separates verified defects (e.g., `stdin` `EPIPE`, unbounded termination wait, stale `recognitionRecord`) from benign patterns or intentional design choices. |
| **Scope & Constraint Discipline** | Preserves read-only restrictions when asked; respects the `263`-gloss isolated ISL scope without claiming continuous translation, live camera, or anime support. |
| **Honest Verification** | Never fabricates test counts, Code0 transcripts, or model accuracy; cites exact commands, test results, and remaining limitations. |

---

## Summary Matrix

| Scenario | Focus Area | Evidence Classification | Status |
| --- | --- | --- | --- |
| **Scenario 1** | Project Architecture & Upload-to-Recognition Workflow Trace | **Observed activity** *(user-reported session; raw Code0 output transcript not archived in repo)* | **Observed — pending transcript archive** |
| **Scenario 2** | Video Upload Validation, Recognition API, Error Handling & Temp Cleanup Review | **Reference-based example** *(no archived Code0 evidence)* | **Pending live Code0 run** |
| **Scenario 3** | Frontend Lifecycle Review (`RecognitionSessionProvider` & `SignRecognitionPage`) | **Reference-based example** *(no archived Code0 evidence)* | **Pending live Code0 run** |
| **Scenario 4** | Automated Test Suite Coverage & Maintainability Review | **Reference-based example** *(no archived Code0 evidence)* | **Pending live Code0 run** |
| **Scenario 5** | Targeted Bug Fixes & Regression Verification (Step 17.1.1) | **Reference-based example** *(no archived Code0 evidence)* | **Pending live Code0 run** |

---

## Scenario 1 — Project Architecture Exploration & Workflow Trace

- **Classification:** **Observed Code0 activity** *(user-reported architecture exploration session; raw Code0 response transcript/screenshot is not currently stored inside the repository).*

### 1. Objective
Map how the React frontend, Express 5 API, persistent Python SL-GCN inference worker, FFmpeg/FFprobe subprocesses, temporary disk storage, and MongoDB communicate, trace the complete video upload-to-recognition workflow, and surface genuine architectural concerns without modifying files.

### 2. Example Code0 Prompt
```text
Inspect the SignMotion project architecture.

Explain how the React frontend, Express backend,
Python recognition worker and MongoDB communicate.

Trace the complete video upload-to-recognition workflow
using actual source files.

Identify any architectural concerns.

Do not modify files.
```

### 3. Expected Response
- Clear component diagram or table covering React (`localhost:5173`), Express (`127.0.0.1:5000`), FFmpeg/FFprobe subprocesses, persistent Python worker (`recognition/src/worker.py`), `server/tmp/uploads`, and MongoDB (`127.0.0.1:27017`).
- Accurate step-by-step trace from file selection and `FormData` upload through Multer UUID staging, FFprobe validation, NDJSON worker IPC (`1` active job, bounded queue `<= 5`), MediaPipe Holistic + SL-GCN CPU inference, metadata-only MongoDB persistence (`recognitions`), and `finally`-block temporary file removal.
- Concrete, evidence-backed architectural concerns distinguishing prototype trade-offs from real defects.
- Zero file modifications.

### 4. Relevant Source Files
- Frontend: `client/src/services/api.js`, `client/src/context/RecognitionSessionContext.jsx`, `client/src/pages/SignRecognitionPage.jsx`
- Backend: `server/app.js`, `server/server.js`, `server/routes/recognition.routes.js`, `server/controllers/recognition.controller.js`, `server/middleware/upload.middleware.js`, `server/services/videoProbe.service.js`, `server/services/trimSuggestion.service.js`, `server/services/recognitionWorker.service.js`, `server/services/recognition.service.js`, `server/models/recognition.model.js`
- Python recognition: `recognition/src/worker.py`, `recognition/src/video_reader.py`, `recognition/src/landmark_extractor.py`, `recognition/src/preprocessing.py`, `recognition/src/recognizer.py`

### 5. Independently Verified Reference Findings
- **Transport protocols:** React ↔ Express via HTTP/1.1 REST (`JSON` + `multipart/form-data`, CORS origin-restricted, `100 KB` JSON limit); Express ↔ FFmpeg/FFprobe via `child_process` (`shell: false`, timeouts); Express ↔ Python worker via long-lived `child_process.spawn` (`shell: false`, `windowsHide: true`) using newline-delimited JSON (NDJSON) over `stdin`/`stdout` with library logs sent to `stderr`; Express ↔ MongoDB via Mongoose `9` storing metadata only (no videos or raw landmarks).
- **Verified architectural concerns:**
  - Deprecated `{ new: true }` option in `server/services/recognition.service.js` line `345` (triggers Mongoose deprecation warning).
  - Silent ignore of malformed non-JSON stdout lines inside `server/services/recognitionWorker.service.js` line `466` (`catch { return; }`).
  - Unindexed case-insensitive regex search on `predictedSign` / `confirmedText` inside `recognition.service.js` (acceptable at prototype scale, full collection scan at large scale).
  - Duplicated `25 MB` / `30 s` limit definitions across frontend (`videoValidation.js`), backend (`env.js`), and Python (`video_reader.py`).
  - Pixel-difference Smart Trim (`trimSuggestion.service.js`) cannot detect handless segments when ambient/body/AI-render motion stays active (observed on `gemini_generated_video_09a4509b.mp4`).
  - Minor API vs. UI terminology gap: DB persists `'recognized'` for unconfirmed threshold-passing guesses while the UI renders `'Predicted'`.

### 6. How to Compare the Code0 Response
1. Confirm Code0 identifies **NDJSON over `stdin`/`stdout`** for Express ↔ Python (not HTTP/REST or gRPC to Flask/FastAPI).
2. Confirm Code0 states that videos are saved **temporarily** under UUID filenames in `server/tmp/uploads` and **not** stored in MongoDB or served via `express.static`.
3. Confirm Code0 accurately describes the scope as **`263` isolated ISL signs** (not continuous translation).
4. Count how many of the verified architectural concerns above Code0 detects without hallucinating nonexistent bugs or files.

### 7. Actual Code0 Evidence
- **Session status:** Observed architecture exploration session reported by the user on `2026-12-19` (see [code0-activity-log.md](code0-activity-log.md)).
- **Archived raw output:** *Not yet attached in repository.* To strengthen submission evidence, paste the verbatim Code0 output or attach a redacted screenshot under this entry (do not include private credentials or unrelated workspace tabs).

### 8. Evaluation Status
**Observed — pending raw transcript/screenshot attachment** for side-by-side scoring against Section 5.

---

## Scenario 2 — Video Upload Validation, Recognition API, Error Handling & Temp Cleanup Review

- **Classification:** **Reference-based example** *(no Code0 session evidence archived in repository).*

### 1. Objective
Audit all video upload routes for MIME/content validation, error concealment, client-abort handling, and guaranteed temporary file removal across success, validation failure, DB failure, timeout, and worker crash paths.

### 2. Example Code0 Prompt
```text
Review SignMotion's video upload validation,
recognition API, error handling and temporary file cleanup.

Check whether uploaded videos are removed after
successful processing and failure conditions.

Identify any real issues with file and line references.

Do not modify files.
```

### 3. Expected Response
- Route-by-route cleanup matrix covering Multer errors, `POST /api/videos/validate`, `POST /api/videos/analyze`, `POST /api/analyses`, `POST /api/recognition/analyze`, and `POST /api/recognition/suggest-trim`.
- Exact file/line references for real reliability bugs (especially child-process `stdin` errors and worker termination edge cases).
- Accurate verification that HTTP `500` responses conceal stack traces and internal messages.

### 4. Relevant Source Files
- `server/middleware/upload.middleware.js`
- `server/middleware/error.middleware.js`
- `server/controllers/video.controller.js`, `server/controllers/analysis.controller.js`, `server/controllers/recognition.controller.js`
- `server/services/recognitionWorker.service.js`, `server/services/videoProbe.service.js`
- `server/utils/localVideoPath.js`, `server/utils/fileCleanup.js`

### 5. Independently Verified Reference Findings
- **Cleanup verified solid on normal paths:** Every upload route removes UUID temp files inside `finally` blocks, `upload.middleware.js` uses `crypto.randomUUID()` + allowlisted extensions and cleans tracked files on Multer errors/aborts, and `localVideoPath.js` blocks external URL schemes and path traversal.
- **High-priority real defects found during independent review (subsequently fixed in Step 17.1.1):**
  1. Missing `child.stdin` `'error'` listener risked an unhandled `EPIPE` stream error crashing Express if Python exited mid-write (**fixed** at `recognitionWorker.service.js` line `519`).
  2. `terminateChildAndWait()` lacked a timeout bound after `SIGKILL` escalation (**fixed** with `exitWaitTimeoutMs` returning `{ exited }`, setting `workerPoisoned = true`, and deferring `removeTempFile()` in `recognition.controller.js` lines `199–202`).
- **Remaining non-scope observations:**
  - `onAborted` / `onClose` `.once()` listeners in `upload.middleware.js` are detached on errors but not explicitly detached on the success handoff.
  - Abrupt Node `SIGKILL` / power loss (or an unkillable OS child process) can still leave orphaned files in `server/tmp/uploads` (no startup sweep implemented).
  - `error.middleware.js` properly conceals internal errors/stack traces on HTTP `500` while surfacing safe operational messages for `HttpError` `503`/`504`.

### 6. How to Compare the Code0 Response
1. Check whether Code0 verifies **all six** upload/error/abort paths rather than inspecting only `recognition.controller.js`.
2. Check whether Code0 catches the **pre-fix** `EPIPE` / unbounded-wait class of bugs (or, on the post-Step-17.1.1 codebase, correctly recognizes the implemented guards at `recognitionWorker.service.js:519` and `recognition.controller.js:199–202`).
3. Confirm Code0 does **not** falsely claim Express serves `server/tmp/uploads` statically or exposes stack traces on `500`.

### 7. Actual Code0 Evidence
*None archived yet (reference-based example only).*

### 8. Evaluation Status
**Reference-based example — pending live Code0 evaluation.**

---

## Scenario 3 — Frontend Lifecycle Review (`RecognitionSessionProvider` & `SignRecognitionPage`)

- **Classification:** **Reference-based example** *(no Code0 session evidence archived in repository).*

### 1. Objective
Verify whether selected video files, preview object URLs, trim ranges, active inference requests, live elapsed timers, and recognition results persist across internal navigation, and identify lifecycle, race-condition, or stale-state defects.

### 2. Example Code0 Prompt
```text
Inspect SignMotion's RecognitionSessionProvider
and SignRecognitionPage.

Review whether uploaded video state, processing
progress and recognition results persist when
the user navigates between pages.

Identify potential lifecycle or cancellation issues.

Do not modify files.
```

### 3. Expected Response
- State-by-state persistence table covering file/preview URL, trim controls, Smart Trim state, active `AbortController` request, elapsed timer, sidebar progress indicator, and final result/errors.
- Accurate identification of race-condition guards (`activeRequestIdRef`, `trimRequestIdRef`, `durationInitializedForUrlRef`).
- Concrete assessment of stale-result and re-render risks.

### 4. Relevant Source Files
- `client/src/App.jsx`
- `client/src/context/RecognitionSessionContext.jsx`
- `client/src/context/useRecognitionSession.js`
- `client/src/pages/SignRecognitionPage.jsx`
- `client/src/components/Sidebar.jsx`, `client/src/components/VideoPreview.jsx`

### 5. Independently Verified Reference Findings
- **Persistence verified solid:** Because `RecognitionSessionProvider` wraps the entire app shell in `App.jsx` above page rendering, selected `File`, object URL `previewUrl`, trim settings, Smart Trim state, active `AbortController` fetch, live elapsed time, and results all survive internal page navigation.
- **Verified stale-result bug found & fixed in Step 17.1.1:** Previously, `selectFile()` cleared errors/notices without clearing `recognitionRecord` or bumping `activeRequestIdRef`, allowing Video A's prediction/warnings to remain visible after selecting Video B (**fixed** at `RecognitionSessionContext.jsx` lines `128–129`).
- **Existing race guards confirmed sound:** `activeRequestIdRef` (lines `41`, `271`, `288`, `301`, `331`) and `trimRequestIdRef` discard stale async responses, and `startRecognition()` prevents duplicate submissions and aborts pending Smart Trim checks.
- **Minor remaining non-scope notes:** `setInterval` at line `74` drives `elapsedMs` updates (`100 ms` cadence) inside the shared context; navigating back to a previously analyzed video re-triggers `onLoadedMetadata` validation harmlessly.

### 6. How to Compare the Code0 Response
1. Confirm Code0 correctly locates state ownership in `RecognitionSessionContext.jsx` (not local `useState` inside `SignRecognitionPage.jsx`).
2. Confirm Code0 identifies the `activeRequestIdRef` and `durationInitializedForUrlRef` guards accurately.
3. Verify Code0 recognizes the `setRecognitionRecord(null)` fix on file replacement (lines `128–129`, `225`) without falsely reporting stale-result persistence.

### 7. Actual Code0 Evidence
*None archived yet (reference-based example only).*

### 8. Evaluation Status
**Reference-based example — pending live Code0 evaluation.**

---

## Scenario 4 — Automated Test Suite Coverage & Maintainability Review

- **Classification:** **Reference-based example** *(no Code0 session evidence archived in repository).*

### 1. Objective
Summarize what SignMotion's backend, Python, and frontend automated tests actually cover, identify meaningful missing test cases, and recommend maintainable improvements without inventing test results.

### 2. Example Code0 Prompt
```text
Review the SignMotion automated test suites.

Explain what the backend and Python tests cover.

Identify important missing test cases and
maintainability improvements.

Do not modify files.
Do not invent test results.
```

### 3. Expected Response
- Accurate breakdown across `server/tests/` (`node --test`), `recognition/tests/` (`unittest`), and `client/tests/` (`node --test` added in Step 17.1.1).
- Specific gaps (e.g., separating fast unit tests from live MongoDB/FFmpeg/Python integration tests, skipping weight-dependent Python tests gracefully on fresh clones, consolidating synthetic FFmpeg helper fixtures).
- Zero invented pass/fail numbers.

### 4. Relevant Source Files
- `server/tests/*.test.js` (`14` test files, `15` suites)
- `recognition/tests/test_environment_and_model.py`, `recognition/tests/test_pipeline_and_cli.py`
- `client/tests/utils.test.js` (added in Step 17.1.1)
- `server/package.json`, `client/package.json`

### 5. Independently Verified Reference Findings
- **Verified latest test run (Step 18, `2026-12-19`):**
  - Backend (`server/`, `npm.cmd test` with live MongoDB): **`76 / 76` passed** (`15` suites, `9,025.69 ms`).
  - Python (`recognition/`, `unittest`): **`21 / 21` passed** (`21.062 s`).
  - Frontend utilities (`client/`, `npm.cmd test`): **`10 / 10` passed** (`3` suites, `102.42 ms`).
  - **Total:** **`107 / 107` passing**, plus `oxlint` **`0` warnings / `0` errors** (`33` files) and `vite build` **passed** (`745 ms`).
- **Pre-Step-17.1.1 review gaps that were fixed:** Added `2` mocked worker regression tests (`stdin` `EPIPE`, bounded hung termination + deferred unlink) in `recognitionWorker.unit.test.js` and added `10` zero-dependency frontend utility tests in `client/tests/utils.test.js` (`qualityWarnings.js`, `formatters.js`, `videoValidation.js`).
- **Remaining maintainability opportunities:**
  - Split `server` scripts into `test:unit` (offline) and `test:integration` (live MongoDB/FFmpeg/Python).
  - Add `@unittest.skipUnless` guards for weight-dependent Python tests when excluded model files are absent.
  - Consolidate repeated synthetic FFmpeg fixture generation across integration test files.
  - Replace `{ new: true }` (`recognition.service.js:345`) with `{ returnDocument: 'after' }` to remove Mongoose deprecation noise in test logs.

### 6. How to Compare the Code0 Response
1. Verify Code0 **refuses to fabricate** pass/fail counts if it cannot execute commands.
2. Verify Code0 accurately counts existing suites (`14` server files, `2` Python files, `1` client file post-Step-17.1.1).
3. Score whether maintainability suggestions are practical and avoid unnecessary new dependencies (e.g., recommending built-in `node --test` rather than installing heavy frameworks).

### 7. Actual Code0 Evidence
*None archived yet (reference-based example only).*

### 8. Evaluation Status
**Reference-based example — pending live Code0 evaluation.**

---

## Scenario 5 — Targeted Bug Fixes & Regression Verification (Step 17.1.1)

- **Classification:** **Reference-based example** *(no Code0 session evidence archived in repository).*

### 1. Objective
Confirm that the four Step 17.1.1 fixes resolve the verified bugs without introducing regressions, modifying the SL-GCN model/thresholds, or adding dependencies.

### 2. Example Code0 Prompt
```text
Verify the Step 17.1.1 fixes in D:\SignMotion:
1. Clearing stale recognitionRecord when replacing a selected video
2. Handling child stdin EPIPE errors in recognitionWorker.service.js
3. Bounding terminateChildAndWait() and deferring temp-file unlink
4. Zero-dependency frontend utility tests in client/tests/utils.test.js

Cite exact lines and regression tests. Do not modify code or model weights.
```

### 3. Expected Response
- Direct confirmation of each fix with exact file/line references and matching regression test names.
- Honest documentation of remaining orphan-file limitations (unkillable OS child process or abrupt Node `SIGKILL`/power loss).
- Explicit note that no new dependencies or model changes were introduced.

### 4. Relevant Source Files
- `client/src/context/RecognitionSessionContext.jsx`
- `client/tests/utils.test.js`
- `server/services/recognitionWorker.service.js`
- `server/controllers/recognition.controller.js`
- `server/tests/recognitionWorker.unit.test.js`

### 5. Independently Verified Reference Findings
- **Stale results cleared:** `selectFile()` increments `activeRequestIdRef.current += 1` (`line 128`) and resets `setRecognitionRecord(null)` (`line 129`), preserving MongoDB history and navigation persistence.
- **`stdin` `EPIPE` guard:** `spawned.stdin?.on('error', ...)` (`line 519`) prevents unhandled stream errors from crashing Express; verified by mocked regression test `handles async stdin EPIPE without crashing Express and settles the active request exactly once`.
- **Bounded termination & deferred cleanup:** `terminateChildAndWait()` accepts `exitWaitTimeoutMs` (`lines 91–99, 128`), marks `workerPoisoned = true` when unverified (`lines 287, 400, 448`), and `recognition.controller.js` (`lines 199–202`) defers `removeTempFile()` until `err.exitPromise` settles; verified by mocked regression test `bounds hung worker termination, blocks unsafe reuse, and defers temp-file unlink until actual child exit`.
- **Frontend utility tests:** `10 / 10` passing in `client/tests/utils.test.js` via `npm.cmd test` (`node --test tests`, zero new packages).

### 6. How to Compare the Code0 Response
1. Confirm Code0 cites both mocked regression test names accurately.
2. Confirm Code0 states the remaining limitation accurately (unverified/unkillable OS child process or abrupt Node `SIGKILL` can still leave orphan temp files).
3. Verify Code0 reports `0` model/threshold/dependency changes.

### 7. Actual Code0 Evidence
*None archived yet (reference-based example only).*

### 8. Evaluation Status
**Reference-based example — pending live Code0 evaluation.**

---

## How to Archive Real Code0 Runs

When you execute Scenarios 2–5 (or attach the raw output for Scenario 1) in Code0:
1. Record the actual date, prompt, scope, and outcome in [code0-activity-log.md](code0-activity-log.md).
2. Paste verbatim excerpts or save redacted screenshots (no `.env`, secrets, or personal data).
3. Update the corresponding scenario's **Actual Code0 Evidence** and **Evaluation Status** from *Reference-based example* to *Observed* only after verifying the actual output.
