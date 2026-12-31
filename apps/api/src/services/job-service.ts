import type { Prisma, PrismaClient } from '@autojob/db';
import {
  AppError,
  ErrorCode,
  UuidSchema,
  JobStatus,
  type WorkMode as WorkModeType,
  type JobStatus as JobStatusType,
} from '@autojob/shared';
import { createGupyAdapter } from '@autojob/automation';
import type { DiscoverCriteria, JobSourceAdapter, Logger, NormalizedJob } from '@autojob/automation';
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
    status: z
      .enum(['discovered', 'analyzed', 'applied', 'closed', 'stale', 'archived'])
      .optional(),
    sourceId: z.string().uuid().optional(),
    q: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export type JobListQuery = z.infer<typeof JobListQuerySchema>;

function defaultAdapters(): AdapterRegistry {
  return {
    gupy: () => createGupyAdapter(),
  };
}

type P2002Error = { code: 'P2002'; meta?: { target?: unknown } };

function isP2002(err: unknown): err is P2002Error {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

function p2002Targets(err: P2002Error): string[] {
  const target = err.meta?.target;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === 'string') return [target];
  return [];
}

function isFingerprintConflict(err: P2002Error): boolean {
  const targets = p2002Targets(err);
  if (targets.length === 0) {
    // unknown target: be conservative; caller will decide
    return false;
  }
  return targets.some((t) => t.includes('fingerprint') || t === 'uq_job_fingerprint');
}

