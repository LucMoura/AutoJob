# ADR-0004 — Testes, Lint, Erros, Logging e Convenções

## Status
Aceita

## Data
2026-12-28

## Contexto
Precisamos de padrões únicos de qualidade para todos os workspaces do monorepo (ADR-0001): frameworks de teste, convenções de nomeação, cobertura mínima para módulos críticos, estrutura de erros, logging e confirmação das convenções de commit. Módulos críticos do produto: parsing de CV, matching, dedupe, tailoring (integridade anti-invenção) e automação (Playwright). Tudo determinístico — testes não podem depender de IA nem de rede externa não-mockada.

## Decisão

### 1. Frameworks de teste

| Camada | Ferramenta | Onde |
|---|---|---|
| Unit + integração (in-process) | **Vitest** | todos os packages e apps |
| Componentes web (se necessário) | Vitest + @testing-library/react | `apps/web` |
| E2E (dashboard + api) | **Playwright Test** | `apps/web/e2e` |
| Contratos de automação (adaptadores) | Playwright Test + fixtures de páginas HTML locais | `packages/automation` |

- Um único runner (Vitest) para tudo que não é browser — config por workspace, sem Jest (evita dois ecossistemas de mock/snapshot).
- Testes de adaptadores de automação rodam contra **fixtures HTML locais servidas em teste** (páginas sintéticas que imitam estados: login, form, captcha, closed) — nunca contra plataformas reais em CI.
- Banco em testes de integração: Postgres efêmero via Docker Compose (ADR-0002), migrations + seed; nunca mockar o banco em testes de repositório.
- Tempo: suítes unit/integração < 2 min no total; E2E marcado `@slow` e fora do loop padrão de dev.

### 2. Convenções de nomeação e localização

- Arquivos: `<nome>.test.ts` ao lado do código (`src/matching/score.ts` → `src/matching/score.test.ts`).
- E2E: `<fluxo>.spec.ts` em `apps/web/e2e/` (ex.: `import-resume.spec.ts`).
- Fixtures: `test/fixtures/` por workspace; HTML de automação em `packages/automation/test/pages/`.
- `describe` = unidade/módulo, `it` = comportamento em linguagem natural ("retorna score 0 quando não há requisitos em comum").

### 3. Cobertura mínima (Vitest coverage, provider v8)

| Módulo | Lines/Branches mínimo |
|---|---|
| `packages/core/resume` (parsing, normalização, integrity) | **90%** |
| `packages/core/matching` | **90%** |
| `packages/core/domain` (dedupe, regras de status) | **85%** |
| `packages/automation` (detectState, confirm, handlers) | **80%** (unit sobre lógica; fluxo browser coberto por fixtures) |
| `packages/db/repositories` | **75%** |
| apps (api/worker/web) | **70%** |

- CI falha se cobertura de `core` cair abaixo do mínimo (thresholds por workspace no vitest.config).
- Cobertura é piso, não meta: mudanças em módulos críticos exigem teste do caso novo, não só manter percentual.

### 4. Lint / Format (confirma ADR-0001)

- ESLint 9 flat config raiz + `typescript-eslint` (regras `recommendedTypeChecked` nos packages críticos); Prettier separado.
- Scripts raiz: `lint`, `format`, `format:check`; CI roda `lint` + `format:check` + `test` + `build`.
- Proibido: `any` sem `eslint-disable` justificado com comentário; `console.log` fora de scripts de dev (regra `no-console` em src).

### 5. Estrutura de erros

- Hierarquia única em `packages/shared/errors.ts`:

```ts
class AppError extends Error {
  code: string;            // estável, SCREAMING_SNAKE: 'RESUME_PARSE_FAILED'
  status?: number;         // HTTP quando aplicável
  details?: unknown;       // dado estruturado (zod issues, contexto)
  retryable: boolean;      // default false — guia retries do worker (ADR-0003)
  cause?: unknown;         // erro original encadeado
}
// Subclasses por domínio:
// ResumeError, MatchingError, DedupeError, TailoringError,
// AutomationError (com state: 'captcha'|'mfa'|'unknown'|...), DbError, ConfigError
```

- Regras:
  - Domínio lança **apenas** `AppError`/subclasses; erros de terceiros são embrulhados na borda (catch + wrap com `cause`).
  - API: middleware único mapeia `code`/`status` → resposta JSON `{ error: { code, message, details } }`; nunca vazar stack em produção.
  - Worker: `retryable=true` permite retry da fila; `retryable=false` falha direto (ex.: `CAPTCHA_DETECTED` pausa a fila — ADR-0003).
  - Erros inesperados (não-AppError) são bug: log nível `error` + status 500 / job failed.

### 6. Logging

- **pino** (JSON estruturado) com wrapper único em `packages/shared/logger.ts`; `NODE_ENV=development` → `pino-pretty`.
- Campos padrão por contexto: `component` (api|worker|automation|core), `jobId`/`taskRunId` quando em job, `platform`/`sourceId` em automação.
- Níveis: `error` (falha que exige atenção), `warn` (degradado recuperável, ex.: retry), `info` (ciclo de vida: job iniciado/concluído, candidatura enviada), `debug` (detalhe de passo, DOM state).
- **Privacidade (regra dura)**: logs nunca contêm conteúdo de currículo, senhas, cookies/sessões, tokens ou dados pessoais além de IDs internos. Evidências de automação (screenshots/HTML) são gravadas em storage local referenciado por path, nunca inline no log.

### 7. Commits (confirmação)

- **Conventional Commits** (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, escopos: `web`, `api`, `worker`, `core`, `db`, `automation`, `shared`) — já definido em `AGENTS.md`; gerenciado pelo GIT-MANAGER.

## Alternativas consideradas
1. **Jest** — rejeitado: dois runners (Jest + Playwright) e integração ESM/TS com mais atrito que Vitest, que compartilha config com Vite (web) e é nativo ESM.
2. **Sem E2E de browser (só unit)** — rejeitado: o valor do produto está no fluxo completo (importar CV → candidatar); E2E com Playwright Test reaproveita a stack de automação já presente.
3. **Testes de automação contra sites reais (sandbox de terceiros)** — rejeitado para CI: não-determinístico, risco de bloqueio e dependência externa; fixtures locais cobrem `detectState`/fluxos de forma determinística.
4. **Erros como strings/códigos HTTP apenas** — rejeitado: worker precisa de `retryable` e automação precisa de `state` estruturado para falha segura.
5. **winston** — rejeitado: pino é mais rápido, JSON-first e suficiente para logging estruturado local.

## Consequências
- Positivas: um runner para quase tudo; thresholds protegem os módulos de maior risco (integridade do CV e matching); contratos de erro/logging únicos simplificam worker e API; política de privacidade em logs explícita e auditável.
- Negativas/riscos: `recommendedTypeChecked` exige type-aware lint (mais lento) — aceitável; cobertura de 90% em parsing exige corpus de fixtures de CV sintéticos (criar em `.specs`/fixtures antes da Fase 1); Playwright em CI exige container com browsers (usar image oficial, cache).
- Pendência derivada: especificar em `.specs/` o catálogo inicial de `code` de erros e o schema de log por componente.
