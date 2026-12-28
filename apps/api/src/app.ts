/**
 * apps/api — Express + TS (ARCHITECTURE.md).
 * Bootstrap T-0010: apenas wiring ("hello"/healthz). Nenhuma rota de negócio.
 */
import express, { type Express } from 'express';

export function createApp(): Express {
  const app = express();
  app.use(express.json());

  app.get('/', (_req, res) => {
    res.json({ service: 'autojob-api', status: 'bootstrap' });
  });

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  return app;
}
