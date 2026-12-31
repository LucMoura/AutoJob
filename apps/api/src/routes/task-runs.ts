import { Router } from 'express';
import { UuidSchema } from '@autojob/shared';
import type { createTaskRunService } from '../services/task-run-service.js';
import { zodValidationError } from '../http/errors.js';

export function createTaskRunsRouter(
  service: ReturnType<typeof createTaskRunService>,
): Router {
  const router = Router();

  router.get('/task-runs', async (req, res) => {
    const result = await service.listTaskRuns(req.query);
    res.json(result);
  });

  router.get('/task-runs/:id', async (req, res) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const result = await service.getTaskRunById(String(req.params['id']));
    res.json(result);
  });

  return router;
}
