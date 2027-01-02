# Tasks — AutoJob

## Convenções
- Status: `TODO` | `DOING` | `BLOCKED` | `REVIEW` | `DONE`
- Prioridade: `P0` crítica, `P1` alta, `P2` média
- Toda tarefa relevante passa por: implementação → QA → AUDITOR → GIT-MANAGER (commit) → DONE.

## Fase 0 — Bootstrap

| ID | Status | Pri | Dono | Tarefa | Dependência | Aceite |
|---|---|---:|---|---|---|---|
| T-0001 | DONE | P0 | orchestrator | Inspecionar ambiente e versão OpenCode | - | Versões registradas |
| T-0002 | DONE | P0 | orchestrator | Criar config OpenCode + agentes | T-0001 | `opencode.jsonc` + 12 agentes em `.opencode/agents/` |
| T-0003 | DONE | P0 | orchestrator | Criar documentação base persistente | T-0001 | PROJECT/ARCHITECTURE/ROADMAP/TASKS/AGENTS + pastas .specs/.research/.tasks/.decisions |
| T-0004 | DONE | P0 | orchestrator | Validar invocação/delegação/paralelismo dos agentes | T-0002 | Evidência: 3 subagentes invocados em paralelo (`architect` ses_d42237e4..., `git-manager` ses_d42237e4..., `auditor` ses_d4223588...) com respostas no formato padrão; auditor confirmou modo read-only |
| T-0005 | DONE | P0 | git-manager | Inicializar Git, validar .gitignore, commit inicial bootstrap | T-0003,T-0004 | Repo git `main`; commit `f0eceaa` (chore(repo): bootstrap inicial do projeto AutoJob); staging seletivo; sem push; sem sensíveis |
| T-0006 | DONE | P1 | architect | ADRs iniciais (monorepo, ORM, filas, estrutura) | T-0003 | ADR-0001..0004 criadas e aceitas em `.decisions/` (npm workspaces, Prisma+Postgres16, BullMQ+Redis, Vitest/PlaywrightTest, pino, AppError) |
| T-0007 | DONE | P1 | architect | Especificar contratos (CV, JobSource, ApplyAdapter, status) | T-0006 | 5 specs em `.specs/` aprovadas (reauditoria T-0007b: APROVADA) |
| T-0007b | DONE | P0 | architect | Corrigir bloqueantes das specs (A1-A4,M1,M2) | T-0007 | Bloqueantes A1-A4,M1,M2 resolvidos; reauditoria APROVADA (ses_d4206745...) |
| T-0008 | DONE | P1 | database | Schema inicial Postgres/Prisma (`0001_init`) | T-0007 | Commit `ae88c10`. QA/AUDITOR ok após correção B1. Pendências não-bloqueantes: M1 shared enums, depreciação prisma config. |
| T-0009 | DONE | P1 | scraper | Pesquisa de viabilidade de fontes BR (ranking MVP) | - | `.research/R-0001-fontes-viaveis-mvp.md`: TOP3 MVP = Gupy → IEL-DF → Programathor; LinkedIn/Indeed/Glassdoor fora de automação; apply majoritariamente assistido |
| T-0012 | DONE | P1 | scraper | Pesquisa de viabilidade de fontes INTERNACIONAIS (remoto) | - | `.research/R-0002-fontes-internacionais-remoto.md`: TOP5 = Himalayas API → ATS públicos (Greenhouse/Lever/Ashby) → WWR RSS → RemoteOK API → EU Remote Jobs; Wellfound/Arc/Turing/LinkedIn/Indeed/Glassdoor assistido/deep-link; Turing/Remote.co bloqueados |

