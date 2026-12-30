import { createDbClient } from '@autojob/db';
import { createApp } from './app.js';
import { readApiEnv } from './config/env.js';

async function main(): Promise<void> {
  const env = readApiEnv(process.env);
  const db = createDbClient({ databaseUrl: env.databaseUrl });

  const app = createApp({
    db,
    authToken: env.apiToken,
    storageDir: env.storageDir,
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
