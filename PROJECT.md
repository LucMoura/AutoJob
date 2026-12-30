# AutoJob

## Visão
AutoJob é um sistema autônomo para busca contínua de vagas, análise de compatibilidade com o currículo do usuário, personalização determinística do currículo por vaga e execução de candidaturas (quando autorizado e tecnicamente permitido).

## Objetivo
Trabalhar continuamente para encontrar oportunidades, adaptar o currículo e realizar candidaturas reais, com rastreabilidade total.

## Restrições fundamentais
- **Sem IA/LLM no runtime do produto**: nenhuma API de modelo, nenhum agente inteligente em execução. Toda lógica é código convencional (regras, templates, dicionários, heurísticas).
- **Verdade do currículo**: nunca inventar experiência, skill, certificação, data ou dado pessoal. Personalização = selecionar/reordenar/destacar informações reais.
- **Automação legítima**: sem burlar CAPTCHA, MFA, anti-bot ou proteções. Pausar e pedir intervenção quando necessário.
- **Sem simulação**: candidatura "enviada" só com confirmação real da plataforma.

## Stack (planejada)
- Frontend: React + TypeScript + Tailwind
- Backend: Node.js + TypeScript + Express
- DB: PostgreSQL
- Fila/scheduler: BullMQ + Redis
- Automação: Playwright
- Documentos: pdfjs-dist/pdf-parse, mammoth, docx, LibreOffice (conversão PDF)
- Infra: Docker + Docker Compose

## Estrutura do repositório (alvo)
- `apps/web` — dashboard
- `apps/api` — API REST + eventos
- `apps/worker` — worker/scheduler background
- `packages/core` — parsing CV, matching, tailoring, regras
- `packages/db` — schema/migrations/repos
- `packages/automation` — adaptadores Playwright (discovery/apply)
- `packages/shared` — tipos/DTOs/constantes
- `infra/` — docker compose/env
- `.opencode/` — config e agentes de desenvolvimento
- `.specs/`, `.research/`, `.tasks/`, `.decisions/` — estado persistente

## Estado atual
- Fase: **Fase 1 (Currículo) em andamento (MVP vertical implementado)**.
- Monorepo npm workspaces + TS strict ESM + Vitest (`apps/api`, `apps/web`, `apps/worker`, `packages/core`, `packages/db`, `packages/shared`, `infra/`).
- Git `main` local (sem remote configurado). Commits relevantes: `f0eceaa` bootstrap, `b4a4eaa` T-0010, `db6c838` specs T-0007, `ae88c10` DB schema, `9e3d27d` shared/core extração, `d508c84` parser CV, `b7b6e55` specs v1.1.0, `ce78ead` PR-1..PR-4, `af7e5e5` API MVP.
- ADRs aceitas: ADR-0001..0005. Specs v1.1.0: shared/types+events, core-resume, core-matching, db-schema, automation-contracts, api-profile-resume, ui-profile-resume.
- Implementado (determinístico, sem IA/LLM):
  - `packages/shared`: enums/DTOs/AppError/schemas zod/settings/review/links/logger (subpath).
  - `packages/core/resume`: extração PDF/DOCX + parser PT/EN/ES com `SourceRef` literal, `PartialDate`, warnings/needsReview, anti-invenção.
  - `packages/db`: Prisma schema + migrations `0001_init` e `0002_resume_review` + seed determinístico.
  - `apps/api`: MVP auth header-only (token local), storage local seguro, upload/parse/revisão/confirmação de CV, settings, health, SSE (header-only). Testes unitários/HTTP com DB mockado.
  - `apps/web`: MVP Vite+React+TS+Tailwind (`/resume`, `/resume/:id`, `/settings`) consumindo API.
- Pendente/risco conhecido: integração E2E com Postgres real + cobertura completa dos ACs de API/UI; T-0016 commit pendente; automação/matching/discovery ainda não implementados.

## Como rodar (dev local)
Pré-requisitos: Node >= 22, npm, Docker (para Postgres/Redis).

```bash
npm install
npm run build
npm test
docker compose -f infra/docker-compose.yml up -d   # postgres/redis
# configurar .env local (ver infra/.env.example) e apps/web/.env.local (VITE_API_TOKEN)
npm run dev -w apps/api   # API (loopback por padrão)
npm run dev -w apps/web   # UI (proxy /api -> 127.0.0.1:3000)
```

Notas: API exige `AUTOJOB_API_TOKEN` (>=32 chars) e `DATABASE_URL`. Sem token real no repositório. Para aplicar migrations: `npm run -w packages/db db:migrate:dev` (ou `db:migrate:deploy`).
