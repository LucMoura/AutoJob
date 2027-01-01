# Roadmap — AutoJob

## Fase 0 — Bootstrap (concluída)
- [x] Inspeção do ambiente (OpenCode, Node/Docker/Git)
- [x] Estrutura de agentes OpenCode (`.opencode/agents`, `opencode.jsonc`)
- [x] Documentação base (PROJECT/ARCHITECTURE/ROADMAP/TASKS/AGENTS)
- [x] Validar invocação/delegação dos agentes
- [x] Inicializar Git + `.gitignore` + commit inicial (`f0eceaa`)
- [x] ADRs iniciais (ADR-0001..0005)
- [x] Pesquisa de fontes BR (`.research/R-0001`) e internacionais (`.research/R-0002`)
- [x] Contratos/specs v1.1.0 (resume/matching/automation/shared/db/api-profile/ui-profile)

## Fase 1 — Currículo (em andamento)
- [x] Monorepo/bootstrap técnico (TS, lint, test, packages)
- [x] Schema DB inicial + migrations (`0001_init`, `0002_resume_review`)
- [x] Importação PDF/DOCX e extração de texto
- [x] Parser/estruturação do CV + revisão manual (API/UI MVP)
- [ ] Tailoring determinístico + geração DOCX/PDF (T-0017)
- [ ] Validação anti-invenção + testes dedicados (T-0018)
- [ ] Integração E2E com Postgres real / cobertura AC completa

## Fase 2 — Busca (MVP concluída)
- [x] Framework de JobSourceAdapter
- [x] Fonte #1: Gupy (JSON público; fallback SSR + health monitor)
- [x] Fonte #2: IEL-DF (SSR público)
- [x] Fonte #3: Programathor (SSR + sitemap)
- [x] Normalização + dedupe (incluindo cross-source) + persistência
- [x] Scheduler/worker BullMQ (discovery repeatable)
- [ ] (Fase posterior) GeekHunter, vagas.com; CIEE/Nube/Remotar como assistido/manual

## Fase 3 — Compatibilidade (MVP concluída)
- [x] Taxonomia/sinônimos
- [x] Extração de requisitos por regras
- [x] Scoring 0–100 + explicação + bloqueadores
- [x] Configuração de score mínimo

## Fase 4 — Candidaturas (MVP parcial)
- [x] Framework ApplyAdapter + Playwright
- [x] Fluxo assistido de login/sessão (API/control/worker gate)
- [x] Adaptador de formulário de teste local (prova e2e)
- [x] 1 plataforma real suportada (conservadora, assistida: Gupy/generic)
- [x] Evidência de confirmação (API + modelo)
- [ ] Integração worker ponta-a-ponta de apply (orquestração completa)

## Fase 5 — Autonomia (parcial)
- [x] Filas/retries/backoff/concurrency para discovery (MVP)
- [x] Recuperação de stuck tasks / task_run lifecycle (discovery, parcial)
- [x] Kill switch / pause-resume de apply / limites básicos
- [x] Docker Compose completo (MVP)
- [ ] Task_run/wiring completo para apply/maintenance + observabilidade total

## Fase 6 — Dashboard (MVP parcial)
- [x] Indicadores/listas básicas (jobs, task runs, applications)
- [ ] Atividade em tempo real (SSE/UI)
- [x] Configurações e controle (pausar/retomar/kill switch)
- [x] Histórico de candidaturas com evidência (MVP)

## Critérios de conclusão (projeto)
1. Importar currículo real
2. Extrair/estruturar dados
3. Encontrar oportunidades reais
4. Calcular compatibilidade
5. Criar versão personalizada do currículo
6. Acessar plataforma suportada
7. Preencher formulário de teste
8. Anexar currículo correto
9. Enviar candidatura autorizada
10. Registrar confirmação
11. Continuar em segundo plano
12. Recuperar após reinicialização
