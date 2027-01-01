import type { PrismaClient } from '@autojob/db';
import { ensureJobSource as ensureJobSourceRow, persistNormalizedJob } from '@autojob/db';
import {
  AppError,
  ErrorCode,
  UuidSchema,
  type WorkMode as WorkModeType,
  type JobStatus as JobStatusType,
} from '@autojob/shared';
import {
  createGupyAdapter,
  createIelDfAdapter,
  createProgramathorAdapter,
} from '@autojob/automation';
import type {
  DiscoverCriteria,
  JobSourceAdapter,
  Logger,
  NormalizedJob,
} from '@autojob/automation';
import { z } from 'zod';

export type Db = PrismaClient;

export type AdapterRegistry = Record<string, () => JobSourceAdapter>;

export interface JobServiceDeps {
  db: Db;
  clock: () => Date;
  logger?: Logger;
  adapters?: AdapterRegistry;
}

export const DiscoverRequestSchema = z
  .object({
    criteria: z
      .object({
        keywords: z.array(z.string().trim().min(1)).min(1),
        locations: z.array(z.string().trim().min(1)).optional(),
        workModes: z.array(z.enum(['remote', 'hybrid', 'onsite', 'unknown'])).optional(),
        maxResults: z.number().int().min(1).max(200).optional(),
        cursor: z.string().min(1).optional(),
      })
      .strict(),
  })
  .strict();

export type DiscoverRequest = z.infer<typeof DiscoverRequestSchema>;

export const JobListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(['discovered', 'analyzed', 'applied', 'closed', 'stale', 'archived']).optional(),
    sourceId: z.string().uuid().optional(),
    q: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export type JobListQuery = z.infer<typeof JobListQuerySchema>;

function defaultAdapters(): AdapterRegistry {
  return {
    gupy: () => createGupyAdapter(),
    'iel-df': () => createIelDfAdapter(),
    programathor: () => createProgramathorAdapter(),
  };
}

function validationError(issues: Array<{ path: string; code: string; message: string }>): AppError {
  return new AppError({
    code: ErrorCode.VALIDATION_ERROR,
    message: 'Dados inválidos',
    statusCode: 400,
    retryable: false,
    details: { issues },
  });
}

function notFound(reason: string, details: Record<string, unknown> = {}): AppError {
  return new AppError({
    code: ErrorCode.NOT_FOUND,
    message: 'Recurso não encontrado',
    statusCode: 404,
    retryable: false,
    details: { reason, ...details },
  });
}