function isSourceExternalConflict(err: P2002Error): boolean {
  const targets = p2002Targets(err);
  if (targets.length === 0) return false;
  return targets.some(
    (t) =>
      t === 'job_source_id' ||
      t === 'external_id' ||
      t.includes('job_source_id') ||
      t.includes('external_id') ||
      t === 'uq_job_source_external',
  );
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

function toDateOrNull(iso: string | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function normalizeDescription(text: string | undefined): string | null {
  if (text == null) return null;
  const trimmed = text.trim();
  return trimmed.length > 0 ? trimmed : null;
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
        details: { reason: 'ADAPTER_NOT_FOUND', adapterId, supported: Object.keys(registry).sort() },
      });
    }
    return factory();
  }

  async function ensureJobSource(adapter: JobSourceAdapter) {
    const existing = await db.jobSource.findUnique({ where: { adapterId: adapter.id } });
    if (existing) {
      // Keep source metadata aligned (name/kind) deterministically; don't touch config.
      if (existing.name !== adapter.name || existing.kind !== adapter.kind) {
        return db.jobSource.update({
          where: { id: existing.id },
          data: { name: adapter.name, kind: adapter.kind },
        });
      }
      return existing;
    }

    try {
      return await db.jobSource.create({
        data: {
          adapterId: adapter.id,
          name: adapter.name,
          kind: adapter.kind,
          enabled: true,
          config: {},
        },
      });
    } catch (err) {
      // A1: race on unique adapterId -> read-back and return existing.
      if (isP2002(err)) {
        const raced = await db.jobSource.findUnique({ where: { adapterId: adapter.id } });
        if (raced) return raced;
      }
      throw err;
    }
  }

  async function persistDiscoveredJob(args: {
    sourceId: string;
    normalized: NormalizedJob;
    rawPayload: Record<string, unknown>;
    now: Date;
  }): Promise<{ action: 'created' | 'updated' | 'skipped'; job: any }> {
    const { sourceId, normalized, rawPayload, now } = args;
    const postedAt = toDateOrNull(normalized.postedAt);
    const descriptionText = normalizeDescription(normalized.descriptionText);
    const requirementsText = normalizeDescription(normalized.requirementsText);

    const buildUpdateData = (existing: any, fingerprint: string) => ({
      title: normalized.title,
      company: normalized.company,
      urlRaw: normalized.urlRaw,
      urlCanonical: normalized.urlCanonical,
      fingerprint,
      contentFingerprint: normalized.contentFingerprint,
      location: normalized.location ?? null,
      workMode: normalized.workMode,
      contractType: normalized.contractType ?? null,
      seniorityLevel: normalized.seniorityLevel ?? null,
      postedAt: postedAt ?? existing.postedAt ?? null,
      descriptionText: descriptionText ?? existing.descriptionText ?? null,
      requirementsText: requirementsText ?? existing.requirementsText ?? null,
      rawPayload: rawPayload as unknown as Prisma.InputJsonValue,
      lastSeenAt: now,
    });

    const updateBySourceExternal = async (tx: any, existing: any) => {
      // If fingerprint would collide with another row, keep existing fingerprint.
      let fingerprint = normalized.fingerprint;
      if (fingerprint !== existing.fingerprint) {
        const fpOwner = await tx.job.findUnique({ where: { fingerprint: normalized.fingerprint } });
        if (fpOwner && fpOwner.id !== existing.id) {
          fingerprint = existing.fingerprint;
        }
      }

      try {
        const updated = await tx.job.update({
          where: { id: existing.id },
          data: buildUpdateData(existing, fingerprint),
        });
        return updated;
      } catch (err) {
        // A2: race - fingerprint collided at update time. Degrade safely: keep old fingerprint.
        if (isP2002(err) && (isFingerprintConflict(err) || p2002Targets(err).length === 0)) {
          const current = await tx.job.findUnique({ where: { id: existing.id } });
          const base = current ?? existing;
          const updated = await tx.job.update({
            where: { id: base.id },
            data: buildUpdateData(base, base.fingerprint),
          });
          return updated;
        }
        throw err;
      }
    };

    const touchByFingerprint = async (tx: any, existing: any) => {
      const updated = await tx.job.update({
        where: { id: existing.id },
        data: {
          lastSeenAt: now,
          // fill missing only (never overwrite existing with empty)
          descriptionText: existing.descriptionText ?? descriptionText,
          requirementsText: existing.requirementsText ?? requirementsText,
          postedAt: existing.postedAt ?? postedAt,
        },
      });
      return updated;
    };

    return db.$transaction(async (tx) => {
      // 1) Same (source, externalId) => upsert/update.
      const bySourceExternal = await tx.job.findUnique({
        where: {
          jobSourceId_externalId: {
            jobSourceId: sourceId,
            externalId: normalized.externalId,
          },
        },
      });

      if (bySourceExternal) {
        const updated = await updateBySourceExternal(tx, bySourceExternal);
        return { action: 'updated' as const, job: updated };
      }

      // 2) Fingerprint exists => do not create duplicate; update last_seen_at (+ missing fields).
      const byFingerprint = await tx.job.findUnique({ where: { fingerprint: normalized.fingerprint } });
      if (byFingerprint) {
        const updated = await touchByFingerprint(tx, byFingerprint);
        return { action: 'skipped' as const, job: updated };
      }

      // 3) Create new.
      try {
        const created = await tx.job.create({
          data: {
            jobSourceId: sourceId,
            externalId: normalized.externalId,
            title: normalized.title,
            company: normalized.company,
            urlRaw: normalized.urlRaw,
            urlCanonical: normalized.urlCanonical,
            fingerprint: normalized.fingerprint,
            contentFingerprint: normalized.contentFingerprint,
            location: normalized.location ?? null,
            workMode: normalized.workMode,
            contractType: normalized.contractType ?? null,
            seniorityLevel: normalized.seniorityLevel ?? null,
            postedAt,
            descriptionText,
            requirementsText,
            status: JobStatus.DISCOVERED,
            rawPayload: rawPayload as unknown as Prisma.InputJsonValue,
            firstSeenAt: now,
            lastSeenAt: now,
          },
        });
        return { action: 'created' as const, job: created };
      } catch (err) {
        if (!isP2002(err)) throw err;

        // A2: race on create - read-back and apply idempotent DD-1 behavior.
        // Prefer source+external conflict (=> update semantics) when indicated.
        const sourceExternalConflict = isSourceExternalConflict(err);
        const fingerprintConflict = isFingerprintConflict(err);

        if (sourceExternalConflict || (!fingerprintConflict && p2002Targets(err).length === 0)) {
          const existing = await tx.job.findUnique({
            where: {
              jobSourceId_externalId: { jobSourceId: sourceId, externalId: normalized.externalId },
            },
          });
          if (existing) {
            const updated = await updateBySourceExternal(tx, existing);
            return { action: 'updated' as const, job: updated };
          }
        }

        if (fingerprintConflict || p2002Targets(err).length === 0) {
          const existingByFp = await tx.job.findUnique({ where: { fingerprint: normalized.fingerprint } });
          if (existingByFp) {
            const updated = await touchByFingerprint(tx, existingByFp);
            return { action: 'skipped' as const, job: updated };
          }
        }

        // Last resort: try both read-backs regardless of target metadata.
        const existingBySource = await tx.job.findUnique({
          where: {
            jobSourceId_externalId: { jobSourceId: sourceId, externalId: normalized.externalId },
          },
        });
        if (existingBySource) {
          const updated = await updateBySourceExternal(tx, existingBySource);
          return { action: 'updated' as const, job: updated };
        }
        const existingByFp2 = await tx.job.findUnique({ where: { fingerprint: normalized.fingerprint } });
        if (existingByFp2) {
          const updated = await touchByFingerprint(tx, existingByFp2);
          return { action: 'skipped' as const, job: updated };
        }

        throw err;
      }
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
    const normalizedJobs = cappedRawJobs.map((raw) => ({ raw, normalized: adapter.normalize(raw) }));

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
