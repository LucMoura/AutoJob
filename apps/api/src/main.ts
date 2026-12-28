/**
 * Entrypoint da API. Console permitido aqui até o logger pino existir
 * (ADR-0004: packages/shared/logger.ts).
 */
import { createApp } from './app.js';

const port = Number(process.env['API_PORT'] ?? 3000);

createApp().listen(port, () => {
  console.log(`[api] bootstrap listening on http://127.0.0.1:${port}`);
});
