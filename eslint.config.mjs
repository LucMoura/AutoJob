// ESLint 9 flat config (ADR-0001/ADR-0004).
// Prettier roda separado (eslint-config-prettier apenas desliga regras conflitantes).
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/coverage/**', '**/node_modules/**', 'infra/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Regra dura (ADR-0004): sem console.log em código de produto; logging será via pino.
    files: ['**/src/**/*.ts'],
    rules: {
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Entrypoints de boot usam console até o pino ser integrado (packages/shared/logger.ts).
    files: ['apps/*/src/main.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.config.{js,mjs,ts}'],
    rules: {
      'no-console': 'off',
    },
  },
  prettier,
);
