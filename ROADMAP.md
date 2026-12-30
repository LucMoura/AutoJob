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

## Fase 2 — Busca
- [ ] Framework de JobSourceAdapter
- [ ] Fonte #1: Gupy (JSON público; fallback SSR + health monitor)
- [ ] Fonte #2: IEL-DF (SSR público)
- [ ] Fonte #3: Programathor (SSR + sitemap)
- [ ] Normalização + dedupe (incluindo cross-source) + persistência
- [ ] Scheduler/worker BullMQ
- [ ] (Fase posterior) GeekHunter, vagas.com; CIEE/Nube/Remotar como assistido/manual

## Fase 3 — Compatibilidade
- [ ] Taxonomia/sinônimos
- [ ] Extração de requisitos por regras
- [ ] Scoring 0–100 + explicação + bloqueadores
- [ ] Configuração de score mínimo

## Fase 4 — Candidaturas
- [ ] Framework ApplyAdapter + Playwright
- [ ] Fluxo assistido de login/sessão
- [ ] Adaptador de formulário de teste local (prova e2e)
- [ ] 1 plataforma real suportada (conservadora)
- [ ] Evidência de confirmação

## Fase 5 — Autonomia
- [ ] Filas completas + retries/backoff + concorrência
- [ ] Recuperação de stuck tasks / retomada pós-restart
- [ ] Kill switch / limites / modo aprovação
- [ ] Docker Compose completo

## Fase 6 — Dashboard
- [ ] Indicadores e listas
- [ ] Atividade em tempo real
- [ ] Configurações e controle (pausar/retomar)
- [ ] Histórico de candidaturas com evidência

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
