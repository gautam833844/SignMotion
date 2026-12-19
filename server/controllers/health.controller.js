import { getDatabaseStatus } from '../config/database.js';

/**
 * Health-check handler reporting Express API liveness status.
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 */
export function getHealth(_req, res) {
  res.status(200).json({
    status: 'success',
    message: 'SignMotion API is running',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
}

/**
 * Create a readiness-check handler reporting database availability.
 * @param {typeof getDatabaseStatus} [readDatabaseStatus=getDatabaseStatus]
 */
export function createReadinessController(readDatabaseStatus = getDatabaseStatus) {
  /**
   * @param {import('express').Request} _req
   * @param {import('express').Response} res
   */
  return function getReadiness(_req, res) {
    const dbStatus = readDatabaseStatus();
    const timestamp = new Date().toISOString();

    if (!dbStatus.ready) {
      return res.status(503).json({
        status: 'error',
        message: 'Database is unavailable',
        database: dbStatus.state,
        timestamp,
      });
    }

    return res.status(200).json({
      status: 'success',
      message: 'SignMotion API is ready',
      database: dbStatus.state,
      timestamp,
    });
  };
}

export const getReadiness = createReadinessController();
