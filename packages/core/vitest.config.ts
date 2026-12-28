import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Alias para consumir @autojob/shared via source nos testes (sem exigir build prévio).
export default defineConfig({
  resolve: {
    alias: {
      '@autojob/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
    },
  },
});
