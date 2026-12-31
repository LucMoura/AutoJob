import { Router } from 'express';
import { z } from 'zod';
import type { createJobService } from '../services/job-service.js';
import { zodValidationError } from '../http/errors.js';

const AdapterIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'adapterId inválido');

export function createJobSourcesRouter(service: ReturnType<typeof createJobService>): Router {
  const router = Router();

  router.post('/job-sources/:adapterId/discover', async (req, res) => {
    const adapterIdParsed = AdapterIdSchema.safeParse(req.params['adapterId']);
    if (!adapterIdParsed.success) throw zodValidationError(adapterIdParsed.error);
    const result = await service.discoverFromSource(adapterIdParsed.data, req.body);
    res.status(200).json(result);
  });

  return router;
}
