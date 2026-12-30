import { Router } from 'express';
import { AppError, ErrorCode } from '@autojob/shared';
import type { createSettingsService } from '../services/settings-service.js';

export function createSettingsRouter(service: ReturnType<typeof createSettingsService>): Router {
  const router = Router();

  router.get('/settings', async (req, res) => {
    if (Object.keys(req.query).length > 0) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Parâmetros inválidos',
        statusCode: 400,
        retryable: false,
        details: {
          issues: Object.keys(req.query).map((k) => ({
            path: k,
            code: 'unrecognized_keys',
            message: 'Unknown query parameter',
          })),
        },
      });
    }
    const data = await service.get();
    res.json({ data });
  });

  router.put('/settings', async (req, res) => {
    const data = await service.put(req.body);
    res.json({ data });
  });

  return router;
}
