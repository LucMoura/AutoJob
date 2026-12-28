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
| T-0005 | TODO | P0 | git-manager | Inicializar Git, validar .gitignore, commit inicial bootstrap | T-0003,T-0004 | Repo git com commit inicial seguro |
| T-0006 | TODO | P1 | architect | ADRs iniciais (monorepo, ORM, filas, estrutura) | T-0003 | ADRs em `.decisions/` |
| T-0007 | TODO | P1 | architect | Especificar contratos (CV, JobSource, ApplyAdapter, status) | T-0006 | Specs em `.specs/` |
| T-0008 | TODO | P1 | database | Rascunho de schema inicial Postgres | T-0007 | Spec/migration draft revisável |

## Backlog Fase 1 (a detalhar)
- [ ] T-0010 Bootstrap técnico monorepo (package.json/workspaces, TS, eslint, vitest)
- [ ] T-0011 Infra Docker Compose (postgres, redis)
- [ ] T-0012 `packages/db` migrations base
- [ ] T-0013 `packages/core/resume` extração PDF/DOCX
- [ ] T-0014 Parser/normalização de CV
- [ ] T-0015 API perfil/CV + upload
- [ ] T-0016 UI perfil/CV
- [ ] T-0017 Tailoring determinístico + geração DOCX/PDF
- [ ] T-0018 Validação anti-invenção + testes

## Registro
- 2026-12-28: Fase 0 iniciada. Ambiente verificado. Config de agentes e docs base criadas.
