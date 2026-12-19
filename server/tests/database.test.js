import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  connectDatabase,
  disconnectDatabase,
  getDatabaseStatus,
  isDatabaseReady,
  sanitizeDatabaseError,
} from '../config/database.js';

describe('Database Configuration & Failure Handling', () => {
  it('reports disconnected state when no MongoDB connection is active', () => {
    const status = getDatabaseStatus();
    assert.equal(status.ready, false);
    assert.equal(status.state, 'disconnected');
    assert.equal(status.readyState, 0);
    assert.equal(isDatabaseReady(), false);
  });

  it('rejects empty MONGODB_URI when connectDatabase is called directly', async () => {
    await assert.rejects(() => connectDatabase(''), /MONGODB_URI is required/);
    await assert.rejects(() => connectDatabase(null), /MONGODB_URI is required/);
  });

  it('sanitizes database credentials from connection error messages', () => {
    const raw = new Error('connect failed for mongodb+srv://admin:superSecret123@cluster0.example.mongodb.net/db');
    const sanitized = sanitizeDatabaseError(raw);

    assert.doesNotMatch(sanitized, /admin|superSecret123/);
    assert.match(sanitized, /mongodb:\/\/<redacted>@cluster0\.example\.mongodb\.net\/db/);
  });

  it('handles unreachable MongoDB connection failures cleanly within timeout without leaking credentials', async () => {
    // Use an unused localhost port with a short timeout to verify failure handling offline.
    const unreachableUri = 'mongodb://testuser:hiddenSecret999@127.0.0.1:27099/signmotion_test';

    await assert.rejects(
      () =>
        connectDatabase(unreachableUri, {
          serverSelectionTimeoutMS: 250,
          connectTimeoutMS: 250,
        }),
      (err) => {
        assert.match(err.message, /MongoDB connection failed/);
        assert.doesNotMatch(err.message, /testuser|hiddenSecret999/);
        return true;
      }
    );

    assert.equal(isDatabaseReady(), false);
    await disconnectDatabase();
  });
});