## Backlog Fase 1 (a detalhar)
- [x] T-0010 Bootstrap técnico monorepo — **DONE** (QA+AUDITOR aprovados). Commit `b4a4eaa` (`chore(repo): bootstrap monorepo e base de planejamento`), sem `.specs/`, sem currículo, sem push. Ver `.tasks/T-0010-bootstrap-monorepo.md`.
- [x] T-0011 Infra Docker Compose (postgres, redis) — entregue em T-0010 (`infra/docker-compose.yml` válido; Postgres16+Redis7 com healthchecks)
- [x] T-0013 `packages/core/resume` extração PDF/DOCX — **DONE** (commit `9e3d27d`; build+21 testes; fixture sintética; teste real-PDF estrutural skipável)
- [x] T-0014 Parser/normalização de CV — **DONE** (commit `d508c84`; QA 3ª rodada APROVADO; AUDITOR APROVADO COM RESSALVAS (M1/M2 tipos CV no shared pendentes nos PRs da spec v1.1.0; M3 cobertura ≥90% não medida — `@vitest/coverage-v8` ausente; L1-L6 menores); 176 testes +2 skip (178 com PDF local via env))
- [x] T-0021 `packages/shared` enums/schemas/AppError/canTransition — **DONE** (commit `9e3d27d`; build+33 testes)
- [x] T-0022 `packages/shared` aditivo (PR-1/PR-2): tipos CV + schemas revisão/SettingsInput/HealthDto/links/logger subpath + constantes/erros — **DONE** (commit `ce78ead`)
- [x] T-0023 `packages/core` re-export tipos CV do shared (PR-3) + alinhar parser/extração ao contrato — **DONE** (commit `ce78ead`)
- [x] T-0024 `packages/db` migration `0002_resume_review` + seed/sourceRefs/defaults (PR-4) — **DONE** (commit `ce78ead`; seed drift A3 corrigido em `734c5d5`)
- [x] T-0015 API perfil/CV + upload (PR-5, depende T-0022..T-0024) — **DONE** (commit `af7e5e5`; MVP; QA B-001..B-004 corrigidos; 18 testes mockados; pendente integração Postgres real)
- [x] T-0016 UI perfil/CV (PR-6, depende T-0022/T-0015 contrato) — **DONE** (commit `5aa1e73`; MVP web Vite+React+TS+Tailwind; testes reforçados; QA/security review ok com ressalvas; pendente E2E integrado com Postgres real)
- [x] T-0017 Tailoring determinístico + geração DOCX/PDF — **DONE** (core-only: shared tailoring types + core planner/hash + template classic@1.0.0 + render DOCX + convert PDF runner injetável + integrity IC-1; QA+AUDITOR; fix TP-1 órfãos aplicado). Sem API/worker/UI de tailoring (depende de match Fase 3/decisão de produto).
- [x] T-0018 Validação anti-invenção + testes — **DONE** (hardening IC-1: detecção estrutural de conteúdo extra + contagem/assinatura de bullets; testes de mutação; QA+AUDITOR aprovados com ressalvas não bloqueantes)
- [x] T-0026 API de tailoring (POST/GET/download) — **DONE (MVP)** (contrato architect; POST/GET/list/download; jobId obrigatório + job_analysis manual determinístico; DOCX primário + PDF por convenção; IC-1 gate; QA+AUDITOR aprovados com ressalvas: cobertura testes adicional, format/pdf metadata, POST 201 idempotente)
- [ ] T-0019 Bump `vitest` (3.x → 4/5) para resolver vulns dev-only (QA T-0010)
- [x] T-0025 E2E integração real Postgres/API/UI — **DONE** (2026-12-29 API+DB real; 2027-01-01 smoke browser Playwright local: 7 rotas `/,/resume,/settings,/jobs,/task-runs,/applications,/control` renderizaram OK com API+DB real e token; screenshot em /tmp/opencode/autojob-smoke/smoke.png; cleanup DB/processos). Ver `.tasks/T-0025-e2e-integracao-real.md`.
- [x] T-0020 `packages/db` migrations base (Prisma `0001_init`) — entregue como T-0008

## Backlog Fase 2 (Discovery)
- [x] T-0030 Framework JobSourceAdapter (tipos/contrato + normalize/dedupe utils + testes) — **DONE** (commit 7827beb; QA+AUDITOR aprovados)
- [x] T-0031 Adapter Gupy (discovery JSON público + fixtures + health/rate limit) — **DONE** (QA+AUDITOR; fix TZ determinístico aplicado; 29 testes). Commit pendente.
- [x] T-0032 Persistência de jobs + dedupe cross-source + API listagem básica — **DONE** (API jobs/sources discover + dedupe DD-1 + P2002 idempotência; QA+AUDITOR; 63 testes API).
- [x] T-0033 Worker/scheduler BullMQ para discovery — **DONE (MVP)** (BullMQ+Redis discover worker/handler; persistência extraída para packages/db; QA+AUDITOR aprovados com ressalvas: producer/scheduler repeatable e task_run wiring pendentes).
- [x] T-0034 Producer/scheduler repeatable discovery + shutdown timeout — **DONE** (Queue+repeatable jobId determinístico; shutdown timeout/force-exit; worker stalled/lock options; QA+AUDITOR com ressalva de shape da key documentável).
- [x] T-0035 Gupy fallback SSR + health monitor — **DONE** (healthCheck + fallback baseUrl/legado; testes).
- [x] T-0036 Adapter IEL-DF (SSR público) — **DONE** (QA aprovado, 46 testes automation)
- [x] T-0037 Adapter Programathor (SSR + sitemap) — **DONE** (QA aprovado, 62 testes automation)
- [x] T-0038 Hardening Fase 2 (cross-source grouping/observabilidade/task_run mínimo) — **DONE (MVP)** (registry API/worker com gupy+iel-df+programathor; scheduler 3 fontes; contentFingerprint exposto). task_run completo fica para fase posterior.

