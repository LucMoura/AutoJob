/**
 * Handler da fila `discover` (ADR-0003 / T-0033).
 * - Carrega/garante job_source pelo adapterId.
 * - Instancia adapter (gupy), roda discover + normalize.
 * - Persiste via helpers do @autojob/db (DD-1, P2002-safe).
 *
 * Sem IA/LLM. Não loga payload sensível.
 */

import {
  createGupyAdapter,
  createIelDfAdapter,
  createProgramathorAdapter,
} from '@autojob/automation';
import type { DiscoverCriteria, JobSourceAdapter, Logger, RawJob } from '@autojob/automation';
import { ensureJobSource, persistNormalizedJob } from '@autojob/db';
import type { PrismaClient } from '@autojob/db';

export type AdapterRegistry = Record<string, () => JobSourceAdapter>;

export interface DiscoverJobData {
  adapterId: string;
  criteria: DiscoverCriteria;
  /** Idempotency key (também usado como jobId BullMQ pelo produtor). */
  idempotencyKey?: string;
}

export interface DiscoverJobResult {
  sourceId: string;
  adapterId: string;
  discovered: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
}

export interface DiscoveryHandlerDeps {
  db: PrismaClient;
  adapters?: AdapterRegistry;
  logger?: Logger;
  clock?: () => Date;
}

export type DiscoveryHeartbeat = (info: {
  progress: number;
  message?: string;
}) => Promise<void> | void;

export class DiscoveryError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DiscoveryError';
    this.code = code;
    this.details = details;
  }
}

function defaultAdapters(): AdapterRegistry {
  return {
    gupy: () => createGupyAdapter(),
    'iel-df': () => createIelDfAdapter(),
    programathor: () => createProgramathorAdapter(),
  };
}

function noopLogger(): Logger {
  return {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };
}

function resolveAdapter(registry: AdapterRegistry, adapterId: string): JobSourceAdapter {
  const factory = registry[adapterId];
  if (!factory) {
    throw new DiscoveryError('ADAPTER_NOT_FOUND', `Adapter not found: ${adapterId}`, {
      adapterId,
      supported: Object.keys(registry).sort(),
    });
  }
  return factory();
}

function normalizeCriteria(input: DiscoverCriteria): DiscoverCriteria {
  const keywords = Array.isArray(input?.keywords)
    ? input.keywords.map((k) => String(k).trim()).filter(Boolean)
    : [];
  if (keywords.length === 0) {
    throw new DiscoveryError(
      'INVALID_CRITERIA',
      'criteria.keywords must contain at least one item',
    );
  }
  const out: DiscoverCriteria = { keywords };
  if (Array.isArray(input.locations) && input.locations.length > 0) {
    out.locations = input.locations.map((l) => String(l).trim()).filter(Boolean);
  }
  if (Array.isArray(input.workModes) && input.workModes.length > 0) {
    out.workModes = input.workModes as DiscoverCriteria['workModes'];
  }
  if (typeof input.maxResults === 'number' && Number.isFinite(input.maxResults)) {
    out.maxResults = Math.max(1, Math.min(200, Math.floor(input.maxResults)));
  }
  if (typeof input.cursor === 'string' && input.cursor.trim()) {
    out.cursor = input.cursor;
  }
  return out;
}

export function createDiscoveryHandler(deps: DiscoveryHandlerDeps) {
  const registry = deps.adapters ?? defaultAdapters();
  const logger = deps.logger ?? noopLogger();
  const clock = deps.clock ?? (() => new Date());

  return async function handleDiscoverJob(
    data: DiscoverJobData,
    opts?: { signal?: AbortSignal; taskRunId?: string; onHeartbeat?: DiscoveryHeartbeat },
  ): Promise<DiscoverJobResult> {
    if (!data || typeof data.adapterId !== 'string' || !data.adapterId.trim()) {
      throw new DiscoveryError('INVALID_JOB_DATA', 'adapterId is required');
    }
    const adapterId = data.adapterId.trim();
    const criteria = normalizeCriteria(data.criteria);

    const adapter = resolveAdapter(registry, adapterId);
    const source = await ensureJobSource(deps.db, {
      adapterId: adapter.id,
      name: adapter.name,
      kind: adapter.kind,
    });

    const now = clock();
    const taskRunId = opts?.taskRunId ?? `discover-${adapter.id}-${now.getTime()}`;
    const ctx = {
      taskRunId,
      jobSourceId: String(source.id),
      config: ((source as any).config ?? {}) as Record<string, unknown>,
      logger,
      signal: opts?.signal ?? new AbortController().signal,
    };

    logger.info(
      { adapterId: adapter.id, sourceId: String(source.id), taskRunId },
      'discover:start',
    );
    await opts?.onHeartbeat?.({ progress: 0, message: 'start' });

    const rawJobs = await adapter.discover(criteria, ctx);
    const maxResults = criteria.maxResults ?? 200;
    const capped: RawJob[] = rawJobs.slice(0, maxResults);
    await opts?.onHeartbeat?.({ progress: 10, message: 'discovered' });

    let created = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;

    for (let i = 0; i < capped.length; i += 1) {
      const raw = capped[i]!;
      try {
        const normalized = adapter.normalize(raw);
        const result = await persistNormalizedJob(deps.db, {
          jobSourceId: String(source.id),
          normalized,
          rawPayload: (raw.payload ?? {}) as Record<string, unknown>,
          now,
        });
        if (result.action === 'created') created += 1;
        else if (result.action === 'updated') updated += 1;
        else skipped += 1;
      } catch (err) {
        failed += 1;
        const message = err instanceof Error ? err.message : String(err);
        // Não logar payload/raw da vaga (pode conter dados sensíveis). Apenas ids seguros.
        logger.warn(
          {
            adapterId: adapter.id,
            sourceId: String(source.id),
            externalId: raw?.externalId,
            err: { message },
          },
          'discover:item_failed',
        );
      }

      // Heartbeat simples para jobs maiores (não a cada item para evitar ruído).
      if ((i + 1) % 25 === 0 || i + 1 === capped.length) {
        const ratio = capped.length > 0 ? (i + 1) / capped.length : 1;
        const progress = Math.min(99, 10 + Math.floor(ratio * 80));
        await opts?.onHeartbeat?.({ progress, message: 'persisting' });
      }
    }

    await deps.db.jobSource.update({
      where: { id: (source as any).id },
      data: { lastDiscoveryAt: now },
    });

    const summary: DiscoverJobResult = {
      sourceId: String(source.id),
      adapterId: adapter.id,
      discovered: capped.length,
      created,
      updated,
      skipped,
      failed,
    };

    logger.info({ ...summary, taskRunId }, 'discover:done');
    return summary;
  };
}
