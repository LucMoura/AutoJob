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
import { DISCOVER_QUEUE_NAME, DISCOVER_WORKER_OPTIONS } from './queues.js';
import { createDiscoverQueue, scheduleDiscovery } from './scheduler.js';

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
  const raw = (value && value.trim()) ? value : DEFAULT_DISCOVERY_KEYWORDS;
  const keywords = raw
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  return keywords.length > 0 ? keywords : [DEFAULT_DISCOVERY_KEYWORDS];
}

async function main(): Promise<void> {
  const redisUrl = requiredEnv('REDIS_URL');
  const databaseUrl = requiredEnv('DATABASE_URL');
  const discoveryIntervalMs = parsePositiveInt(process.env.DISCOVERY_INTERVAL_MS, DEFAULT_DISCOVERY_INTERVAL_MS);
  const discoveryKeywords = parseKeywords(process.env.DISCOVERY_KEYWORDS);
  const shutdownTimeoutMs = parsePositiveInt(process.env.SHUTDOWN_TIMEOUT_MS, DEFAULT_SHUTDOWN_TIMEOUT_MS);

  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });

  const db = createDbClient({ databaseUrl });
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
      return handleDiscover(job.data as any, { taskRunId: String(job.id ?? job.name ?? 'discover') });
    },
    {
      connection,
      ...DISCOVER_WORKER_OPTIONS,
    },
  );

  worker.on('ready', () => {
    console.log(`[worker] ready queue=${DISCOVER_QUEUE_NAME} concurrency=${DISCOVER_WORKER_OPTIONS.concurrency}`);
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
  const sources: Array<{ adapterId: string; criteria: { keywords: string[]; locations?: string[] } }> = [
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
  const { payload, rawPayload, descriptionText, requirementsText, descriptionRaw, ...rest } = obj as Record<string, unknown>;
  return rest;
}

main().catch((err) => {
  console.error('[worker] fatal', { message: (err as Error)?.message });
  process.exit(1);
});
