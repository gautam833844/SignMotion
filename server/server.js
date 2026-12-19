import app from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const server = app.listen(env.port, env.host, () => {
  console.log(`SignMotion API listening on http://${env.host}:${env.port} (${env.nodeEnv})`);
});

if (env.mongoUri) {
  connectDatabase(env.mongoUri).catch((err) => {
    console.error(err.message);
  });
} else {
  console.warn('MONGODB_URI is not configured; API started without a database connection.');
}

if (env.recognitionEnabled && app.locals.recognitionWorker) {
  app.locals.recognitionWorker.start().catch((err) => {
    console.error('Persistent sign recognition worker warm-up failed:', err.message);
  });
}

let isShuttingDown = false;
let shutdownTimer = null;

/**
 * Handle HTTP server startup and runtime socket errors.
 * @param {NodeJS.ErrnoException} err
 */
server.on('error', (err) => {
  if (shutdownTimer) {
    clearTimeout(shutdownTimer);
    shutdownTimer = null;
  }

  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${env.port} is already in use.`);
  } else if (err.code === 'EACCES') {
    console.error(`Insufficient privileges to bind port ${env.port}.`);
  } else {
    console.error('HTTP server error:', err);
  }

  process.exit(1);
});

/**
 * Idempotently and gracefully close the HTTP server and MongoDB connection
 * with a forced timeout fallback.
 * @param {string} signal
 */
function shutdown(signal) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(`Received ${signal}, shutting down SignMotion API...`);

  shutdownTimer = setTimeout(() => {
    console.error(`Graceful shutdown timed out after ${SHUTDOWN_TIMEOUT_MS}ms; forcing exit.`);
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  shutdownTimer.unref();

  if (typeof server.closeIdleConnections === 'function') {
    server.closeIdleConnections();
  }

  server.close(async (err) => {
    let exitCode = 0;

    if (err) {
      console.error('Error closing HTTP server:', err);
      exitCode = 1;
    }

    try {
      await Promise.all([
        disconnectDatabase(),
        app.locals.recognitionWorker ? app.locals.recognitionWorker.shutdown() : Promise.resolve(),
      ]);
    } catch {
      exitCode = 1;
    } finally {
      if (shutdownTimer) {
        clearTimeout(shutdownTimer);
        shutdownTimer = null;
      }
      process.exit(exitCode);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export default server;
