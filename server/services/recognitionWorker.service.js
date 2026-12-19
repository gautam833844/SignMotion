import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { HttpError } from '../middleware/error.middleware.js';

const SUPPORTED_LANGUAGE = 'ISL';
const SUPPORTED_MODE = 'isolated';
const DEFAULT_MODEL_INFO = Object.freeze({
  identifier: 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263',
  numClasses: 263,
  weightsFile: 'include_slgcn_weights.pt',
});
const MAX_STDERR_TAIL_CHARS = 2048;
const FORCE_KILL_ESCALATION_MS = 1500;
const EXIT_WAIT_TIMEOUT_MS = 3000;

/**
 * Validate requested sign language and recognition mode.
 * SignMotion supports isolated Indian Sign Language (ISL) word recognition only.
 *
 * @param {{ language?: unknown; mode?: unknown }} [options]
 * @returns {{ language: 'ISL'; mode: 'isolated' }}
 */
export function validateRecognitionScope({ language, mode } = {}) {
  const normalizedLanguage =
    language === undefined || language === null || String(language).trim() === ''
      ? SUPPORTED_LANGUAGE
      : String(language).trim().toUpperCase();

  if (normalizedLanguage !== SUPPORTED_LANGUAGE) {
    throw new HttpError(
      400,
      `Unsupported sign language "${normalizedLanguage}". Only isolated Indian Sign Language (ISL) recognition is supported.`
    );
  }

  const normalizedMode =
    mode === undefined || mode === null || String(mode).trim() === ''
      ? SUPPORTED_MODE
      : String(mode).trim().toLowerCase();

  if (normalizedMode !== SUPPORTED_MODE) {
    throw new HttpError(
      400,
      `Unsupported recognition mode "${normalizedMode}". Only isolated sign recognition is supported.`
    );
  }

  return {
    language: SUPPORTED_LANGUAGE,
    mode: SUPPORTED_MODE,
  };
}

/**
 * Map a structured Python worker error payload into an operational HttpError
 * without exposing internal filesystem paths or stderr traces.
 *
 * @param {string | undefined} errorCode
 * @param {string | undefined} errorMessage
 * @returns {HttpError}
 */
function mapWorkerError(errorCode, errorMessage) {
  const safeMessage =
    typeof errorMessage === 'string' && errorMessage.trim()
      ? errorMessage.trim()
      : 'Sign language recognition failed';

  switch (errorCode) {
    case 'UNSUPPORTED_LANGUAGE':
    case 'UNSUPPORTED_MODE':
    case 'INVALID_REQUEST':
    case 'INVALID_JSON':
    case 'INVALID_VIDEO_PATH':
    case 'VIDEO_VALIDATION_ERROR':
      return new HttpError(400, safeMessage);
    case 'VIDEO_NOT_FOUND':
      return new HttpError(400, 'Uploaded video file is unavailable for recognition');
    case 'RECOGNITION_PROCESSING_ERROR':
      return new HttpError(422, safeMessage);
    default:
      return new HttpError(500, 'Sign language recognition failed');
  }
}

/**
 * Terminate a child worker process and wait a bounded duration for its exit so OS file handles
 * close cleanly without hanging requests indefinitely.
 *
 * @param {import('node:child_process').ChildProcess | null} child
 * @param {Promise<void> | null} exitPromise
 * @param {{ escalationMs?: number; exitWaitTimeoutMs?: number }} [options]
 * @returns {Promise<{ exited: boolean }>}
 */
async function terminateChildAndWait(
  child,
  exitPromise,
  {
    escalationMs = FORCE_KILL_ESCALATION_MS,
    exitWaitTimeoutMs = EXIT_WAIT_TIMEOUT_MS,
  } = {}
) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return { exited: true };
  }

  let escalationTimer = null;
  let exitWaitTimer = null;
  try {
    if (!child.killed) {
      child.kill('SIGTERM');
    }

    escalationTimer = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      } catch {
        // Ignore already-exited child errors.
      }
    }, escalationMs);
    escalationTimer.unref();

    if (!exitPromise) {
      return { exited: child.exitCode !== null || child.signalCode !== null };
    }

    const totalWaitMs = Math.max(escalationMs + exitWaitTimeoutMs, 100);
    const outcome = await Promise.race([
      exitPromise.then(() => 'exited'),
      new Promise((resolveTimeout) => {
        exitWaitTimer = setTimeout(() => resolveTimeout('timeout'), totalWaitMs);
        exitWaitTimer.unref();
      }),
    ]);

    return {
      exited: outcome === 'exited' || child.exitCode !== null || child.signalCode !== null,
    };
  } catch {
    return { exited: child.exitCode !== null || child.signalCode !== null };
  } finally {
    if (escalationTimer) {
      clearTimeout(escalationTimer);
    }
    if (exitWaitTimer) {
      clearTimeout(exitWaitTimer);
    }
  }
}

