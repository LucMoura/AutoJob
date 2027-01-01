/**
 * Helpers de persistência de jobs (discovery) — determinísticos e idempotentes.
 * Regras: DD-1 (job-service) / ADR-0003 contexto de idempotência.
 * - Conflito por (job_source_id, external_id) => upsert/update (refresh last_seen_at + campos).
 * - Conflito por fingerprint (outro source/external) => NÃO duplicar; atualiza last_seen_at e preenche campos faltantes.
 * - P2002 tratado com read-back (race-safe).
 *
 * Sem dependência de automation/shared de runtime HTTP; tipos estruturais.
 */

import type { Prisma, PrismaClient } from '@prisma/client';

export type DbClientLike = PrismaClient;
export type DbTxLike = Prisma.TransactionClient;
export type DbClientOrTx = DbClientLike | DbTxLike;

export interface NormalizedJobLike {
  externalId: string;
  title: string;
  company: string;
  urlRaw: string;
  urlCanonical: string;
  fingerprint: string;
  contentFingerprint: string;
  location?: string;
  workMode: string;
  contractType?: string;
  seniorityLevel?: string;
  postedAt?: string; // ISO
  descriptionText: string;
  requirementsText?: string;
}

export interface PersistNormalizedJobArgs {
  jobSourceId: string;
  normalized: NormalizedJobLike;
  rawPayload: Record<string, unknown>;
  now: Date;
  /** Status usado na criação. Default: 'discovered'. */
  initialStatus?: string;
}

export type PersistJobAction = 'created' | 'updated' | 'skipped';

export interface PersistNormalizedJobResult<TJob = unknown> {
  job: TJob;
  action: PersistJobAction;
}

export interface EnsureJobSourceArgs {
  adapterId: string;
  name: string;
  kind: string;
}

type P2002Error = { code: 'P2002'; meta?: { target?: unknown } };

function isP2002(err: unknown): err is P2002Error {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

function p2002Targets(err: P2002Error): string[] {
  const target = err.meta?.target;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === 'string') return [target];
  return [];
}

