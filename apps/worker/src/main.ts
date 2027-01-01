/**
 * Entrypoint do worker (T-0033/T-0034).
 * - Conecta Redis (REDIS_URL) e Postgres via Prisma (DATABASE_URL).
 * - Sobe BullMQ Worker para fila `discover` (concorrência 2).
 * - Registra repeatable discovery (gupy) via scheduler determinístico.
 * - Graceful shutdown com timeout e force-exit no segundo sinal.
 *
 * Sem IA/LLM. Não loga payload sensível.
 */

import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createDbClient } from '@autojob/db';
import { isQueuePaused } from './control.js';
import { createDiscoveryHandler } from './discovery.js';
import { createApplyHandler } from './apply.js';
import {
  APPLY_QUEUE_NAME,
  APPLY_WORKER_OPTIONS,
  DISCOVER_QUEUE_NAME,
  DISCOVER_WORKER_OPTIONS,
} from './queues.js';
import { createDiscoverQueue, scheduleDiscovery } from './scheduler.js';
import {
  finishDiscoverTaskRun,
  finishTaskRun,
  heartbeatDiscoverTaskRun,
  recoverStuckTaskRuns,
  startDiscoverTaskRun,
  startTaskRun,
  toTaskRunError,
} from './task-runs.js';

const DEFAULT_DISCOVERY_INTERVAL_MS = 30 * 60 * 1000; // 30 min
const DEFAULT_DISCOVERY_KEYWORDS = 'desenvolvedor junior';
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`${name} is required`);
  }
  return value.trim();
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value || !value.trim()) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function parseKeywords(value: string | undefined): string[] {
  const raw = value && value.trim() ? value : DEFAULT_DISCOVERY_KEYWORDS;
  const keywords = raw
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  return keywords.length > 0 ? keywords : [DEFAULT_DISCOVERY_KEYWORDS];
}

