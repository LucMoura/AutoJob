# Arquitetura — AutoJob

## Princípios
- Sem IA/LLM no runtime. Determinístico e auditável.
- Separação por módulos: ingestão CV, discovery, matching, tailoring, aplicação, orquestração worker, UI.
- Execução em segundo plano independente (worker) — não depende de aba de navegador.
- Rastreabilidade total: vaga ↔ análise ↔ currículo gerado ↔ candidatura ↔ logs/evidência.
- Falha segura: pausar em CAPTCHA/MFA/campo desconhecido/DOM inesperado.

## Componentes (alvo)

### apps/web (React + TS + Tailwind)
Dashboard: indicadores, atividade em tempo real, vagas, currículos, candidaturas, configurações, perfil.

### apps/api (Express + TS)
REST para CRUD/configuração/operação; SSE/WebSocket para eventos em tempo real; autenticação local do painel.

### apps/worker (Node + TS)
Scheduler + consumidores BullMQ. Filas: `discover`, `analyze`, `tailor`, `apply`, `maintenance`.
Responsável por retries/backoff, concorrência, heartbeats, recuperação.

### packages/core
- `resume/`: parsing PDF/DOCX, normalização, validação anti-invenção, seleção/reordenação, templates.
- `matching/`: taxonomia/sinônimos, extração de requisitos por regras, scoring 0–100, explicação.
- `domain/`: entidades, regras de status, dedupe.

### packages/db (PostgreSQL)
Migrations, repositórios, constraints/índices. Entidades principais: profile, resume_original, skills/experiences/education/projects/certifications/languages, job_source, job, job_analysis, tailored_resume, application, application_event/automation_log, task_run, settings, platform_session.

### packages/automation
- `sources/`: adaptadores de descoberta por fonte (`JobSourceAdapter`).
- `apply/`: adaptadores Playwright por plataforma (`ApplyAdapter`).
- Sessão persistente por plataforma; evidência de confirmação.

### packages/shared
Tipos/DTOs/enums/schemas zod, constantes, utilitários puros.

## Contratos iniciais (a detalhar em .specs/)
### JobSourceAdapter
- `id`, `name`, `supportsDiscovery`, `supportsApply`
- `discover(criteria): Promise<RawJob[]>`
- `normalize(raw): NormalizedJob`

### ApplyAdapter
- `canHandle(url): boolean`
- `start(context): Promise<void>`
- `detectState(): 'login'|'captcha'|'mfa'|'form'|'closed'|'unknown'`
- `fill(profile, answers): Promise<void>`
- `attachResume(filePath): Promise<void>`
- `validate(): Promise<ValidationResult>`
- `submit(): Promise<void>`
- `confirm(): Promise<ConfirmationResult>` (obrigatório para status "enviada")

### Resume/CV
- `ParsedResume` (estruturado, com campos de confiança para revisão)
- `TailoringPlan` (seleções/reordenação baseada em dados existentes)
- `IntegrityCheck` (garante ausência de dados inventados)

## Fluxos principais
1. Importar CV → extrair → estruturar → revisar/editar → salvar original.
2. Discovery agendado → normalizar → dedupe → salvar vagas.
3. Analisar vaga → score/explicação/bloqueadores.
4. Gerar CV personalizado (se elegível/configurado) → validar integridade → salvar PDF/DOCX.
5. Candidatura (manual/aprovação/auto) → Playwright → confirmar → registrar evidência.
6. Dashboard consome API/eventos.

## Segurança
- Segredos via env/secret manager local; nunca em texto puro no DB.
- Criptografia para credenciais/sessões sensíveis.
- `.gitignore` bloqueia .env, storage, sessões, documentos reais.
- Logs sem dados pessoais sensíveis.

## Decisões pendentes
- ORM: Prisma ou Knex (default sugerido: Prisma).
- Primeira plataforma real para prova de candidatura.
- Ordem das fontes de busca no MVP.
- Idioma da UI (assumido PT-BR).

(Detalhar em ADRs na pasta `.decisions/`.)
