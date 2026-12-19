import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import request from 'supertest';
import app, { createApp } from '../app.js';
import { loadEnv } from '../config/env.js';
import { createErrorHandler } from '../middleware/error.middleware.js';

describe('Health Check & Core Middleware API', () => {
  it('GET /api/health returns HTTP 200, JSON content-type, and omits X-Powered-By header', async () => {
    const res = await request(app).get('/api/health');

    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /application\/json/i);
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  it('GET /api/health returns all required health-response fields accurately', async () => {
    const res = await request(app).get('/api/health');

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'success');
    assert.equal(res.body.message, 'SignMotion API is running');
    assert.equal(typeof res.body.timestamp, 'string');
    assert.ok(!Number.isNaN(Date.parse(res.body.timestamp)), 'timestamp should be a valid ISO date');
    assert.equal(typeof res.body.uptime, 'number');
    assert.ok(res.body.uptime >= 0, 'uptime should be non-negative');
    assert.equal('database' in res.body, false);
    assert.equal('ffmpeg' in res.body, false);
  });

  it('GET /api/ready returns HTTP 503 when the database is unavailable', async () => {
    const res = await request(app).get('/api/ready');

    assert.equal(res.status, 503);
    assert.match(res.headers['content-type'], /application\/json/i);
    assert.equal(res.body.status, 'error');
    assert.equal(res.body.message, 'Database is unavailable');
    assert.equal(res.body.database, 'disconnected');
    assert.ok(!Number.isNaN(Date.parse(res.body.timestamp)));
  });

  it('GET /api/ready returns HTTP 200 when the database is connected', async () => {
    const readyApp = createApp({
      getDatabaseStatus: () => ({ ready: true, state: 'connected', readyState: 1 }),
    });

    const res = await request(readyApp).get('/api/ready');

    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /application\/json/i);
    assert.equal(res.body.status, 'success');
    assert.equal(res.body.message, 'SignMotion API is ready');
    assert.equal(res.body.database, 'connected');
    assert.ok(!Number.isNaN(Date.parse(res.body.timestamp)));
  });

  it('normalizes trailing-slash CORS origin and allows configured origin', async () => {
    const config = loadEnv({ CLIENT_ORIGIN: 'http://localhost:5173/' });
    const configuredApp = createApp(config);

    const res = await request(configuredApp)
      .get('/api/health')
      .set('Origin', 'http://localhost:5173');

    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:5173');
  });

  it('supports multiple configured CORS origins and rejects disallowed origins', async () => {
    const config = loadEnv({
      CLIENT_ORIGIN: 'http://localhost:5173/, https://app.signmotion.example/',
    });
    const configuredApp = createApp(config);

    const firstAllowed = await request(configuredApp)
      .get('/api/health')
      .set('Origin', 'http://localhost:5173');
    assert.equal(firstAllowed.status, 200);
    assert.equal(firstAllowed.headers['access-control-allow-origin'], 'http://localhost:5173');

    const secondAllowed = await request(configuredApp)
      .get('/api/health')
      .set('Origin', 'https://app.signmotion.example');
    assert.equal(secondAllowed.status, 200);
    assert.equal(secondAllowed.headers['access-control-allow-origin'], 'https://app.signmotion.example');

    const disallowed = await request(configuredApp)
      .get('/api/health')
      .set('Origin', 'https://untrusted.example.com');
    assert.equal(disallowed.status, 200);
    assert.equal(disallowed.headers['access-control-allow-origin'], undefined);
  });

  it('returns generic HTTP 404 JSON error for an unknown endpoint without reflecting URL', async () => {
    const res = await request(app).get('/api/nonexistent-endpoint?secret=abc');

    assert.equal(res.status, 404);
    assert.match(res.headers['content-type'], /application\/json/i);
    assert.equal(res.headers['x-powered-by'], undefined);
    assert.deepEqual(res.body, {
      status: 'error',
      message: 'Route not found',
    });
    assert.equal('stack' in res.body, false);
  });

  it('returns HTTP 400 JSON error for malformed JSON without exposing internal details', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"broken": ');

    assert.equal(res.status, 400);
    assert.match(res.headers['content-type'], /application\/json/i);
    assert.deepEqual(res.body, {
      status: 'error',
      message: 'Invalid JSON payload',
    });

    const serialized = JSON.stringify(res.body);
    assert.doesNotMatch(serialized, /SyntaxError|JSON\.parse|body-parser|node_modules|D:\\/i);
  });

  it('returns HTTP 413 JSON error for oversized JSON payloads', async () => {
    const oversizedPayload = JSON.stringify({ payload: 'x'.repeat(110 * 1024) });

    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send(oversizedPayload);

    assert.equal(res.status, 413);
    assert.match(res.headers['content-type'], /application\/json/i);
    assert.deepEqual(res.body, {
      status: 'error',
      message: 'Request payload too large',
    });
  });

  it('conceals internal details and stack traces for unexpected HTTP 500 and non-Error throws', async () => {
    const testApp = express();
    testApp.disable('x-powered-by');
    testApp.get('/boom-error', () => {
      throw new Error('SECRET_CONNECTION_STRING=mongodb://user:pass@host/db');
    });
    testApp.get('/boom-string', (_req, _res, next) => {
      next('raw_internal_secret_string');
    });
    testApp.get('/boom-null', (_req, _res, next) => {
      // Simulate non-object error passed directly to the error handler.
      createErrorHandler()(null, _req, _res, next);
    });
    testApp.use(createErrorHandler());

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      for (const route of ['/boom-error', '/boom-string', '/boom-null']) {
        const res = await request(testApp).get(route);

        assert.equal(res.status, 500);
        assert.match(res.headers['content-type'], /application\/json/i);
        assert.deepEqual(res.body, {
          status: 'error',
          message: 'Internal server error',
        });

        const serialized = JSON.stringify(res.body);
        assert.doesNotMatch(
          serialized,
          /SECRET_CONNECTION_STRING|raw_internal_secret_string|stack|TypeError|ReferenceError|node_modules|D:\\/i
        );
      }
    } finally {
      console.error = originalConsoleError;
    }
  });
});
