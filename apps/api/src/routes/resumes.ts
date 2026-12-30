import { Router } from 'express';
import multer from 'multer';
import {
  AppError,
  ErrorCode,
  MAX_RESUME_FILE_BYTES,
  PaginationQuerySchema,
  UuidSchema,
} from '@autojob/shared';
import type { createResumeService } from '../services/resume-service.js';
import { zodValidationError } from '../http/errors.js';

export function createResumesRouter(service: ReturnType<typeof createResumeService>): Router {
  const router = Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_RESUME_FILE_BYTES,
      files: 1,
      fields: 0,
      parts: 3,
    },
  });

  router.post('/resumes', (req, res, next) => {
    const contentType = req.header('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
      next(
        new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Content-Type inválido',
          statusCode: 400,
          retryable: false,
          details: { reason: 'INVALID_CONTENT_TYPE' },
        }),
      );
      return;
    }

    upload.any()(req, res, async (err: unknown) => {
      if (err) {
        next(err);
        return;
      }
      try {
        const files = (req.files as Express.Multer.File[] | undefined) ?? [];
        const bodyKeys = Object.keys(req.body ?? {}).filter(
          (k) => (req.body as any)[k] !== undefined && (req.body as any)[k] !== '',
        );
        // multer with fields:0 will reject text fields; but just in case
        if (bodyKeys.length > 0) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Campo de upload inválido',
            statusCode: 400,
            retryable: false,
            details: { reason: 'UNEXPECTED_FIELD' },
          });
        }
        if (files.length === 0) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Arquivo é obrigatório',
            statusCode: 400,
            retryable: false,
            details: { reason: 'FILE_REQUIRED' },
          });
        }
        if (files.length > 1) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Apenas um arquivo é permitido',
            statusCode: 400,
            retryable: false,
            details: { reason: 'FILE_COUNT' },
          });
        }
        const file = files[0]!;
        if (file.fieldname !== 'file') {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Campo de upload inválido',
            statusCode: 400,
            retryable: false,
            details: { reason: 'UNEXPECTED_FIELD' },
          });
        }
        const result = await service.upload({
          buffer: file.buffer,
          originalname: file.originalname,
          mimetype: file.mimetype,
          size: file.size,
        });
        res.status(201).setHeader('Location', result.location).json({ data: result.dto });
      } catch (e) {
        next(e);
      }
    });
  });

  router.get('/resumes', async (req, res) => {
    const parsed = PaginationQuerySchema.safeParse(req.query);
    if (!parsed.success) throw zodValidationError(parsed.error);
    const { page, pageSize } = parsed.data;
    const result = await service.list(page, pageSize);
    res.json(result);
  });

  router.get('/resumes/current', async (_req, res) => {
    const data = await service.getCurrent();
    res.json({ data });
  });

  router.get('/resumes/:id', async (req, res) => {
    const id = req.params['id'];
    const idParsed = UuidSchema.safeParse(id);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const data = await service.getById(String(id));
    res.json({ data });
  });

  router.patch('/resumes/:id/review', async (req, res) => {
    const id = req.params['id'];
    const idParsed = UuidSchema.safeParse(id);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const data = await service.patchReview(String(id), req.body);
    res.json({ data });
  });

  router.post('/resumes/:id/confirm', async (req, res) => {
    const id = req.params['id'];
    const idParsed = UuidSchema.safeParse(id);
    if (!idParsed.success) throw zodValidationError(idParsed.error);
    const data = await service.confirm(String(id), req.body);
    res.json({ data });
  });

  return router;
}
