import { Router } from 'express';
import { createReadinessController, getHealth } from '../controllers/health.controller.js';

/**
 * Create router for API liveness (/api/health) and readiness (/api/ready) endpoints.
 * @param {{ getDatabaseStatus?: () => { ready: boolean; state: string; readyState: number } }} [options]
 */
export function createHealthRouter({ getDatabaseStatus } = {}) {
  const router = Router();

  router.get('/health', getHealth);
  router.get('/ready', createReadinessController(getDatabaseStatus));

  return router;
}

const healthRoutes = createHealthRouter();
export default healthRoutes;
