# AutoJob

AutoJob é um sistema **determinístico** (sem IA/LLM em runtime) para busca contínua de vagas, análise de compatibilidade com currículo, personalização de currículo por vaga e apoio a candidaturas com rastreabilidade.

> Estado: **Fase 1 MVP (perfil/CV)** implementada. Matching, discovery automático e automação de candidatura ainda não estão implementados.

## Princípios

- **Sem IA/LLM no runtime** (agentes OpenCode são usados só no desenvolvimento).
- **Verdade do currículo**: nunca inventar experiência, skill, certificação, data ou dado pessoal.
- **Automação legítima**: sem burlar CAPTCHA/MFA/anti-bot; confirmação real obrigatória para marcar envio.
- **Privacidade**: CV real e `.env` nunca são commitados.

## Stack

- Monorepo npm workspaces + TypeScript (strict, ESM)
- API: Node.js + Express (`apps/api`)
- Web: React + Vite + Tailwind (`apps/web`)
- Worker: BullMQ/Redis (base; filas de produto pendentes) (`apps/worker`)
- Core: parsing/matching/tailoring determinísticos (`packages/core`)
- DB: PostgreSQL + Prisma (`packages/db`)
- Shared: contratos/schemas/erros (`packages/shared`)
- Infra: Docker Compose (Postgres + Redis) (`infra/`)

## Estrutura

```text
apps/
  api/      # API REST + SSE (MVP perfil/CV/settings)
  web/      # Dashboard React (MVP perfil/CV/settings)
  worker/   # Worker base
packages/
  core/     # Extração/parser de currículo (determinístico)
  db/       # Prisma schema/migrations/seed
  shared/   # Enums, DTOs, schemas zod, erros, logger
infra/      # docker-compose.yml + .env.example
.specs/     # Contratos
.decisions/ # ADRs
.research/  # Pesquisas de fontes
```

## Pré-requisitos

- Node.js >= 22
- npm
- Docker + Docker Compose

## Setup rápido (dev local)

```bash
npm install
cp infra/.env.example infra/.env   # ajuste localmente; não commite .env
# defina AUTOJOB_API_TOKEN (>=32 chars) e DATABASE_URL conforme infra/.env.example
docker compose -f infra/docker-compose.yml up -d
npm run -w packages/db db:generate
npm run -w packages/db db:migrate:dev
npm run build
npm test
```

## Rodando

```bash
# terminal 1
npm run dev -w apps/api   # default: 127.0.0.1:3000

# terminal 2
# crie apps/web/.env.local com VITE_API_TOKEN=<mesmo token da API>
npm run dev -w apps/web   # proxy /api -> http://127.0.0.1:3000
```

## API MVP (Fase 1)

- `GET /api/v1/health` (sem auth)
- `GET/PUT /api/v1/settings`
- `POST /api/v1/resumes` (upload PDF/DOCX)
- `GET /api/v1/resumes` / `GET /api/v1/resumes/current` / `GET /api/v1/resumes/:id`
- `PATCH /api/v1/resumes/:id/review`
- `POST /api/v1/resumes/:id/confirm`
- `GET /api/v1/events` (SSE, header auth)

Auth: `Authorization: Bearer <AUTOJOB_API_TOKEN>` ou `X-Api-Token` (query `?token` não é aceita).

## Testes

```bash
npm test
npm run build
```

## Segurança e privacidade

- Não commitar `.env`, tokens, sessões, dumps, ou currículos reais.
- `CurriculoLucasMoura.pdf` (local) é pessoal e deve permanecer fora do git.
- Logs não devem conter conteúdo de CV, tokens ou dados sensíveis.

## Documentação

- `PROJECT.md` — visão e estado
- `ARCHITECTURE.md` — arquitetura e ADRs
- `ROADMAP.md` — fases
- `TASKS.md` — backlog/estado
- `.specs/` e `.decisions/` — contratos e decisões
