import { createDbClient } from '@autojob/db';
import { createApp } from './app.js';
import { readApiEnv } from './config/env.js';

async function main(): Promise<void> {
  const env = readApiEnv(process.env);
  const db = createDbClient({ databaseUrl: env.databaseUrl });

  let enqueueApply:
    ((args: { applicationId: string }) => Promise<{ jobId: string; queue: string }>) | undefined;
  let redisConn: { quit: () => Promise<unknown>; disconnect: () => void } | undefined;
  let applyQueue:
    | {
        add: (
          name: string,
          data: unknown,
          opts: unknown,
        ) => Promise<{ id?: string | number | null }>;
        close: () => Promise<void>;
      }
    | undefined;
  const redisUrl = (process.env['REDIS_URL'] ?? '').trim();
  if (redisUrl) {
    const { Queue } = await import('bullmq');
    const { Redis } = await import('ioredis');
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
    redisConn = connection as any;
    const q = new Queue('apply', {
      connection: connection as any,
      defaultJobOptions: { attempts: 1 },
    });
    applyQueue = q as any;
    enqueueApply = async ({ applicationId }) => {
      const jobId = `apply-${applicationId}`; // BullMQ: ':' não permitido em custom jobId
      await q.add('apply.run', { applicationId }, { jobId, attempts: 1 });
      return { jobId, queue: 'apply' };
    };
  }

  const app = createApp({
    db,
    authToken: env.apiToken,
    storageDir: env.storageDir,
    enqueueApply,
  });

  const server = app.listen(env.apiPort, env.apiHost, () => {
    // eslint-disable-next-line no-console
    console.log(`[api] listening on http://${env.apiHost}:${env.apiPort}`);
  });

  const shutdown = async () => {
    const eventsHub = (app.locals as any).eventsHub;
    if (eventsHub && typeof eventsHub.closeAll === 'function') {
      eventsHub.closeAll();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (applyQueue) await applyQueue.close().catch(() => undefined);
    if (redisConn)
      await redisConn.quit().catch(() => {
        try {
          redisConn?.disconnect();
        } catch {
          // ignore
        }
      });
    await db.$disconnect().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : 'Erro ao iniciar API';
  // Never log secrets. ConfigError message is safe.
  // eslint-disable-next-line no-console
  console.error(`[api] startup failed: ${message}`);
  process.exit(1);
});
