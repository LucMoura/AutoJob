import { Router } from 'express';
import { UuidSchema } from '@autojob/shared';
import type { createApplicationService } from '../services/application-service.js';
import { zodValidationError } from '../http/errors.js';

export function createApplicationsRouter(
  service: ReturnType<typeof createApplicationService>,
): Router {
  const router = Router();

  router.post('/applications', async (req, res) => {
    const result = await service.createApplication(req.body);
    res.status(201).setHeader('Location', `/api/v1/applications/${result.data.id}`).json(result);
  });

  router.get('/applications', async (req, res) => {
    const result = await service.listApplications(req.query);
    res.json(result);
  });

  router.get('/applications/:id', async (req, res) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const result = await service.getApplicationById(String(req.params['id']));
    res.json(result);
  });

  router.post('/applications/:id/confirm', async (req, res) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const result = await service.confirmApplication(String(req.params['id']), req.body);
    res.json(result);
  });

  router.post('/applications/:id/fail', async (req, res) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const result = await service.failApplication(String(req.params['id']), req.body ?? {});
    res.json(result);
  });

  router.post('/applications/:id/approve', async (req, res) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const result = await service.approveApplication(String(req.params['id']));
    res.json(result);
  });

  router.post('/applications/:id/run', async (req, res) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const result = await service.runApplication(String(req.params['id']));
    res.status(202).json(result);
  });

  return router;
}