## Backlog Fase 3 (Matching)
- [x] T-0040 Taxonomia de skills + tipos/contratos de matching (core/shared) — **DONE**
- [x] T-0041 Extração determinística de requisitos por regras — **DONE**
- [x] T-0042 Matching contra perfil + scoring 0-100 + explicação/bloqueadores — **DONE**
- [x] T-0043 API de análise de vaga/config score mínimo + persistência job_analysis — **DONE** (POST/GET análise; usa settings.matching; persiste job_analysis; testes).

## Backlog Fase 4 (Candidaturas)
- [x] T-0050 Framework ApplyAdapter + base Playwright (sessão/evidência/detectState) — **DONE** (tipos+evidence+session+detectState; QA fix MFA; 81 testes automation).
- [x] T-0051 Fluxo assistido login/sessão (pause/resume) com API/worker — **DONE (MVP API+worker)** (platform-sessions upsert/list + control pause/resume apply + kill-switch; worker respeita killSwitch/pausedQueues).
- [x] T-0052 Adaptador de formulário de teste local (prova e2e) — **DONE** (adapter local+fixture; confirmação determinística; teste e2e skip-safe).
- [x] T-0053 1 plataforma real suportada (conservadora, assistida) — **DONE (MVP)** (generic-assisted + gupy-assisted; pausa em login/captcha/mfa; sem submit automático).
- [x] T-0054 Evidência de confirmação + integração ponta a ponta — **DONE (MVP)** (API applications create/list/confirm/fail + evidência/confirmation JSON; integração worker real completa pendente).

## Backlog Fase 5/6 (Parcial)
- [x] T-0060 Docker Compose completo (postgres+redis+api+worker+web) — **DONE (MVP)** (Dockerfiles + nginx proxy + compose config ok).
- [x] T-0061 Observabilidade/task_run completa + recuperação de stuck (parcial) — **DONE (MVP)** (API task_runs + worker start/heartbeat/finish discover + recovery de stuck no boot).
- [x] T-0062 Dashboard completo (Fase 6) — **DONE (slices)** (Jobs/TaskRuns + Applications/Controle/sessions/kill-switch; navegação).

## Registro
- 2026-12-28: Fase 0 iniciada. Ambiente verificado. Config de agentes e docs base criadas.
- 2026-12-28: T-0004 validado (architect/git-manager/auditor).
- 2026-12-28: T-0005 concluído: repo Git inicializado em `main`, commit `f0eceaa` (bootstrap) via GIT-MANAGER; árvore limpa; sem push.
- 2026-12-28: T-0006 concluído: ADR-0001..0004 aceitas (npm workspaces, Prisma+Postgres16, BullMQ+Redis, Vitest/PlaywrightTest, pino, AppError).
- 2026-12-28: T-0009 concluído: pesquisa de fontes BR (`.research/R-0001-fontes-viaveis-mvp.md`); TOP3 MVP: Gupy → IEL-DF → Programathor.
- 2026-12-28: T-0010 QA+AUDITOR APROVADOS (ressalvas: M1 .gitignore *.sql corrigido; T-0019 vitest bump pendente). Commit `b4a4eaa` autorizado e executado (sem `.specs/`, sem PDF).
- 2026-12-28: T-0012 concluído: pesquisa de fontes internacionais (`.research/R-0002-fontes-internacionais-remoto.md`); TOP5: Himalayas → ATS públicos (GH/Lever/Ashby) → WWR RSS → RemoteOK → EU Remote Jobs.
- 2026-12-28: T-0007 auditoria REPROVOU specs (A1-A4,M1,M2 bloqueantes). Correção delegada (T-0007b).
- 2026-12-28: T-0007b correções aplicadas e reauditoria APROVADA. T-0008 liberada.
- 2026-12-28: T-0008 implementado; QA apontou B1 (migration SQL contaminada) corrigido; auditor aprovou condicionalmente. Commit `ae88c10` autorizado e executado.
- 2026-12-28: Fase 1 iniciada (T-0013 extração PDF/DOCX em andamento; T-0021 shared types em andamento).
- 2026-12-28: T-0013/T-0021 implementados e validados localmente (build+test ok). Commit `9e3d27d` autorizado.
- 2026-12-28: Próximo: T-0014 parser/estruturação de CV (determinístico, anti-invenção).
- 2026-12-29: T-0014 concluído (3 rodadas QA + auditor APROVADO COM RESSALVAS). Commit `d508c84` autorizado e executado.
- 2026-12-29: Specs Fase 1 v1.1.0 (API/UI/ADR-0005 + emendas shared/core/db) re-auditadas pelo ORCHESTRATOR: APROVADO COM RESSALVAS (B1-B7/M1-M12/L1-L6 endereçados; PR-1..PR-6 pendentes de implementação). Specs commitadas `b7b6e55`.
- 2026-12-29: PR-1..PR-4 implementados (shared/core/db) commit `ce78ead`. PR-5 API MVP commit `af7e5e5`. PR-6 UI MVP commit `5aa1e73`.
- 2026-12-29: Revisão de segurança (RESSALVAS M1-M4/L1-L2): M3 docker ports loopback aplicado; L1 guard DOCX OOB aplicado. QA geral: build/test ok, lint/format gates restaurados (0 erros lint). Testes reforçados (API 48, Web 17). E2E Postgres real bloqueado por permissão no docker.sock.
- 2026-12-29: T-0025 tentada/executada parcialmente com Postgres real local (já disponível em 127.0.0.1:5432). Fluxo API+DB OK para PDF (upload/parse/get/list/current/confirm + settings round-trip + 409 em patch de confirmado). Achados: A1 prisma CLI quebrada (jiti/createJiti) => migrations via psql; A2 BUG bloqueante DOCX upload 500 `PARSED_RESUME_SHAPE_INVALID` (experience company/role vazios no parse do DOCX fixture); A3 seed drift de unique composto corrigido em `packages/db/prisma/seed.ts` (não commitado). UI build ok; smoke browser não executado. Ver `.tasks/T-0025-e2e-integracao-real.md`.
- 2026-12-29: T-0025 reexecutada após correções. A1 resolvido (override `c12.jiti@^2.4.2` no package.json; prisma migrate/generate/validate/CLI ok). A2 resolvido (parser `groupEntries`+guarda defensiva; DOCX upload 201 + confirm 200; PDF ok). QA APROVADO; AUDITOR APROVADO (ressalvas baixas/médias não bloqueantes). T-0025 marcada DONE (parcial UI browser).