function isFingerprintConflict(err: P2002Error): boolean {
  const targets = p2002Targets(err);
  if (targets.length === 0) return false;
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

function hasTransaction(client: DbClientOrTx): client is DbClientLike {
  return typeof (client as DbClientLike).$transaction === 'function';
}

async function runInTx<T>(client: DbClientOrTx, fn: (tx: DbTxLike) => Promise<T>): Promise<T> {
  if (hasTransaction(client)) {
    return client.$transaction(async (tx) => fn(tx));
  }
  return fn(client);
}

/**
 * Garante que existe um registro de job_source para o adapter.
 * Idempotente e race-safe (P2002 no adapterId => read-back).
 */
export async function ensureJobSource(
  db: DbClientLike,
  args: EnsureJobSourceArgs,
): Promise<{
  id: string;
  adapterId: string;
  name: string;
  kind: string;
  config: unknown;
  [k: string]: unknown;
}> {
  const existing = await db.jobSource.findUnique({ where: { adapterId: args.adapterId } });
  if (existing) {
    if (existing.name !== args.name || (existing as any).kind !== args.kind) {
      return db.jobSource.update({
        where: { id: existing.id },
        data: { name: args.name, kind: args.kind as any },
      }) as Promise<any>;
    }
    return existing as any;
  }

  try {
    return (await db.jobSource.create({
      data: {
        adapterId: args.adapterId,
        name: args.name,
        kind: args.kind as any,
        enabled: true,
        config: {},
      },
    })) as any;
  } catch (err) {
    if (isP2002(err)) {
      const raced = await db.jobSource.findUnique({ where: { adapterId: args.adapterId } });
      if (raced) return raced as any;
    }
    throw err;
  }
}

/**
 * Persiste um NormalizedJob com semântica DD-1 + race-safe P2002.
 * Pode receber PrismaClient (abre transação) ou TransactionClient.
 */
export async function persistNormalizedJob<TJob = any>(
  client: DbClientOrTx,
  args: PersistNormalizedJobArgs,
): Promise<PersistNormalizedJobResult<TJob>> {
  const { jobSourceId, normalized, rawPayload, now, initialStatus = 'discovered' } = args;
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
    workMode: normalized.workMode as any,
    contractType: (normalized.contractType ?? null) as any,
    seniorityLevel: (normalized.seniorityLevel ?? null) as any,
    postedAt: postedAt ?? existing.postedAt ?? null,
    descriptionText: descriptionText ?? existing.descriptionText ?? null,
    requirementsText: requirementsText ?? existing.requirementsText ?? null,
    rawPayload: rawPayload as unknown as Prisma.InputJsonValue,
    lastSeenAt: now,
  });

  const updateBySourceExternal = async (tx: DbTxLike, existing: any) => {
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

  const touchByFingerprint = async (tx: DbTxLike, existing: any) => {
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

  return runInTx(client, async (tx) => {
    // 1) Same (source, externalId) => upsert/update.
    const bySourceExternal = await tx.job.findUnique({
      where: {
        jobSourceId_externalId: {
          jobSourceId,
          externalId: normalized.externalId,
        },
      },
    });

    if (bySourceExternal) {
      const updated = await updateBySourceExternal(tx, bySourceExternal);
      return { action: 'updated' as const, job: updated as TJob };
    }

    // 2) Fingerprint exists => do not create duplicate; update last_seen_at (+ missing fields).
    const byFingerprint = await tx.job.findUnique({
      where: { fingerprint: normalized.fingerprint },
    });
    if (byFingerprint) {
      const updated = await touchByFingerprint(tx, byFingerprint);
      return { action: 'skipped' as const, job: updated as TJob };
    }

    // 3) Create new.
    try {
      const created = await tx.job.create({
        data: {
          jobSourceId,
          externalId: normalized.externalId,
          title: normalized.title,
          company: normalized.company,
          urlRaw: normalized.urlRaw,
          urlCanonical: normalized.urlCanonical,
          fingerprint: normalized.fingerprint,
          contentFingerprint: normalized.contentFingerprint,
          location: normalized.location ?? null,
          workMode: normalized.workMode as any,
          contractType: (normalized.contractType ?? null) as any,
          seniorityLevel: (normalized.seniorityLevel ?? null) as any,
          postedAt,
          descriptionText,
          requirementsText,
          status: initialStatus as any,
          rawPayload: rawPayload as unknown as Prisma.InputJsonValue,
          firstSeenAt: now,
          lastSeenAt: now,
        },
      });
      return { action: 'created' as const, job: created as TJob };
    } catch (err) {
      if (!isP2002(err)) throw err;

      // A2: race on create - read-back and apply idempotent DD-1 behavior.
      const sourceExternalConflict = isSourceExternalConflict(err);
      const fingerprintConflict = isFingerprintConflict(err);

      if (sourceExternalConflict || (!fingerprintConflict && p2002Targets(err).length === 0)) {
        const existing = await tx.job.findUnique({
          where: {
            jobSourceId_externalId: { jobSourceId, externalId: normalized.externalId },
          },
        });
        if (existing) {
          const updated = await updateBySourceExternal(tx, existing);
          return { action: 'updated' as const, job: updated as TJob };
        }
      }

      if (fingerprintConflict || p2002Targets(err).length === 0) {
        const existingByFp = await tx.job.findUnique({
          where: { fingerprint: normalized.fingerprint },
        });
        if (existingByFp) {
          const updated = await touchByFingerprint(tx, existingByFp);
          return { action: 'skipped' as const, job: updated as TJob };
        }
      }

      // Last resort: try both read-backs regardless of target metadata.
      const existingBySource = await tx.job.findUnique({
        where: {
          jobSourceId_externalId: { jobSourceId, externalId: normalized.externalId },
        },
      });
      if (existingBySource) {
        const updated = await updateBySourceExternal(tx, existingBySource);
        return { action: 'updated' as const, job: updated as TJob };
      }
      const existingByFp2 = await tx.job.findUnique({
        where: { fingerprint: normalized.fingerprint },
      });
      if (existingByFp2) {
        const updated = await touchByFingerprint(tx, existingByFp2);
        return { action: 'skipped' as const, job: updated as TJob };
      }

      throw err;
    }
  });
}