function toIso(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

function jobListItem(row: any) {
  return {
    id: String(row.id),
    externalId: String(row.externalId),
    title: String(row.title),
    company: String(row.company),
    status: row.status as JobStatusType,
  };
}

function jobDto(row: any) {
  return {
    id: String(row.id),
    jobSourceId: String(row.jobSourceId),
    externalId: String(row.externalId),
    title: String(row.title),
    company: String(row.company),
    urlRaw: String(row.urlRaw),
    urlCanonical: String(row.urlCanonical),
    fingerprint: String(row.fingerprint),
    contentFingerprint: String(row.contentFingerprint),
    location: row.location ?? null,
    workMode: row.workMode as WorkModeType,
    contractType: row.contractType ?? null,
    seniorityLevel: row.seniorityLevel ?? null,
    postedAt: toIso(row.postedAt) ?? null,
    descriptionText: row.descriptionText ?? null,
    requirementsText: row.requirementsText ?? null,
    status: row.status as JobStatusType,
    firstSeenAt: toIso(row.firstSeenAt),
    lastSeenAt: toIso(row.lastSeenAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function createJobService({ db, clock, logger, adapters }: JobServiceDeps) {
  const registry = adapters ?? defaultAdapters();

  function resolveAdapter(adapterId: string): JobSourceAdapter {
    const factory = registry[adapterId];
    if (!factory) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Adaptador não encontrado',
        statusCode: 404,
        retryable: false,
        details: {
          reason: 'ADAPTER_NOT_FOUND',
          adapterId,
          supported: Object.keys(registry).sort(),
        },
      });
    }
    return factory();
  }

  async function ensureJobSource(adapter: JobSourceAdapter) {
    return ensureJobSourceRow(db, {
      adapterId: adapter.id,
      name: adapter.name,
      kind: adapter.kind,
    });
  }

  async function persistDiscoveredJob(args: {
    sourceId: string;
    normalized: NormalizedJob;
    rawPayload: Record<string, unknown>;
    now: Date;
  }): Promise<{ action: 'created' | 'updated' | 'skipped'; job: any }> {
    return persistNormalizedJob(db, {
      jobSourceId: args.sourceId,
      normalized: args.normalized,
      rawPayload: args.rawPayload,
      now: args.now,
      initialStatus: 'discovered',
    });
  }

  async function discoverFromSource(adapterId: string, body: unknown) {
    const parsed = DiscoverRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }

    const adapter = resolveAdapter(adapterId);
    const source = await ensureJobSource(adapter);
    const now = clock();

    const criteria: DiscoverCriteria = {
      keywords: parsed.data.criteria.keywords,
      ...(parsed.data.criteria.locations ? { locations: parsed.data.criteria.locations } : {}),
      ...(parsed.data.criteria.workModes
        ? { workModes: parsed.data.criteria.workModes as WorkModeType[] }
        : {}),
      ...(parsed.data.criteria.maxResults !== undefined
        ? { maxResults: parsed.data.criteria.maxResults }
        : {}),
      ...(parsed.data.criteria.cursor ? { cursor: parsed.data.criteria.cursor } : {}),
    };

    const ctx = {
      taskRunId: `discover-${adapter.id}-${now.getTime()}`,
      jobSourceId: String(source.id),
      config: (source.config ?? {}) as Record<string, unknown>,
      logger: logger ?? {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      signal: new AbortController().signal,
    };

    const rawJobs = await adapter.discover(criteria, ctx);
    const maxResults = criteria.maxResults ?? 200;
    const cappedRawJobs = rawJobs.slice(0, maxResults);
    const normalizedJobs = cappedRawJobs.map((raw) => ({
      raw,
      normalized: adapter.normalize(raw),
    }));

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const jobs: Array<ReturnType<typeof jobListItem>> = [];

    for (const item of normalizedJobs) {
      const result = await persistDiscoveredJob({
        sourceId: String(source.id),
        normalized: item.normalized,
        rawPayload: item.raw.payload ?? {},
        now,
      });
      if (result.action === 'created') created += 1;
      else if (result.action === 'updated') updated += 1;
      else skipped += 1;
      jobs.push(jobListItem(result.job));
    }

    // mark source last discovery
    await db.jobSource.update({
      where: { id: source.id },
      data: { lastDiscoveryAt: now },
    });

    return {
      data: {
        sourceId: String(source.id),
        adapterId: adapter.id,
        discovered: normalizedJobs.length,
        created,
        updated,
        skipped,
        jobs,
      },
    };
  }

  async function listJobs(query: unknown) {
    const parsed = JobListQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }
    const { page, pageSize, status, sourceId, q } = parsed.data;
    const where: any = {};
    if (status) where.status = status;
    if (sourceId) where.jobSourceId = sourceId;
    if (q) {
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { company: { contains: q, mode: 'insensitive' } },
        { descriptionText: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [total, rows] = await Promise.all([
      db.job.count({ where }),
      db.job.findMany({
        where,
        orderBy: [{ lastSeenAt: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      data: rows.map(jobDto),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async function getJobById(id: string) {
    const idParsed = UuidSchema.safeParse(id);
    if (!idParsed.success) {
      throw validationError(
        idParsed.error.issues.map((i) => ({ path: 'id', code: i.code, message: i.message })),
      );
    }
    const row = await db.job.findUnique({ where: { id } });
    if (!row) throw notFound('JOB_NOT_FOUND', { id });
    return { data: jobDto(row) };
  }

  return {
    discoverFromSource,
    listJobs,
    getJobById,
  };
}
