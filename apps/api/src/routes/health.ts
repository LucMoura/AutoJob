import { Router } from 'express';
import type { PrismaClient } from '@autojob/db';
import { ErrorCode, type HealthDto } from '@autojob/shared';
import { AppError } from '@autojob/shared';

export interface HealthRouteDeps {
  db: PrismaClient;
  version: string;
  clock: () => Date;
}

export function createHealthRouter(deps: HealthRouteDeps): Router {
  const router = Router();

  router.get('/health', async (req, res) => {
    // no auth. query unknown => 400
    const queryKeys = Object.keys(req.query);
    if (queryKeys.length > 0) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Parâmetros inválidos',
        statusCode: 400,
        retryable: false,
        details: {
          issues: queryKeys.map((k) => ({
            path: k,
            code: 'unrecognized_keys',
            message: 'Unknown query parameter',
          })),
        },
      });
    }

    const timestamp = deps.clock().toISOString();
    let dbStatus: 'ok' | 'error' = 'ok';
    try {
      await Promise.race([
        deps.db.$queryRaw`SELECT 1`,
        new Promise((_, reject) => setTimeout(() => reject(new Error('db_timeout')), 1000)),
      ]);
      dbStatus = 'ok';
    } catch {
      dbStatus = 'error';
    }

    const body: { data: HealthDto } = {
      data: {
        status: dbStatus === 'ok' ? 'ok' : 'degraded',
        version: deps.version,
        db: dbStatus,
        timestamp,
      },
    };

    const status = dbStatus === 'ok' ? 200 : 503;
    res.status(status).json(body);
  });

  // legacy alias non-contractual
  router.get('/healthz', async (_req, res) => {
    res.json({ status: 'ok' });
  });

  return router;
}
