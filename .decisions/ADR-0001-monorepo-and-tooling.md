# ADR-0001 — Monorepo, Workspaces e Tooling

## Status
Aceita

## Data
2026-12-28

## Contexto
O AutoJob será um monorepo com 3 apps (`web`, `api`, `worker`) e 4 pacotes compartilhados (`core`, `db`, `automation`, `shared`). É preciso decidir:

- Gerenciador de pacotes/workspaces — o ambiente de desenvolvimento tem **Node v26.15.1, npm 12.2.3 e Docker 29.10.2** instalados. pnpm/yarn/turbo **não** estão instalados e não devem ser presumidos.
- Estratégia de build/dev (task runner ou scripts npm simples).
- Versão alvo do Node e padrão de configuração de TypeScript, lint e formatação.

O produto não usa IA/LLM em runtime; tudo deve ser determinístico, simples e auditável.

## Decisão

### 1. Estrutura de pastas (confirmada)

```
AutoJob/
├── apps/
│   ├── web/          # React + TS + Tailwind (dashboard)
│   ├── api/          # Express + TS (REST + SSE)
│   └── worker/       # Node + TS (BullMQ consumers + scheduler)
├── packages/
│   ├── core/         # resume parsing, matching, domain (regras, dedupe)
│   ├── db/           # schema, migrations, repositórios (PostgreSQL)
│   ├── automation/   # Playwright: sources/ e apply/
│   └── shared/       # tipos, DTOs, enums, schemas zod, utilitários puros
├── .decisions/ .specs/ .tasks/ .research/ .opencode/
├── package.json      # raiz do workspace
└── tsconfig.base.json
```

Regra de dependências (camadas, sem ciclos):

```
apps/*  →  packages/*  →  packages/shared
packages/core, packages/db, packages/automation NÃO dependem entre si
(exceto: automation e core podem importar shared; db pode importar shared).
```

### 2. Gerenciador: **npm workspaces** (não pnpm)

Justificativa prática:
- npm 12 já está instalado e suporta workspaces nativamente (`"workspaces": ["apps/*", "packages/*"]`), com lockfile único e `npm run -w <workspace>`.
- pnpm traria benefício marginal (strict node_modules, hardlinks) ao custo de instalação extra, configuração de `packageManager`/corepack e fricção em CI/agentes de desenvolvimento.
- Projeto pequeno (7 workspaces); dedupe de pacotes é irrelevante nesta escala.
- Decisão reversível: migrar para pnpm depois exige trocar apenas comandos e remover `package-lock.json`.

### 3. Build/dev: **scripts npm simples** (sem turbo/nx)

Justificativa:
- 3 apps + 4 libs não justificam task runner com cache (complexidade extra, ferramenta não instalada).
- Scripts na raiz orquestram tudo:
  - `npm run dev` → `node scripts/dev.mjs` (ou `npm-run-all`) sobe api, worker e web em paralelo.
  - `npm run build` → build em ordem topológica: `shared` → `core`/`db`/`automation` → apps.
  - `npm run -w apps/api dev` etc. para targets individuais.
- Pacotes internos são consumidos via TypeScript `paths` + `exports` no package.json, com build em `tsc` (packages) e Vite (web). Se o monorepo crescer (>10 workspaces ou CI lento), revisitar com novo ADR.

### 4. Node alvo: **Node 22 LTS (>=22.0.0)**

- `"engines": { "node": ">=22" }` no package.json raiz; `22` nos Dockerfiles.
- O ambiente tem Node 26, que é compatível; o piso em LTS 22 garante estabilidade e suporte longo (abril/2027) sem depender de features bleeding-edge.

### 5. TypeScript

- `tsconfig.base.json` na raiz com: `"strict": true`, `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"target": "ES2023"`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": false` (pragmatismo), `"declaration": true` para packages.
- Cada workspace estende a base (`"extends": "../../tsconfig.base.json"`).
- ESM only em todos os workspaces (`"type": "module"`).

### 6. Lint/Format

- **ESLint 9** (flat config `eslint.config.mjs` na raiz, compartilhada; cada workspace pode adicionar regras locais) + `typescript-eslint`.
- **Prettier** para formatação, config única na raiz (`.prettierrc`: `semi: true`, `singleQuote: true`, `printWidth: 100`).
- Prettier roda separado do ESLint (sem `eslint-plugin-prettier`); `npm run lint` e `npm run format:check` na raiz.

## Alternativas consideradas
1. **pnpm workspaces** — node_modules estrito e velocidade superiores em monorepos grandes; rejeitado por não estar instalado no ambiente e não trazer ganho proporcional ao tamanho do projeto.
2. **turborepo/nx** — cache e grafo de tasks; rejeitado: dependência extra não instalada, complexidade injustificada para 7 workspaces.
3. **Repositórios separados por app** — rejeitado: contratos compartilhados (`shared`, `core`) exigiriam versionamento/publicação de pacotes, atrito alto para time pequeno.
4. **CommonJS** — rejeitado: ecossistema moderno (Vite, BullMQ, zod) é ESM-first; padronizar ESM evita dual-package hazard.

## Consequências
- Positivas: zero ferramentas extras para instalar; setup reproduzível com Node 22+/npm/Docker; estrutura de camadas explícita e testável; migração futura para pnpm/turbo é barata.
- Negativas/riscos: npm workspaces não impõe isolamento estrito de dependências (phantom dependencies possíveis) — mitigar com lint de imports (`eslint-plugin-boundaries` ou regra de revisão); build sem cache pode ficar lento se o monorepo crescer (revisitar ADR).
- Todo comando de build/dev/test parte da raiz com `-w <workspace>`, o que deve constar no README técnico.
