/**
 * Entrypoint do worker (T-0033).
 * - Conecta Redis (REDIS_URL) e Postgres via Prisma (DATABASE_URL).
 * - Sobe BullMQ Worker para fila `discover` (concorrência 2).
 * - Graceful shutdown em SIGTERM/SIGINT.
 *
 * Sem IA/LLM. Não loga payload sensível.
 */

import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createDbClient } from '@autojob/db';
import { createDiscoveryHandler } from './discovery.js';
import { DISCOVER_QUEUE_NAME, DISCOVER_WORKER_OPTIONS } from './queues.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`${name} is required`);
  }
  return value.trim();
}

async function main(): Promise<void> {
  const redisUrl = requiredEnv('REDIS_URL');
  const databaseUrl = requiredEnv('DATABASE_URL');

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

  const worker = new Worker(
    DISCOVER_QUEUE_NAME,
    async (job) => {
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

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] shutdown start signal=${signal}`);
    try {
      await worker.close();
    } catch (err) {
      console.error('[worker] worker.close error', { message: (err as Error)?.message });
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