/**
 * Create a manager for a persistent local Python SL-GCN NDJSON worker process.
 *
 * Guarantees:
 * - child_process.spawn with shell disabled
 * - Unique requestId correlation over newline-delimited JSON
 * - Exactly 1 active recognition job and a bounded waiting queue
 * - Configurable inference timeout, AbortSignal cancellation, crash recovery, and graceful shutdown
 * - Waits for child process termination before settling killed/timed-out requests so temp files unlock cleanly
 *
 * @param {{
 *   enabled?: boolean;
 *   pythonPath: string;
 *   cwd: string;
 *   scriptArgs?: string[];
 *   timeoutMs?: number;
 *   startupTimeoutMs?: number;
 *   shutdownTimeoutMs?: number;
 *   maxQueueSize?: number;
 *   modelComplexity?: number;
 *   maxDimension?: number;
 *   confidenceThreshold?: number;
 *   spawnFn?: typeof spawn;
 * }} options
 */
export function createRecognitionWorker({
  enabled = true,
  pythonPath,
  cwd,
  scriptArgs,
  timeoutMs = 180_000,
  startupTimeoutMs = 30_000,
  shutdownTimeoutMs = 5_000,
  forceKillEscalationMs = FORCE_KILL_ESCALATION_MS,
  exitWaitTimeoutMs = EXIT_WAIT_TIMEOUT_MS,
  maxQueueSize = 5,
  modelComplexity = 2,
  maxDimension = 960,
  maxDurationSeconds = 30,
  confidenceThreshold = 0.4,
  spawnFn = spawn,
}) {
  const resolvedArgs =
    scriptArgs ?? [
      '-u',
      '-m',
      'recognition.src.worker',
      '--model-complexity',
      String(modelComplexity),
      '--max-dimension',
      String(maxDimension),
      '--max-duration',
      String(maxDurationSeconds),
      '--confidence-threshold',
      String(confidenceThreshold),
    ];

  let state = enabled ? 'stopped' : 'disabled';
  let child = null;
  let childExitedPromise = null;
  let resolveChildExited = null;
  let startupPromise = null;
  let activeJob = null;
  let draining = false;
  let hasStartedOnce = false;
  let restartCount = 0;
  let lastError = null;
  let stdoutBuffer = '';
  let stderrTail = '';
  let shuttingDown = false;
  let workerPoisoned = false;
  let loadedModelInfo = {
    ...DEFAULT_MODEL_INFO,
    loaded: false,
  };

  /** @type {Array<{ requestId: string; videoPath: string; language: 'ISL'; mode: 'isolated'; topK: number; signal?: AbortSignal; abortQueuedHandler?: () => void; resolve: (value: any) => void; reject: (err: any) => void }>} */
  const queue = [];

  function cleanupJobTimersAndSignals(job) {
    if (!job) {
      return;
    }
    if (job.timer) {
      clearTimeout(job.timer);
      job.timer = null;
    }
    if (job.signal && job.abortActiveHandler) {
      job.signal.removeEventListener('abort', job.abortActiveHandler);
      job.abortActiveHandler = null;
    }
    if (job.signal && job.abortQueuedHandler) {
      job.signal.removeEventListener('abort', job.abortQueuedHandler);
      job.abortQueuedHandler = null;
    }
  }

  function rejectQueuedJobs(errorFactory) {
    while (queue.length > 0) {
      const queued = queue.shift();
      cleanupJobTimersAndSignals(queued);
      queued.reject(errorFactory());
    }
  }

  async function terminateActiveAndReject(job, error) {
    if (activeJob !== job || job.settled) {
      return;
    }
    job.settled = true;
    cleanupJobTimersAndSignals(job);
    activeJob = null;

    const currentChild = child;
    const currentExitPromise = childExitedPromise;

    const { exited } = await terminateChildAndWait(currentChild, currentExitPromise, {
      escalationMs: forceKillEscalationMs,
      exitWaitTimeoutMs,
    });

    if (child === currentChild) {
      loadedModelInfo = {
        ...DEFAULT_MODEL_INFO,
        loaded: false,
      };
      if (exited) {
        child = null;
        childExitedPromise = null;
        if (!shuttingDown && enabled) {
          state = error?.statusCode === 499 ? 'stopped' : 'crashed';
          lastError = error?.statusCode === 499 ? null : lastError;
        }
      } else {
        // Prevent unsafe reuse or respawn over an unverified hung child process.
        workerPoisoned = true;
        state = 'crashed';
        lastError = 'Recognition worker failed to exit after forced termination';
        console.error('[SignMotion Recognition Worker Error] Forced termination could not verify child exit.');
      }
    }

    if (!exited) {
      const termErr = new HttpError(
        503,
        'Sign language recognition worker could not be safely terminated'
      );
      termErr.workerTerminationUnverified = true;
      termErr.exitPromise = currentExitPromise;
      rejectQueuedJobs(
        () => new HttpError(503, 'Sign language recognition worker could not be safely terminated')
      );
      job.reject(termErr);
      return;
    }

    job.reject(error);

    if (!shuttingDown && enabled && !workerPoisoned) {
      queueMicrotask(() => {
        if (queue.length > 0) {
          drainQueue();
        } else {
          start().catch(() => {});
        }
      });
    }
  }

  /**
   * Spawn the Python NDJSON worker if not already initialized and wait for its ready handshake.
   */
  function start() {
    if (!enabled) {
      state = 'disabled';
      return Promise.resolve(getStatus());
    }

    if (shuttingDown) {
      return Promise.reject(new HttpError(503, 'Sign language recognition worker is shutting down'));
    }

    if (workerPoisoned) {
      return Promise.reject(
        new HttpError(503, 'Sign language recognition worker could not be safely terminated')
      );
    }

    if (child && (state === 'ready' || state === 'busy')) {
      return Promise.resolve(getStatus());
    }

    if (startupPromise) {
      return startupPromise;
    }

    if (hasStartedOnce) {
      restartCount += 1;
    }
    hasStartedOnce = true;

    state = 'starting';
    stdoutBuffer = '';
    stderrTail = '';
    lastError = null;

    startupPromise = new Promise((resolveStart, rejectStart) => {
      let spawned;
      try {
        spawned = spawnFn(pythonPath, resolvedArgs, {
          cwd,
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        state = 'crashed';
        lastError = 'Failed to spawn recognition worker process';
        console.error('[SignMotion Recognition Worker Spawn Error]', err.message);
        startupPromise = null;
        rejectStart(new HttpError(503, 'Sign language recognition service is unavailable'));
        return;
      }

      child = spawned;
      let startupSettled = false;

      childExitedPromise = new Promise((resolveExit) => {
        resolveChildExited = resolveExit;
      });

      const startupTimer = setTimeout(async () => {
        if (startupSettled) {
          return;
        }
        startupSettled = true;
        lastError = 'Worker startup timed out';
        console.error(`[SignMotion Recognition Worker Error] Startup timed out after ${startupTimeoutMs}ms`);
        const { exited } = await terminateChildAndWait(spawned, childExitedPromise, {
          escalationMs: forceKillEscalationMs,
          exitWaitTimeoutMs,
        });
        if (child === spawned) {
          if (exited) {
            child = null;
            childExitedPromise = null;
            state = shuttingDown ? 'stopped' : 'crashed';
          } else {
            workerPoisoned = true;
            state = 'crashed';
            lastError = 'Recognition worker failed to exit after startup timeout';
          }
        }
        startupPromise = null;
        rejectStart(new HttpError(503, 'Sign language recognition worker timed out during startup'));
      }, startupTimeoutMs);
      startupTimer.unref();

      const settleStartupSuccess = (readyMsg) => {
        if (startupSettled) {
          return;
        }
        startupSettled = true;
        clearTimeout(startupTimer);
        loadedModelInfo = {
          identifier: readyMsg?.model?.identifier || DEFAULT_MODEL_INFO.identifier,
          numClasses: readyMsg?.model?.numClasses || DEFAULT_MODEL_INFO.numClasses,
          weightsFile: readyMsg?.model?.weightsFile || DEFAULT_MODEL_INFO.weightsFile,
          loaded: true,
        };
        state = activeJob ? 'busy' : 'ready';
        lastError = null;
        startupPromise = null;
        resolveStart(getStatus());
      };

      const settleStartupFailure = async (safeReason, errorDetail) => {
        if (startupSettled) {
          return;
        }
        startupSettled = true;
        clearTimeout(startupTimer);
        lastError = safeReason;
        if (errorDetail) {
          console.error('[SignMotion Recognition Worker Startup Failure]', errorDetail);
        }
        const { exited } = await terminateChildAndWait(spawned, childExitedPromise, {
          escalationMs: forceKillEscalationMs,
          exitWaitTimeoutMs,
        });
        if (child === spawned) {
          if (exited) {
            child = null;
            childExitedPromise = null;
            state = shuttingDown ? 'stopped' : 'crashed';
          } else {
            workerPoisoned = true;
            state = 'crashed';
            lastError = 'Recognition worker failed to exit after startup failure';
          }
        }
        startupPromise = null;
        rejectStart(new HttpError(503, safeReason));
      };

      const handleLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return;
        }

        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          settleStartupSuccess(msg);
          return;
        }

        if (msg.type === 'startup_error') {
          settleStartupFailure('Sign language recognition worker failed to initialize', msg.error);
          return;
        }

        if (activeJob && msg.requestId === activeJob.requestId && !activeJob.settled) {
          const completedJob = activeJob;
          completedJob.settled = true;
          cleanupJobTimersAndSignals(completedJob);
          activeJob = null;

          if (!shuttingDown && child === spawned) {
            state = 'ready';
          }

          if (msg.ok === true) {
            completedJob.resolve(msg.result);
          } else {
            completedJob.reject(mapWorkerError(msg.errorCode, msg.error));
          }

          if (!shuttingDown && queue.length > 0) {
            queueMicrotask(() => {
              drainQueue();
            });
          }
        }
      };

      spawned.stdout?.on('data', (chunk) => {
        stdoutBuffer += chunk.toString('utf8');
        let newlineIndex = stdoutBuffer.indexOf('\n');
        while (newlineIndex !== -1) {
          const line = stdoutBuffer.slice(0, newlineIndex);
          stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
          handleLine(line);
          newlineIndex = stdoutBuffer.indexOf('\n');
        }
      });

      spawned.stderr?.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-MAX_STDERR_TAIL_CHARS);
      });

      spawned.stdin?.on('error', (err) => {
        if (shuttingDown || child !== spawned) {
          return;
        }
        const code = err && typeof err === 'object' && err.code ? err.code : 'UNKNOWN';
        console.warn(`[SignMotion Recognition Worker stdin error] (${code})`);
        if (activeJob && !activeJob.settled) {
          lastError = 'Recognition worker communication failed';
          void terminateActiveAndReject(
            activeJob,
            new HttpError(503, 'Sign language recognition worker communication failed')
          );
        }
      });

      spawned.on('error', (err) => {
        if (resolveChildExited) {
          resolveChildExited();
          resolveChildExited = null;
        }
        if (!startupSettled) {
          settleStartupFailure('Sign language recognition worker could not start', err.message);
        }
      });

      spawned.on('close', (code, signalName) => {
        if (resolveChildExited) {
          resolveChildExited();
          resolveChildExited = null;
        }

        if (child === spawned) {
          workerPoisoned = false;
          child = null;
          childExitedPromise = null;
          loadedModelInfo = {
            ...DEFAULT_MODEL_INFO,
            loaded: false,
          };
        }

        if (!startupSettled) {
          settleStartupFailure(
            'Sign language recognition worker failed to initialize',
            `Exited before ready (code=${code}, signal=${signalName}). ${stderrTail}`
          );
          return;
        }

        const expectedShutdown = shuttingDown;
        state = expectedShutdown ? 'stopped' : 'crashed';

        if (!expectedShutdown) {
          lastError = 'Recognition worker exited unexpectedly';
          console.error(
            `[SignMotion Recognition Worker Crash] Exited unexpectedly (code=${code}, signal=${signalName}).`,
            stderrTail ? `Stderr tail: ${stderrTail}` : ''
          );
        }

        if (activeJob && !activeJob.settled) {
          const interruptedJob = activeJob;
          interruptedJob.settled = true;
          cleanupJobTimersAndSignals(interruptedJob);
          activeJob = null;
          interruptedJob.reject(
            new HttpError(
              503,
              expectedShutdown
                ? 'Sign language recognition worker stopped during shutdown'
                : 'Sign language recognition worker crashed while processing'
            )
          );
        }

        if (!expectedShutdown && queue.length > 0) {
          queueMicrotask(() => {
            drainQueue();
          });
        }
      });
    });

    return startupPromise;
  }

  async function drainQueue() {
    if (draining || shuttingDown || activeJob || queue.length === 0) {
      return;
    }
    draining = true;

    try {
      while (!shuttingDown && !activeJob && queue.length > 0) {
        if (!child || (state !== 'ready' && state !== 'busy')) {
          try {
            await start();
          } catch (startErr) {
            rejectQueuedJobs(() => startErr);
            return;
          }
        }

        if (!child || state !== 'ready') {
          return;
        }

        const job = queue.shift();
        if (job.signal && job.abortQueuedHandler) {
          job.signal.removeEventListener('abort', job.abortQueuedHandler);
          job.abortQueuedHandler = null;
        }

        if (job.signal?.aborted) {
          job.reject(new HttpError(499, 'Sign language recognition request was cancelled'));
          continue;
        }

        activeJob = job;
        job.settled = false;
        state = 'busy';

        job.timer = setTimeout(() => {
          terminateActiveAndReject(job, new HttpError(504, 'Sign language recognition timed out'));
        }, timeoutMs);
        job.timer.unref();

        if (job.signal) {
          job.abortActiveHandler = () => {
            terminateActiveAndReject(
              job,
              new HttpError(499, 'Sign language recognition request was cancelled')
            );
          };
          job.signal.addEventListener('abort', job.abortActiveHandler, { once: true });
        }

        const payloadLine =
          JSON.stringify({
            requestId: job.requestId,
            command: 'recognize',
            videoPath: job.videoPath,
            language: job.language,
            mode: job.mode,
            topK: job.topK,
            ...(job.trimStartSeconds !== undefined ? { trimStartSeconds: job.trimStartSeconds } : {}),
            ...(job.trimEndSeconds !== undefined ? { trimEndSeconds: job.trimEndSeconds } : {}),
          }) + '\n';

        try {
          const canWrite = child.stdin && !child.stdin.destroyed && child.stdin.writable;
          if (!canWrite) {
            throw new Error('Worker stdin is not writable');
          }
          child.stdin.write(payloadLine);
        } catch {
          await terminateActiveAndReject(
            job,
            new HttpError(503, 'Sign language recognition worker communication failed')
          );
        }
      }
    } finally {
      draining = false;
    }
  }

  /**
   * Submit a validated local video file for isolated ISL sign recognition.
   *
   * @param {{
   *   videoPath: string;
   *   language?: unknown;
   *   mode?: unknown;
   *   topK?: number;
   *   trimStartSeconds?: number;
   *   trimEndSeconds?: number;
   *   signal?: AbortSignal;
   * }} input
   */
  function recognize({
    videoPath,
    language,
    mode,
    topK = 5,
    trimStartSeconds,
    trimEndSeconds,
    signal,
  } = {}) {
    if (!enabled) {
      return Promise.reject(new HttpError(503, 'Sign language recognition service is disabled'));
    }

    if (shuttingDown) {
      return Promise.reject(new HttpError(503, 'Sign language recognition service is shutting down'));
    }

    if (workerPoisoned) {
      return Promise.reject(
        new HttpError(503, 'Sign language recognition worker could not be safely terminated')
      );
    }

    const validatedScope = validateRecognitionScope({ language, mode });

    if (signal?.aborted) {
      return Promise.reject(new HttpError(499, 'Sign language recognition request was cancelled'));
    }

    if ((activeJob !== null || queue.length > 0 || state === 'starting') && queue.length >= maxQueueSize) {
      return Promise.reject(
        new HttpError(503, 'Sign language recognition queue is full; please try again shortly')
      );
    }

    const requestId = crypto.randomUUID();

    return new Promise((resolve, reject) => {
      const job = {
        requestId,
        videoPath,
        language: validatedScope.language,
        mode: validatedScope.mode,
        topK,
        trimStartSeconds,
        trimEndSeconds,
        signal,
        settled: false,
        timer: null,
        abortQueuedHandler: null,
        abortActiveHandler: null,
        resolve,
        reject,
      };

      if (signal) {
        job.abortQueuedHandler = () => {
          const idx = queue.indexOf(job);
          if (idx !== -1) {
            queue.splice(idx, 1);
            cleanupJobTimersAndSignals(job);
            reject(new HttpError(499, 'Sign language recognition request was cancelled'));
          }
        };
        signal.addEventListener('abort', job.abortQueuedHandler, { once: true });
      }

      queue.push(job);
      drainQueue();
    });
  }

  /**
   * Return sanitized worker readiness and configuration metadata.
   */
  function getStatus() {
    return {
      enabled,
      ready: enabled && !workerPoisoned && (state === 'ready' || state === 'busy'),
      state,
      activeJobs: activeJob ? 1 : 0,
      maxConcurrentJobs: 1,
      queuedJobs: queue.length,
      maxQueueSize,
      timeoutMs,
      languageScope: SUPPORTED_LANGUAGE,
      supportedModes: [SUPPORTED_MODE],
      config: {
        modelComplexity,
        maxDimension,
        maxDurationSeconds,
        confidenceThreshold,
      },
      model: { ...loadedModelInfo },
      restartCount,
      lastError,
    };
  }

  /**
   * Gracefully shut down the persistent Python worker, killing if shutdown times out.
   */
  async function shutdown() {
    shuttingDown = true;

    rejectQueuedJobs(() => new HttpError(503, 'Sign language recognition service is shutting down'));

    const currentChild = child;
    const currentExitPromise = childExitedPromise;

    if (!currentChild) {
      state = enabled ? 'stopped' : 'disabled';
      return;
    }

    if (activeJob && !activeJob.settled) {
      const currentJob = activeJob;
      currentJob.settled = true;
      cleanupJobTimersAndSignals(currentJob);
      activeJob = null;
      const { exited } = await terminateChildAndWait(currentChild, currentExitPromise, {
        escalationMs: forceKillEscalationMs,
        exitWaitTimeoutMs,
      });
      if (!exited) {
        workerPoisoned = true;
        state = 'crashed';
        lastError = 'Recognition worker failed to exit during shutdown';
        const termErr = new HttpError(
          503,
          'Sign language recognition worker could not be safely terminated'
        );
        termErr.workerTerminationUnverified = true;
        termErr.exitPromise = currentExitPromise;
        currentJob.reject(termErr);
        return;
      }
      currentJob.reject(new HttpError(503, 'Sign language recognition worker stopped during shutdown'));
      state = 'stopped';
      return;
    }

    if (!loadedModelInfo.loaded) {
      const { exited } = await terminateChildAndWait(currentChild, currentExitPromise, {
        escalationMs: forceKillEscalationMs,
        exitWaitTimeoutMs,
      });
      if (!exited) {
        workerPoisoned = true;
        state = 'crashed';
        lastError = 'Recognition worker failed to exit during shutdown';
        return;
      }
      state = enabled ? 'stopped' : 'disabled';
      return;
    }

    let timeoutHandle = null;
    try {
      if (currentChild.stdin && !currentChild.stdin.destroyed && currentChild.stdin.writable) {
        const shutdownReq = JSON.stringify({
          requestId: crypto.randomUUID(),
          command: 'shutdown',
        });
        currentChild.stdin.write(`${shutdownReq}\n`);
        currentChild.stdin.end();
      }

      await Promise.race([
        currentExitPromise,
        new Promise((resolveTimeout) => {
          timeoutHandle = setTimeout(resolveTimeout, shutdownTimeoutMs);
          timeoutHandle.unref();
        }),
      ]);

      if (currentChild.exitCode === null && currentChild.signalCode === null) {
        const { exited } = await terminateChildAndWait(currentChild, currentExitPromise, {
          escalationMs: forceKillEscalationMs,
          exitWaitTimeoutMs,
        });
        if (!exited) {
          workerPoisoned = true;
          state = 'crashed';
          lastError = 'Recognition worker failed to exit during shutdown';
        }
      }
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
      if (!workerPoisoned) {
        if (child === currentChild) {
          child = null;
          childExitedPromise = null;
        }
        loadedModelInfo = {
          ...DEFAULT_MODEL_INFO,
          loaded: false,
        };
        state = enabled ? 'stopped' : 'disabled';
      }
    }
  }

  return {
    start,
    recognize,
    getStatus,
    shutdown,
  };
}
