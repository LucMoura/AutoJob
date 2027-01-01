import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import type { PrismaClient } from '@autojob/db';
import { MAX_JSON_BODY_BYTES } from '@autojob/shared';
import { createLogger } from '@autojob/shared/logger';
import type { Logger } from 'pino';
import { requestIdMiddleware } from './http/request-id.js';
import { createAuthMiddleware } from './http/auth.js';
import { errorHandler, notFoundHandler } from './http/errors.js';
import { resolveStorageRoot } from './config/storage.js';
import { EventsHub } from './services/events-service.js';
import { createSettingsService } from './services/settings-service.js';
import { createResumeService } from './services/resume-service.js';
import { createTailoredResumeService } from './services/tailored-resume-service.js';
import { createJobService } from './services/job-service.js';
import type { AdapterRegistry } from './services/job-service.js';
import { createJobAnalysisService } from './services/job-analysis-service.js';
import { createPlatformSessionService } from './services/platform-session-service.js';
import { createApplicationService } from './services/application-service.js';
import { createTaskRunService } from './services/task-run-service.js';
import { createHealthRouter } from './routes/health.js';
import { createSettingsRouter } from './routes/settings.js';
import { createResumesRouter } from './routes/resumes.js';
import { createTailoredResumesRouter } from './routes/tailored-resumes.js';
import { createJobsRouter } from './routes/jobs.js';
import { createJobSourcesRouter } from './routes/job-sources.js';
import { createEventsRouter } from './routes/events.js';
import { createPlatformSessionsRouter } from './routes/platform-sessions.js';
import { createControlRouter } from './routes/control.js';
import { createApplicationsRouter } from './routes/applications.js';
import { createTaskRunsRouter } from './routes/task-runs.js';
import { createMonotonicUlidFactory } from './lib/ulid.js';

export interface CreateAppDeps {
  db: PrismaClient;
  authToken: string;
  storageDir?: string;
  logger?: Logger;
  clock?: () => Date;
  idFactory?: () => string;
  eventIdFactory?: (nowMs: number) => string;
  version?: string;
  pdfRunner?: import('@autojob/core').SofficeRunner;
  jobAdapters?: AdapterRegistry;
  enqueueApply?: (args: { applicationId: string }) => Promise<{ jobId: string; queue: string }>;
}

function readApiVersion(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(here, '..', 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as { version?: string };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function createApp(deps: CreateAppDeps): Express {
  if (!deps || !deps.db) {
    throw new Error('createApp requires db');
  }
  if (!deps.authToken) {
    throw new Error('createApp requires authToken');
  }

  const logger = deps.logger ?? createLogger('api');
  const clock = deps.clock ?? (() => new Date());
  const idFactory = deps.idFactory ?? (() => randomUUID());
  const eventIdFactory = deps.eventIdFactory ?? createMonotonicUlidFactory();
  const version = deps.version ?? readApiVersion();

  const storageRoot = resolveStorageRoot(
    deps.storageDir ? { envDir: deps.storageDir } : { envDir: process.env['AUTOJOB_STORAGE_DIR'] },
  );

  const events = new EventsHub({ logger, clock, eventIdFactory });
  const settingsService = createSettingsService({ db: deps.db, events, clock });
  const resumeService = createResumeService({
    db: deps.db,
    storageRoot,
    logger,
    clock,
    idFactory,
    events,
  });

  const tailoredResumeService = createTailoredResumeService({
    db: deps.db,
    storageRoot,
    logger,
    clock,
    idFactory,
    events,
    ...(deps.pdfRunner ? { pdfRunner: deps.pdfRunner } : {}),
  });

  const jobService = createJobService({
    db: deps.db,
    clock,
    logger,
    ...(deps.jobAdapters ? { adapters: deps.jobAdapters } : {}),
  });

  const jobAnalysisService = createJobAnalysisService({
    db: deps.db,
    clock,
    settings: settingsService,
  });

  const platformSessionService = createPlatformSessionService({ db: deps.db, clock });
  const applicationService = createApplicationService({
    db: deps.db,
    clock,
    events,
    enqueueApply: deps.enqueueApply,
  });
  const taskRunService = createTaskRunService({ db: deps.db, clock });

  const app = express();
  app.disable('x-powered-by');

  app.use(requestIdMiddleware);

  // Global headers for /api/v1 responses (SSE overrides Cache-Control)
  app.use('/api/v1', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // JSON parser (limit). Multipart is handled by multer on specific route.
  app.use('/api/v1', express.json({ limit: MAX_JSON_BODY_BYTES }));

  // Health (no auth) - must be before auth middleware
  app.use('/api/v1', createHealthRouter({ db: deps.db, version, clock }));

  // Legacy alias at root (no auth)
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Auth for remaining /api/v1 routes
  app.use('/api/v1', createAuthMiddleware({ token: deps.authToken }));

  // Authenticated routes
  app.use('/api/v1', createSettingsRouter(settingsService));
  app.use('/api/v1', createControlRouter(settingsService));
  app.use('/api/v1', createResumesRouter(resumeService));
  app.use('/api/v1', createTailoredResumesRouter(tailoredResumeService));
  app.use('/api/v1', createJobsRouter(jobService, jobAnalysisService));
  app.use('/api/v1', createJobSourcesRouter(jobService));
  app.use('/api/v1', createPlatformSessionsRouter(platformSessionService));
  app.use('/api/v1', createApplicationsRouter(applicationService));
  app.use('/api/v1', createTaskRunsRouter(taskRunService));
  app.use('/api/v1', createEventsRouter(events));

  // 404 for unknown /api/v1 routes (after auth so we don't leak route existence? spec says 401 before; but unknown route under /api/v1 after auth is fine as 404)
  app.use('/api/v1', notFoundHandler);

  // Error handler
  app.use(errorHandler(logger));

  // expose for shutdown/tests
  (app.locals as any).eventsHub = events;
  (app.locals as any).storageRoot = storageRoot;

  return app;
}
