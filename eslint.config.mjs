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
    files: ['**/src/**/*.{ts,tsx}'],
    rules: {
      'no-console': 'error',
      'no-control-regex': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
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
    // Testes: mocks/fakes frequentemente usam any; manter outras regras.
    files: ['**/*.test.{ts,tsx}', '**/test/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-console': 'off',
    },
  },
  {
    // MVP web: páginas ainda têm estados dinâmicos; endurecer em T-0018/refino.
    files: ['apps/web/src/pages/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['**/*.config.{js,mjs,ts,ts}'],
    rules: {
      'no-console': 'off',
    },
  },
  prettier,
);