async function main(): Promise<void> {
  const redisUrl = requiredEnv('REDIS_URL');
  const databaseUrl = requiredEnv('DATABASE_URL');
  const discoveryIntervalMs = parsePositiveInt(
    process.env.DISCOVERY_INTERVAL_MS,
    DEFAULT_DISCOVERY_INTERVAL_MS,
  );
  const discoveryKeywords = parseKeywords(process.env.DISCOVERY_KEYWORDS);
  const shutdownTimeoutMs = parsePositiveInt(
    process.env.SHUTDOWN_TIMEOUT_MS,
    DEFAULT_SHUTDOWN_TIMEOUT_MS,
  );

  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });

  const db = createDbClient({ databaseUrl });

  // T-0061 slice 2: recupera task_runs "running" stuck (boot crash/restart).
  try {
    const recovery = await recoverStuckTaskRuns(db, { now: new Date() });
    if (recovery.recovered > 0) {
      console.warn('[worker] task_runs:recovered_stuck', recovery);
    } else {
      console.info('[worker] task_runs:recovery_clean', recovery);
    }
  } catch (err) {
    // Não bloqueia boot por falha de recovery (fail-open); logs para observabilidade.
    console.error('[worker] task_runs:recovery_failed', { message: (err as Error)?.message });
  }

  const handleDiscover = createDiscoveryHandler({
    db,
    logger: {
      debug: (obj, msg) => console.debug('[worker]', msg ?? '', safe(obj)),
      info: (obj, msg) => console.info('[worker]', msg ?? '', safe(obj)),
      warn: (obj, msg) => console.warn('[worker]', msg ?? '', safe(obj)),
      error: (obj, msg) => console.error('[worker]', msg ?? '', safe(obj)),
    },
  });

  // Producer queue (scheduler) - mesma conexão/Redis.
  const discoverQueue = createDiscoverQueue(connection as any);

  const worker = new Worker(
    DISCOVER_QUEUE_NAME,
    async (job) => {
      const paused = await isQueuePaused(db, DISCOVER_QUEUE_NAME);
      if (paused) {
        console.info('[worker] job:skipped_paused', {
          queue: DISCOVER_QUEUE_NAME,
          jobId: job?.id,
          name: job?.name,
        });
        return { skipped: 'paused', queue: DISCOVER_QUEUE_NAME };
      }

      const bullmqJobId = String(job.id ?? job.name ?? `discover-${Date.now()}`);
      const attemptSeq = Math.max(1, Math.floor((job.attemptsMade ?? 0) + 1));
      const taskRun = await startDiscoverTaskRun(db, {
        jobId: bullmqJobId,
        attemptSeq,
        now: new Date(),
      });

      try {
        const result = await handleDiscover(job.data as any, {
          taskRunId: taskRun.id,
          onHeartbeat: async ({ progress }) => {
            await heartbeatDiscoverTaskRun(db, {
              taskRunId: taskRun.id,
              progress,
              now: new Date(),
            });
          },
        });
        await finishDiscoverTaskRun(db, {
          taskRunId: taskRun.id,
          status: 'succeeded',
          progress: 100,
          now: new Date(),
        });
        return result;
      } catch (err) {
        await finishDiscoverTaskRun(db, {
          taskRunId: taskRun.id,
          status: 'failed',
          error: toTaskRunError(err),
          now: new Date(),
        }).catch((persistErr) => {
          console.error('[worker] task_run:finish_failed', {
            taskRunId: taskRun.id,
            message: (persistErr as Error)?.message,
          });
        });
        throw err;
      }
    },
    {
      connection,
      ...DISCOVER_WORKER_OPTIONS,
    },
  );

  worker.on('ready', () => {
    console.log(
      `[worker] ready queue=${DISCOVER_QUEUE_NAME} concurrency=${DISCOVER_WORKER_OPTIONS.concurrency}`,
    );
  });
  worker.on('failed', (job, err) => {
    console.error('[worker] job:failed', {
      queue: DISCOVER_QUEUE_NAME,
      jobId: job?.id,
      name: job?.name,
      message: err?.message,
    });
  });
  worker.on('error', (err) => {
    console.error('[worker] error', { message: err?.message });
  });

  // Agenda repeatable discovery (determinístico). Não loga criteria/payload.
  const sources: Array<{
    adapterId: string;
    criteria: { keywords: string[]; locations?: string[] };
  }> = [
    { adapterId: 'gupy', criteria: { keywords: discoveryKeywords } },
    { adapterId: 'iel-df', criteria: { keywords: discoveryKeywords, locations: ['DF'] } },
    { adapterId: 'programathor', criteria: { keywords: discoveryKeywords } },
  ];
  for (const source of sources) {
    await scheduleDiscovery(discoverQueue, {
      adapterId: source.adapterId,
      criteria: source.criteria,
      intervalMs: discoveryIntervalMs,
    });
    console.log('[worker] discovery scheduled', {
      adapterId: source.adapterId,
      intervalMs: discoveryIntervalMs,
      keywordsCount: discoveryKeywords.length,
    });
  }

  // Apply worker (concorrência 1, sem retry automático — ADR-0003 / T-0054).
  const handleApply = createApplyHandler({
    db,
    logger: {
      debug: (obj, msg) => console.debug('[worker][apply]', msg ?? '', safe(obj)),
      info: (obj, msg) => console.info('[worker][apply]', msg ?? '', safe(obj)),
      warn: (obj, msg) => console.warn('[worker][apply]', msg ?? '', safe(obj)),
      error: (obj, msg) => console.error('[worker][apply]', msg ?? '', safe(obj)),
    },
    storageDir: process.env.AUTOJOB_STORAGE_DIR,
  });

  const applyWorker = new Worker(
    APPLY_QUEUE_NAME,
    async (job) => {
      const bullmqJobId = String(job.id ?? job.name ?? `apply-${Date.now()}`);
      const attemptSeq = Math.max(1, Math.floor((job.attemptsMade ?? 0) + 1));
      const payload = (job.data ?? {}) as any;
      const applicationId =
        typeof payload.applicationId === 'string' ? payload.applicationId : undefined;

      const taskRun = await startTaskRun(db, {
        queue: APPLY_QUEUE_NAME,
        idempotencyKey: bullmqJobId,
        attemptSeq,
        bullmqJobId,
        applicationId: applicationId ?? null,
        now: new Date(),
      });

      try {
        const result = await handleApply(payload, {
          taskRunId: taskRun.id,
          signal: new AbortController().signal,
        });
        const status =
          result.status === 'submitted'
            ? 'succeeded'
            : result.status === 'failed'
              ? 'failed'
              : result.status === 'skipped' && (result.reason ?? '').includes('Transição inválida')
                ? 'failed'
                : 'paused';
        const taskRunError =
          status === 'failed'
            ? {
                code:
                  result.status === 'skipped' ? 'APPLY_SKIPPED_INVALID_TRANSITION' : 'APPLY_FAILED',
                message: result.reason ?? 'Apply failed',
                retryable: false,
              }
            : result.status === 'skipped'
              ? {
                  code: 'APPLY_SKIPPED',
                  message: result.reason ?? 'Apply skipped',
                  retryable: false,
                }
              : undefined;
        await finishTaskRun(db, {
          taskRunId: taskRun.id,
          status,
          progress: 100,
          now: new Date(),
          ...(taskRunError ? { error: taskRunError } : {}),
        });
        return result;
      } catch (err) {
        await finishTaskRun(db, {
          taskRunId: taskRun.id,
          status: 'failed',
          error: toTaskRunError(err),
          now: new Date(),
        }).catch((persistErr) => {
          console.error('[worker] task_run:finish_failed', {
            taskRunId: taskRun.id,
            message: (persistErr as Error)?.message,
          });
        });
        throw err;
      }
    },
    { connection, ...APPLY_WORKER_OPTIONS },
  );

  applyWorker.on('ready', () => {
    console.log(
      `[worker] ready queue=${APPLY_QUEUE_NAME} concurrency=${APPLY_WORKER_OPTIONS.concurrency}`,
    );
  });
  applyWorker.on('failed', (job, err) => {
    console.error('[worker] job:failed', {
      queue: APPLY_QUEUE_NAME,
      jobId: job?.id,
      name: job?.name,
      message: err?.message,
    });
  });
  applyWorker.on('error', (err) => {
    console.error('[worker] error', { queue: APPLY_QUEUE_NAME, message: err?.message });
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      console.error(`[worker] force-exit on second signal=${signal}`);
      process.exit(1);
    }
    shuttingDown = true;
    console.log(`[worker] shutdown start signal=${signal} timeoutMs=${shutdownTimeoutMs}`);

    const forceTimer = setTimeout(() => {
      console.error('[worker] shutdown timeout exceeded; forcing exit');
      process.exit(1);
    }, shutdownTimeoutMs);
    // Não manter o event loop vivo só pelo timer de shutdown.
    (forceTimer as unknown as { unref?: () => void }).unref?.();

    try {
      await worker.close();
    } catch (err) {
      console.error('[worker] worker.close error', { message: (err as Error)?.message });
    }
    try {
      await applyWorker.close();
    } catch (err) {
      console.error('[worker] applyWorker.close error', { message: (err as Error)?.message });
    }
    try {
      await discoverQueue.close();
    } catch (err) {
      console.error('[worker] queue.close error', { message: (err as Error)?.message });
    }
    try {
      await db.$disconnect();
    } catch (err) {
      console.error('[worker] db.$disconnect error', { message: (err as Error)?.message });
    }
    try {
      await connection.quit();
    } catch (err) {
      console.error('[worker] redis.quit error', { message: (err as Error)?.message });
      try {
        connection.disconnect();
      } catch {
        // ignore
      }
    }

    clearTimeout(forceTimer);
    console.log('[worker] shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

function safe(obj: unknown): unknown {
  if (!obj || typeof obj !== 'object') return obj;
  // Evita logar payload bruto/descrições acidentalmente.
  const { payload, rawPayload, descriptionText, requirementsText, descriptionRaw, ...rest } =
    obj as Record<string, unknown>;
  return rest;
}

main().catch((err) => {
  console.error('[worker] fatal', { message: (err as Error)?.message });
  process.exit(1);
});
