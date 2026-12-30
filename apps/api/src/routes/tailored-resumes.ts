import { Router } from 'express';
import fs from 'node:fs';
import {
  CreateTailoredResumeRequestSchema,
  TailoredResumeListQuerySchema,
  UuidSchema,
} from '@autojob/shared';
import { z } from 'zod';
import type { createTailoredResumeService } from '../services/tailored-resume-service.js';
import { zodValidationError } from '../http/errors.js';

const DownloadQuerySchema = z
  .object({
    format: z.enum(['docx', 'pdf']).default('docx'),
  })
  .strict();

export function createTailoredResumesRouter(
  service: ReturnType<typeof createTailoredResumeService>,
): Router {
  const router = Router();

  router.post('/tailored-resumes', async (req, res) => {
    const parsed = CreateTailoredResumeRequestSchema.safeParse(req.body);
    if (!parsed.success) throw zodValidationError(parsed.error);
    const { dto } = await service.create(parsed.data);
    res.status(201).setHeader('Location', `/api/v1/tailored-resumes/${dto.id}`).json({ data: dto });
  });

  router.get('/tailored-resumes', async (req, res) => {
    const parsed = TailoredResumeListQuerySchema.safeParse(req.query);
    if (!parsed.success) throw zodValidationError(parsed.error);
    const result = await service.list(parsed.data);
    res.json(result);
  });

  router.get('/tailored-resumes/:id', async (req, res) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const data = await service.getById(String(req.params['id']));
    res.json({ data });
  });

  router.get('/tailored-resumes/:id/download', async (req, res, next) => {
    const idParsed = UuidSchema.safeParse(req.params['id']);
    if (!idParsed.success) {
      next(zodValidationError(idParsed.error));
      return;
    }
    const qParsed = DownloadQuerySchema.safeParse(req.query);
    if (!qParsed.success) {
      next(zodValidationError(qParsed.error));
      return;
    }

    try {
      const file = await service.download(String(req.params['id']), qParsed.data.format);
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
      res.setHeader('Cache-Control', 'no-store');
      const stream = fs.createReadStream(file.absPath);
      stream.on('error', (err) => next(err));
      stream.pipe(res);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
