import { Router } from 'express';
import { UuidSchema } from '@autojob/shared';
import type { createJobService } from '../services/job-service.js';
import { zodValidationError } from '../http/errors.js';

export function createJobsRouter(service: ReturnType<typeof createJobService>): Router {
  const router = Router();

  router.get('/jobs', async (req, res) => {
    const result = await service.listJobs(req.query);
    res.json(result);
  });

  router.get('/jobs/:id', async (req, res) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const result = await service.getJobById(String(req.params['id']));
    res.json(result);
  });

  return router;
}
