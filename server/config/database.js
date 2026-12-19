import mongoose from 'mongoose';

const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;

const READY_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/**
 * Strip potential credentials from MongoDB error messages before logging.
 * @param {unknown} err
 * @returns {string}
 */
export function sanitizeDatabaseError(err) {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown database error');
  return rawMessage.replace(/mongodb(?:\+srv)?:\/\/[^@\s]+@/gi, 'mongodb://<redacted>@');
}

/**
 * Return current Mongoose connection state label and boolean readiness.
 * @returns {{ ready: boolean; state: string; readyState: number }}
 */
export function getDatabaseStatus() {
  const readyState = mongoose.connection.readyState;
  return {
    ready: readyState === 1,
    state: READY_STATE_LABELS[readyState] ?? 'unknown',
    readyState,
  };
}

/**
 * Return true when Mongoose has an active connection.
 * @returns {boolean}
 */
export function isDatabaseReady() {
  return mongoose.connection.readyState === 1;
}

/**
 * Connect to MongoDB asynchronously with explicit timeouts.
 * Never logs the connection URI or embedded credentials.
 * @param {string | null | undefined} uri
 * @param {{ serverSelectionTimeoutMS?: number; connectTimeoutMS?: number }} [options]
 */
export async function connectDatabase(uri, options = {}) {
  if (typeof uri !== 'string' || uri.trim() === '') {
    throw new Error('MONGODB_URI is required to connect to MongoDB.');
  }

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  const serverSelectionTimeoutMS = options.serverSelectionTimeoutMS ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const connectTimeoutMS = options.connectTimeoutMS ?? DEFAULT_CONNECT_TIMEOUT_MS;

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS,
      connectTimeoutMS,
    });
    console.log('MongoDB connected successfully.');
    return mongoose.connection;
  } catch (err) {
    const safeMessage = sanitizeDatabaseError(err);
    throw new Error(`MongoDB connection failed: ${safeMessage}`);
  }
}

/**
 * Gracefully close any active or pending Mongoose connection.
 */
export async function disconnectDatabase() {
  if (mongoose.connection.readyState === 0) {
    return;
  }

  try {
    await mongoose.disconnect();
    console.log('MongoDB disconnected.');
  } catch (err) {
    console.error(`MongoDB disconnection failed: ${sanitizeDatabaseError(err)}`);
    throw err;
  }
}