## Higiene / Manutenção
- [x] T-0063 Higiene lint/format/build — **DONE** (2027-01-01): corrigidos 15 erros de lint (prefer-const/unused/escape/react-hooks-disable sem plugin) e formatados arquivos pendentes com Prettier. Validação: `npm run lint` (0 erros, 286 warnings `no-explicit-any`), `npm run format:check` OK, `npm run build` OK, `npm run test` OK (packages: 93+286+17+...; apps: 97 api, 35 web, 26 worker). Sem mudança funcional.
- [ ] T-0019 Bump `vitest` (3.x → 4/5) para resolver vulns dev-only (QA T-0010) — pendente (risco de quebra; tratar em PR isolado).

## Registro (continuação)
- 2027-01-01: Orquestrador retomou o projeto. Estado real auditado: Fases 2-4 MVP + Fase 5/6 parcial já implementadas (commits até `038ff68`). Higiene executada (lint/format) e validação completa verde. Próximos passos de maior valor: (1) smoke E2E browser T-0025, (2) integração worker ponta-a-ponta de apply com task_run/evidência, (3) wiring task_run completo para apply/maintenance, (4) reduzir warnings `any` em testes gradualmente, (5) bump vitest isolado.
- 2027-01-01: (1) T-0025 smoke browser UI concluído com Playwright headless local + API real + DB temp (rotas principais OK). (2) MVP ponta-a-ponta apply implementado: `apps/worker/src/apply.ts` (handler com kill-switch/pause, transições, evidência, adapters), wiring fila `apply` no worker (concorrência 1, sem retry), helpers genéricos de task_run, endpoint `POST /api/v1/applications/:id/run` (enqueue BullMQ quando `REDIS_URL` configurado). Validação: build/test/lint/format ok; worker 30 testes. Pendente: QA/AUDITOR desta entrega, commit, hardening/e2e assistido real e task_run completo para demais filas.
- 2027-01-01 (cont.): B1 corrigido (run exige transição válida para in_progress; handler guarda cedo). Endpoint `POST /applications/:id/approve` adicionado + UI (Aprovar/Executar). Eventos worker padronizados para `application.*`. Semântica task_run para skip ajustada + testes extras (worker 32). Commits: 1e614be, 3819898, 24d80b4, 0c2fe9c, ad1292d. Smoke Redis /run tentado (script artesanal ESM/CJS inconclusivo; job enfileirado no Redis confirmado; produto coberto por testes/build).
- 2027-01-02: E2E operacional Redis+BullMQ+worker+DB+handler+browser validado (smoke real, Playwright headless): job enfileirado, worker consumiu, task_run criado/finalizado, adapter test-local executou no browser, confirmação detectada e application transicionou `approved -> in_progress -> submitted` (task_run succeeded, eventos in_progress/state_detected/submitted). Execução anterior no mesmo smoke também comprovou caminho de falha com erro estruturado (`phone obrigatório`). Bug real corrigido: BullMQ jobId não pode conter ':' (`apply:${id}` -> `apply-${id}`) em API/worker/queues (dd07113).
