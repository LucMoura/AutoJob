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
| T-0007 | REVIEW | P1 | architect | Especificar contratos (CV, JobSource, ApplyAdapter, status) | T-0006 | 5 specs criadas; **AUDITORIA REPROVOU** (bloqueantes A1-A4,M1,M2). Correções delegadas ao architect (T-0007b). |
| T-0007b | DOING | P0 | architect | Corrigir bloqueantes das specs (A1-A4,M1,M2) | T-0007 | Specs consistentes; auditoria reaprovada |
| T-0008 | BLOCKED | P1 | database | Rascunho de schema inicial Postgres/Prisma | T-0007b | Bloqueado até correção das specs |
| T-0009 | DONE | P1 | scraper | Pesquisa de viabilidade de fontes BR (ranking MVP) | - | `.research/R-0001-fontes-viaveis-mvp.md`: TOP3 MVP = Gupy → IEL-DF → Programathor; LinkedIn/Indeed/Glassdoor fora de automação; apply majoritariamente assistido |
| T-0012 | DONE | P1 | scraper | Pesquisa de viabilidade de fontes INTERNACIONAIS (remoto) | - | `.research/R-0002-fontes-internacionais-remoto.md`: TOP5 = Himalayas API → ATS públicos (Greenhouse/Lever/Ashby) → WWR RSS → RemoteOK API → EU Remote Jobs; Wellfound/Arc/Turing/LinkedIn/Indeed/Glassdoor assistido/deep-link; Turing/Remote.co bloqueados |

## Backlog Fase 1 (a detalhar)
- [ ] T-0010 Bootstrap técnico monorepo — **REVIEW (QA APROVADO; AUDITOR APROVADO com ressalvas)**; pronto para commit após autorização; ver `.tasks/T-0010-bootstrap-monorepo.md`
- [x] T-0011 Infra Docker Compose (postgres, redis) — entregue em T-0010 (`infra/docker-compose.yml` válido; Postgres16+Redis7 com healthchecks)
- [ ] T-0013 `packages/core/resume` extração PDF/DOCX (após specs/T-0008)
- [ ] T-0014 Parser/normalização de CV
- [ ] T-0015 API perfil/CV + upload
- [ ] T-0016 UI perfil/CV
- [ ] T-0017 Tailoring determinístico + geração DOCX/PDF
- [ ] T-0018 Validação anti-invenção + testes
- [ ] T-0019 Bump `vitest` (3.x → 4/5) para resolver vulns dev-only (QA T-0010)
- [ ] T-0020 `packages/db` migrations base (Prisma `0001_init`) — renomeado (era T-0012 backlog; ID conflitou com pesquisa internacional)

## Registro
- 2026-12-28: Fase 0 iniciada. Ambiente verificado. Config de agentes e docs base criadas.
- 2026-12-28: T-0004 validado (architect/git-manager/auditor).
- 2026-12-28: T-0005 concluído: repo Git inicializado em `main`, commit `f0eceaa` (bootstrap) via GIT-MANAGER; árvore limpa; sem push.
- 2026-12-28: T-0006 concluído: ADR-0001..0004 aceitas (npm workspaces, Prisma+Postgres16, BullMQ+Redis, Vitest/PlaywrightTest, pino, AppError).
- 2026-12-28: T-0009 concluído: pesquisa de fontes BR (`.research/R-0001-fontes-viaveis-mvp.md`); TOP3 MVP: Gupy → IEL-DF → Programathor.
- 2026-12-28: T-0010 QA+AUDITOR APROVADOS (ressalvas: M1 .gitignore *.sql corrigido; T-0019 vitest bump pendente). Commit pendente de autorização.
- 2026-12-28: T-0012 concluído: pesquisa de fontes internacionais (`.research/R-0002-fontes-internacionais-remoto.md`); TOP5: Himalayas → ATS públicos (GH/Lever/Ashby) → WWR RSS → RemoteOK → EU Remote Jobs.
- 2026-12-28: T-0007 auditoria REPROVOU specs (A1-A4,M1,M2 bloqueantes). Correção delegada (T-0007b).
