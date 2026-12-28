# AGENTS — Equipe de Desenvolvimento (OpenCode)

> Os agentes abaixo são usados **apenas no desenvolvimento**. O produto AutoJob não usa IA/LLM/agentes em runtime.

## Equipe

| Agente | Modo | Responsabilidade principal |
|---|---|---|
| `orchestrator` | primary (default) | Coordenação, planejamento, delegação, integração final |
| `architect` | subagent | Arquitetura, contratos, ADRs |
| `backend` | subagent | API/serviços/regras de negócio |
| `frontend` | subagent | React/UI/dashboard |
| `scraper` | subagent | Descoberta de vagas, normalização, dedupe |
| `automation` | subagent | Playwright, candidatura, confirmação |
| `resume` | subagent | Parsing CV e personalização determinística |
| `database` | subagent | PostgreSQL, migrations, integridade |
| `qa` | subagent | Testes e validação |
| `security` | subagent | Segurança/privacidade/credenciais |
| `auditor` | subagent (read-only) | Auditoria independente |
| `git-manager` | subagent | Git, commits, branches, higiene de versionamento |

## Regras de orquestração
- ORCHESTRATOR é o único delegador (especialistas com `subagent` negado).
- Delegação inclui: objetivo, escopo de arquivos, contrato, aceite, testes, formato de reporte.
- Paralelismo apenas para tarefas independentes sem sobreposição de arquivos.
- Mudança estrutural => consultar ARCHITECT + ADR.
- Entrega relevante => QA => AUDITOR => correções => integração.
- GIT-MANAGER faz commits locais somente após validação/autorização.

## Formato de reporte padrão
- Objetivo / Status (feito|bloqueado|parcial)
- Arquivos modificados
- Alterações realizadas
- Dependências/contratos usados
- Testes executados (comando + resultado)
- Problemas encontrados / Riscos
- Pendências / Próximo passo sugerido

## Versionamento (GIT-MANAGER)
- Conventional Commits.
- Staging seletivo; nunca `git add .` indiscriminado.
- Nunca commitar `.env`, credenciais, currículos reais, documentos pessoais.
- Nunca push/force-push/reset hard sem autorização explícita.

## Configuração
- Config do projeto: `opencode.jsonc`
- Definições dos agentes: `.opencode/agents/*.md`
- Estado persistente: `PROJECT.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `TASKS.md`, `.tasks/`, `.decisions/`, `.specs/`, `.research/`

## Limitações conhecidas
- Subagentes têm contexto fresco; passar contexto/contratos na delegação.
- Sem lock automático de arquivos; evitar sobreposição por planejamento.
- Guardrails de shell não são sandbox perfeito; seguir política do prompt.
- Invocação/delegação deve ser testada após configuração (T-0004).
