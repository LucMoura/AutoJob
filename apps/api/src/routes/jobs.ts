import { Router } from 'express';
import { UuidSchema } from '@autojob/shared';
import type { createJobService } from '../services/job-service.js';
import type { createJobAnalysisService } from '../services/job-analysis-service.js';
import { zodValidationError } from '../http/errors.js';

export function createJobsRouter(
  service: ReturnType<typeof createJobService>,
  analysisService?: ReturnType<typeof createJobAnalysisService>,
): Router {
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

  if (analysisService) {
    router.post('/jobs/:id/analyze', async (req, res) => {
      const idParsed = UuidSchema.safeParse(req.params['id']);
      if (!idParsed.success) throw zodValidationError(idParsed.error);
      const result = await analysisService.analyzeJob(String(req.params['id']));
      res.status(201).json(result);
    });

    router.get('/jobs/:id/analysis', async (req, res) => {
      const idParsed = UuidSchema.safeParse(req.params['id']);
      if (!idParsed.success) throw zodValidationError(idParsed.error);
      const result = await analysisService.getLatestAnalysis(String(req.params['id']));
      res.json(result);
    });
  }

  return router;
}
