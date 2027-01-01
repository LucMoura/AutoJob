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
- Fase: **Fases 1-4 MVP implementadas; Fase 5/6 parcial (MVP funcional local)**.
- Monorepo npm workspaces + TS strict ESM + Vitest (`apps/api`, `apps/web`, `apps/worker`, `packages/core`, `packages/db`, `packages/shared`, `infra/`).
- Git `main` local (sem remote configurado). Histórico recente inclui discovery/matching/apply/dashboard/docker (ver `git log`).
- ADRs aceitas: ADR-0001..0005. Specs v1.1.0 em `.specs/`.
- Implementado (determinístico, sem IA/LLM):
  - `packages/shared`: enums/DTOs/AppError/schemas zod/settings/review/links/logger + tipos de matching/tailoring/automation.
  - `packages/core`: resume (extração PDF/DOCX, parser PT/EN/ES, anti-invenção IC-1), matching (taxonomia, extração requisitos, scoring 0-100/explicação), tailoring (planner/hash/template classic DOCX + PDF runner injetável).
  - `packages/db`: Prisma schema + migrations (`0001_init`, `0002_resume_review`) + seed + repos/jobs.
  - `packages/automation`: JobSourceAdapter (Gupy/IEL-DF/Programathor) + Apply framework Playwright + adapters local/generic-assisted/gupy-assisted.
  - `apps/api`: auth local header-only, storage local, CV upload/parse/review/confirm, settings, jobs/sources discover, job-analysis, tailored-resumes, applications/evidência/confirm/fail, platform-sessions + control pause/resume, task_runs, health/SSE.
  - `apps/worker`: BullMQ discovery (repeatable scheduler + handler + task_run lifecycle/recovery) + controle pause/kill-switch.
  - `apps/web`: dashboard (Resume/Settings/Jobs/TaskRuns/Applications/Control) com Vite+React+TS+Tailwind.
  - `infra/`: docker-compose postgres+redis+api+worker+web (MVP).
- Validação local (2027-01-01): `npm run build` OK, `npm run test` OK, `npm run lint` OK (0 erros; warnings `any` pendentes), `npm run format:check` OK.
- Pendências/risco conhecido:
  - E2E browser real (Playwright smoke UI) ainda pendente (T-0025 parcial).
  - Integração worker real ponta-a-ponta de apply/applications e task_run completo para filas além de discovery.
  - Cobertura de testes adicionais/ACs e endurecimento de casos de borda (warnings lint `any`).
  - T-0019 bump vitest (dev-only) pendente.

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
