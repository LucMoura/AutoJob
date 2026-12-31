import { Router } from 'express';
import type { createPlatformSessionService } from '../services/platform-session-service.js';

export function createPlatformSessionsRouter(
  service: ReturnType<typeof createPlatformSessionService>,
): Router {
  const router = Router();

  router.get('/platform-sessions', async (_req, res) => {
    const result = await service.list();
    res.json(result);
  });

  router.put('/platform-sessions/:adapterId', async (req, res) => {
    const result = await service.upsert(req.params['adapterId'], req.body);
    res.json({ data: result.data });
  });

  return router;
}
