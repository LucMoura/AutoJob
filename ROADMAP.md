# Roadmap — AutoJob

## Fase 0 — Bootstrap (em andamento)
- [x] Inspeção do ambiente (OpenCode v2.6.7, Node/Docker/Git presentes)
- [x] Estrutura de agentes OpenCode (`.opencode/agents`, `opencode.jsonc`)
- [x] Documentação base (PROJECT/ARCHITECTURE/ROADMAP/TASKS/AGENTS)
- [x] Validar invocação/delegação dos agentes no OpenCode (3 subagentes em paralelo, formato ok)
- [x] Inicializar Git + `.gitignore` + commit inicial (via GIT-MANAGER, autorizado) — commit `f0eceaa` na branch `main`
- [x] ADRs iniciais (stack/ORM/estrutura) — ADR-0001..0004 aceitas
- [x] Pesquisa de viabilidade de fontes (T-0009) — MVP: Gupy → IEL-DF → Programathor; apply assistido
- [x] Contratos de módulo em `.specs/` (T-0007) — 5 specs criadas; auditoria independente em andamento

## Fase 1 — Currículo
- [ ] Monorepo/bootstrap técnico (TS, lint, test, packages)
- [ ] Schema DB inicial + migrations
- [ ] Importação PDF/DOCX e extração de texto
- [ ] Parser/estruturação do CV + revisão manual (API/UI)
- [ ] Template ATS + geração de CV personalizado por vaga
- [ ] Validação anti-invenção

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
