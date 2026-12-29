# SPEC-shared-types-and-events — DTOs, enums, eventos em tempo real, catálogo de erros

- **Spec-Version:** 1.1.0 (emenda pós-auditoria da Fase 1)
- **Status:** Aprovada (base para Fase 1)
- **Owner:** architect
- **Módulo:** `packages/shared` (consumido por **todos** os workspaces — ADR-0001)
- **Depende de:** ADR-0001 (camadas), ADR-0003 (filas/kill switch), ADR-0004 (`AppError`, pino), **ADR-0005** (auth/storage/rascunho)
- **Fonte da verdade:** schemas **zod** em `packages/shared/src/` (arquivos flat; ver layout); tipos TS exportados via `z.infer` quando derivados de schema e declarados explicitamente quando contratos de DTO/evento. Nunca duplicar interface à mão. Enums runtime = objetos `as const` + union type (sem TS `enum`).

**Nota de emenda (v1.1.0, 2026-12-28):** resolve a auditoria da Fase 1 (B1–B7, M1–M12, L1–L6). Mudanças aditivas/documentais: §1 `Actor` permanece **sem** `'api'` (B1); §3 adiciona `HealthDto`/`SettingsInput` e referencia `ResumeReviewDto` (definido em `review.ts`) e nota de `ResumeOriginalDto.fileName`; §4 auth de SSE header-only e semântica de `actor`/`since`; §5 separa `SettingsInputSchema` (escrita, estrita, sem defaults) de `SettingsSchema` (leitura/legado) e `CONFIG_INVALID` vs `VALIDATION_ERROR` (B2/B3); §6 adiciona `RESUME_FILE_TOO_LARGE` (413) e atualiza descrições de `VALIDATION_ERROR`/`CONFIG_INVALID`/`UNAUTHORIZED`; §7 `logger.ts` em subpath `@autojob/shared/logger`; §8 versionamento. Mapa completo em `SPEC-api-profile-resume` §12.

**Layout atual (flat) + adições v1.1.0:**
```
packages/shared/src/
├── enums.ts        # enums runtime (`as const`) + union types
├── schemas.ts      # zod de enums/settings/envelopes + SettingsInputSchema, HealthDtoSchema (novos, PR-1)
├── types.ts        # DTOs/eventos + HealthDto (novo, PR-1)
├── resume.ts       # (novo, PR-1) tipos do CV movidos de @autojob/core + schemas zod (ParsedResume, PartialDate, SourceRef, ...)
├── links.ts        # (novo, PR-1) normalização determinística de links de perfil (B7)
├── review.ts       # (novo, PR-1) schemas/tipos de revisão (ResumeReviewState, operações, DTO, drafts)
├── errors.ts       # AppError + subclasses (ADR-0004 §5) + ErrorCode.RESUME_FILE_TOO_LARGE (PR-1)
├── constants.ts    # SCHEMA_VERSION + constantes fixas da Fase 1 (PR-1)
├── transitions.ts  # canTransition (ApplicationStatus)
├── logger.ts       # (novo, PR-2) wrapper pino com redaction — exportado SÓ via subpath @autojob/shared/logger
└── index.ts        # barrel (browser-safe; NÃO exporta logger/pino)
```
- `package.json#exports` deve expor `"."` (barrel) e `"./logger"` (subpath Node-only, PR-2). Nenhum arquivo do barrel raiz pode importar `pino`/`@autojob/core`/módulos Node-only (o bundle web importa `@autojob/shared`).

---

## 1. Enums compartilhados (catálogo único)

Valores em `snake_case`/`lowercase` estáveis (persistidos no Postgres — SPEC-db espelha estes nomes em enums Prisma `PascalCase`).

```ts
// Fila/worker (ADR-0003)
type QueueName = 'discover' | 'analyze' | 'tailor' | 'apply' | 'maintenance';
type TaskRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'paused' | 'cancelled';

// Vagas
type JobStatus = 'discovered' | 'analyzed' | 'applied' | 'closed' | 'stale' | 'archived';
type WorkMode = 'remote' | 'hybrid' | 'onsite' | 'unknown';
type SeniorityLevel = 'intern' | 'junior' | 'mid' | 'senior' | 'lead' | 'unknown';
type ContractType = 'clt' | 'pj' | 'contract' | 'temporary' | 'internship' | 'unknown';

// Matching (SPEC-core-matching)
type EligibilityDecision = 'eligible' | 'review' | 'not_eligible';
type RequirementCategory = 'skill' | 'experience_years' | 'education' | 'certification'
  | 'language' | 'location' | 'work_mode' | 'authorization' | 'other';
type RequirementLevel = 'required' | 'preferred';
type MatchState = 'matched' | 'partial' | 'missing' | 'unknown';

// Currículo (SPEC-core-resume)
type ResumeOriginalStatus = 'parsing' | 'parsed' | 'needs_review' | 'confirmed' | 'failed';
type TailoredResumeStatus = 'planned' | 'rendered' | 'validated' | 'failed' | 'archived';
type Confidence = 'high' | 'medium' | 'low';
type DatePrecision = 'day' | 'month' | 'year';
type SkillLevel = 'basic' | 'intermediate' | 'advanced' | 'expert';
type LanguageProficiency = 'basic' | 'intermediate' | 'advanced' | 'fluent' | 'native' | 'unknown';

// Automação (SPEC-automation)
type ApplyState = 'login' | 'captcha' | 'mfa' | 'form' | 'closed' | 'unknown';
type EvidenceType = 'screenshot' | 'html' | 'text' | 'url';
type PlatformSessionStatus = 'unknown' | 'valid' | 'expired' | 'locked' | 'error';

// Candidatura
type ApplicationStatus = 'draft' | 'pending_approval' | 'approved' | 'in_progress'
  | 'paused' | 'submitted' | 'failed' | 'cancelled';
type ApplicationMode = 'manual' | 'approved' | 'auto';
type Actor = 'user' | 'system' | 'worker' | 'automation';

// Fontes / arquivos / logs / currículo (catálogo único — espelhado no DB)
type JobSourceKind = 'scraper' | 'api' | 'rss';
type ResumeFormat = 'pdf' | 'docx';
type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type ResumeSection =
  | 'contact' | 'summary' | 'skills' | 'experience' | 'education'
  | 'certification' | 'language' | 'project' | 'other';
```

**Regra EN-1:** adicionar valor a enum = mudança aditiva (minor). Remover/renomear valor = breaking (major + ADR + migration de dados).

**Nota B1 (v1.1.0):** `Actor` **não** ganha valor `'api'`. Origem de requisição HTTP não é ator: eventos disparados por requisição autenticada do usuário usam `actor: 'user'`; eventos internos sem requisição usam `actor: 'system'`; workers/automação usam `'worker'`/`'automation'` quando existirem (Fase 1 não tem). Eventos SSE da Fase 1 (`resume.imported`, `resume.parse_failed`, `settings.updated`, `system.kill_switch`) usam `'user'`.

---

## 2. Máquina de estados de `ApplicationStatus`

```
draft ──→ pending_approval ──→ approved ──→ in_progress ──→ submitted  (terminal)
  │             │                  │             │  │
  │             │                  │             │  ├──→ paused ──→ in_progress (retomada manual)
  │             │                  │             │  │        └────→ failed | cancelled
  │             │                  │             │  └──→ failed ──→ pending_approval (reanálise humana)
  │             │                  │             │                └→ cancelled (terminal)
  └─────────────┴──────────────────┴─────────────┴──→ cancelled ──→ pending_approval (reativação)
```

Tabela de transições permitidas (fonte da verdade para `packages/core/domain`):

| De | Para | Gatilho |
|---|---|---|
| `draft` | `pending_approval`, `cancelled` | usuário monta candidatura |
| `pending_approval` | `approved`, `cancelled` | aprovação (usuário) ou modo `auto` (settings) |
| `approved` | `in_progress`, `cancelled` | worker `apply` inicia (enqueue ⇒ approved; início ⇒ in_progress) |
| `in_progress` | `submitted` | **somente** com `ConfirmationResult.confirmed=true` + evidência (SPEC-automation CF-1/2) |
| `in_progress` | `paused` | captcha/mfa/login/DOM inesperado/kill switch |
| `in_progress` | `failed` | erro não-pausável (job closed, validação, submit não confirmado) |
| `in_progress` | `cancelled` | usuário cancela durante execução (worker aborta com segurança) |
| `paused` | `in_progress`, `failed`, `cancelled` | retomada manual / desistência |
| `failed` | `pending_approval`, `cancelled` | decisão humana de re-tentar (novo task_run; fila `apply` nunca re-tenta sozinha) |
| `cancelled` | `pending_approval` | reativação (mesma linha — unique (job_id, profile_id), SPEC-db) |

- ST-1: transição fora da tabela ⇒ erro `CONFLICT` (code `APPLICATION_INVALID_TRANSITION`, details `{from,to}`).
- ST-2: **toda** transição grava `application_event` (append-only) + emite evento SSE (§4).
- ST-3: `submitted` e (`cancelled` sem reativação) são terminais na prática; `submitted` nunca regride (retirada externa é registrada como evento informativo, extensão futura).
- ST-4: `mode='auto'` só pode levar `pending_approval→approved` se `eligibility='eligible'` (SPEC-core-matching EL-2) e limites de `settings.apply` respeitados.

---

## 3. DTOs de API (restrita projeção; sem dados sensíveis)

```ts
interface JobDto {
  id: string; status: JobStatus; title: string; company: string;
  urlCanonical: string; location?: string; workMode: WorkMode;
  seniorityLevel?: SeniorityLevel; contractType?: ContractType;
  postedAt?: string; firstSeenAt: string; lastSeenAt: string;
  source: { id: string; name: string };
  latestAnalysis?: JobAnalysisDto;
  application?: ApplicationDto;        // quando existe
}

interface JobAnalysisDto {
  id: string; jobId: string; score: number; eligibility: EligibilityDecision;
  breakdown: ScoreBreakdown;           // SPEC-core-matching §5.2
  matched: string[]; partial: string[]; missing: string[];
  blockers: Blocker[]; explanation: string;
  matcherVersion: string; computedAt: string;
}

interface ApplicationDto {
  id: string; jobId: string; tailoredResumeId: string;
  status: ApplicationStatus; mode: ApplicationMode;
  pausedReason?: string; failReason?: string;
  submittedAt?: string; confirmedAt?: string;
  confirmation?: ConfirmationResult;   // SPEC-automation §4 (paths de evidência, sem conteúdo inline)
  createdAt: string; updatedAt: string;
  lastEvents: ApplicationEventDto[];   // últimas N (paginado à parte)
}

interface ApplicationEventDto {
  id: string; type: string; fromStatus?: ApplicationStatus; toStatus?: ApplicationStatus;
  actor: Actor; payload?: Record<string, unknown>; createdAt: string;
}

interface ResumeOriginalDto {
  id: string; status: ResumeOriginalStatus; fileName: string; mimeType: string;
  parsedAt?: string; warningsCount: number; createdAt: string;
}

interface TailoredResumeDto {
  id: string; jobId: string; resumeOriginalId: string;
  status: TailoredResumeStatus; format: 'pdf' | 'docx';
  templateId: string; templateVersion: string; planHash: string;
  integrityOk: boolean; downloadUrl: string; createdAt: string;
}

interface TaskRunDto {
  id: string; queue: QueueName; status: TaskRunStatus; attemptSeq: number; attempts: number;
  progress?: number; jobId?: string; applicationId?: string; jobSourceId?: string;
  idempotencyKey: string;
  error?: { code: string; message: string; retryable: boolean };
  startedAt?: string; finishedAt?: string; lastHeartbeatAt?: string; createdAt: string;
}

// Idempotência de task_run (A2): idempotencyKey é determinística por "intenção de execução"
// (ex.: analyze:{jobId}, apply:{applicationId}). Primeira execução: attemptSeq=1.
// Dedupe de "já em fila/ativo" é feito no BullMQ via jobId estável da intenção.
// Re-tentativa explícita humana/manual (ex.: reanalisar/reaplicar após failed/cancelled)
// cria NOVA linha task_run com attemptSeq incrementado e novo BullMQ jobId derivado
// (`<idempotencyKey>:<attemptSeq>`), preservando histórico. NÃO reusa a linha anterior.
// Unique no DB: (queue, idempotency_key, attempt_seq) — permite re-tentativas legítimas
// sem permitir duplicata acidental da mesma intenção+tentativa.

// SettingsInput (novo, PR-1): contrato de ESCRITA (PUT /api/v1/settings), definido por
// SettingsInputSchema em schemas.ts — estrito, SEM defaults (todos os campos obrigatórios;
// ausente/extra/valor inválido ⇒ 400 VALIDATION_ERROR). Mesmos campos/tipos das chaves §5.
interface SettingsInput {
  killSwitch: boolean;
  discovery: { enabled: boolean; intervalMinutes: number };                 // int 5..1440
  matching: {
    weights: Record<MatchingWeightKey, number>;                             // 7 chaves fixas; soma 1
    eligibleThreshold: number; reviewThreshold: number;                     // int 0..100; review <= eligible
  };
  apply: { mode: ApplicationMode; dailyLimit: number; pausedQueues: QueueName[] }; // dailyLimit 1..200
  tailoring: {
    maxExperiences: number; maxBulletsPerExperience: number; maxSkillsListed: number;
    includeProjects: boolean; includeCertifications: boolean;
    orderExperiencesBy: 'recency' | 'relevance';
  };
}

interface SettingsDto extends SettingsInput {    // GET/PUT /api/v1/settings (mesmo shape JSON atual)
  updatedAt: string;
}

interface HealthDto {                            // GET /api/v1/health (PR-1; HealthDtoSchema)
  status: 'ok' | 'degraded';                     // 200 ok / 503 degraded — em AMBOS o corpo é { "data": HealthDto }
  version: string;
  db: 'ok' | 'error';
  timestamp: string;                             // ISO-8601 UTC
}

interface DashboardStatsDto {
  jobsByStatus: Record<JobStatus, number>;
  applicationsByStatus: Record<ApplicationStatus, number>;
  submittedLast7d: number; eligibleLast7d: number;
  pausedNow: number; killSwitch: boolean;
  lastDiscoveryAt?: string; queueStates: Record<QueueName, 'active' | 'paused'>;
}
```

**Notas §3 (v1.1.0):**
- **Revisão de CV (M1):** `ResumeReviewDto`, `ResumeReviewState`, `ReviewItem`, `ReviewProfile`, `ReviewOperation`, `ResumeDraftData` e seus schemas zod vivem em `packages/shared/src/review.ts` (PR-1) e não são duplicados aqui; contrato completo em `SPEC-api-profile-resume` §3.3/§3.4.
- **Tipos do CV (M1):** `ParsedResume`, `Parsed*`, `PartialDate`, `SourceRef`, `ParseWarning*`, `ParsedResumeSourceFile`, `ParseResumeInput`, `ParseResumeOptions`, `SkillDictionaryEntry`, `ResumeLanguage`, `ResumeMimeType` vivem em `packages/shared/src/resume.ts` (PR-1); `@autojob/core` re-exporta os mesmos nomes (PR-3). Schemas zod correspondentes (`SourceRefSchema`, `PartialDateSchema`, `ParsedResumeSchema`, …) em `resume.ts` (forward-compat com `.passthrough()` nos objetos; validação estrita é dos schemas de entrada de revisão).
- **`ResumeOriginalDto.fileName`:** basename canônico `<resumeOriginalId>.<ext>` derivado de `path.posix.basename(file_path)` (nunca o nome enviado no multipart).
- **`SettingsSchema` (existente, com defaults)** permanece para leitura/validação de valores persistidos/legado; **não** é usado no body de `PUT` (que usa `SettingsInputSchema`). Defaults são fonte única em `schemas.ts`: `DEFAULT_SETTINGS`, `DEFAULT_MATCHING_WEIGHTS`, `DEFAULT_TAILORING_CONFIG` (valores em §5 e `SPEC-api-profile-resume` §3.4).

### 3.1 Envelopes HTTP (api)

```ts
// Sucesso
{ "data": T }                        // ou lista paginada:
{ "data": T[], "meta": { "page": 1, "pageSize": 20, "total": 137 } }

// Erro (middleware único — ADR-0004 §5; nunca vazar stack)
{ "error": { "code": "APPLICATION_INVALID_TRANSITION", "message": "…", "details": { }, "requestId": "req_…" } }
```

Convenções REST: `/api/v1/...`; verbos padrão; filtros/paginação via query (`?status=submitted&page=2&pageSize=20`, `pageSize` máx 100).

---

## 4. Eventos em tempo real (SSE)

- Transporte: **SSE** (simples, unidirecional, suficiente para dashboard; WebSocket só via ADR futuro).
- Endpoint: `GET /api/v1/events` (autenticado; Fase 1 em `SPEC-api-profile-resume` §4.10). `Content-Type: text/event-stream`; `Cache-Control: no-cache, no-transform` (exceção ao `no-store` global); `X-Accel-Buffering: no`.
- **Autenticação (M7):** somente por **header** (`Authorization: Bearer` ou `X-Api-Token`). Token em query string (`?token=...`) é **proibido/ignorado** e nunca autentica. `EventSource` (que não envia headers) não é usado na Fase 1; a UI não consome SSE (usa REST/refetch); clientes usam `fetch` stream.
- **Replay (L5):** query opcional `since` (ULID `^[0-9A-HJKMNP-TV-Z]{26}$`; inválido ⇒ `400 VALIDATION_ERROR {reason:'INVALID_SINCE'}`; query desconhecida ⇒ 400). Header `Last-Event-ID` com ULID válido tem precedência sobre `since`; `Last-Event-ID` malformado é ignorado (fallback para `since`). Sem `since` não há snapshot. Buffer em memória (anel `SSE_BUFFER_SIZE=500`); sem histórico durável; entrega at-least-once/melhor-esforço.
- Wire format: `event: <type>` / `data: <ActivityEvent JSON>` (linha única) / `id: <eventId>` + linha vazia (suporta `Last-Event-ID`); heartbeat comentário `: ping` a cada 15s.
- Entrega: **at-least-once, melhor-esforço em tempo real**. Fonte durável: eventos de candidatura vêm de `application_event`; de tasks, de `task_run`. Buffer em memória (anel, 500 itens) + `since` para replay curto; sem replay longo garantido (dashboard reconcilia via REST ao conectar).
- Produtor: worker/api publicam via bus interno (`packages/shared` define o tipo; api mantém o hub SSE). Eventos nunca contêm conteúdo de CV, credenciais ou cookies (ADR-0004 §6).
- **Ator (B1):** eventos SSE usam `Actor` existente (`user`/`system`/`worker`/`automation`; nunca `'api'`). Regra: requisição autenticada do usuário ⇒ `actor:'user'`; evento interno sem requisição ⇒ `actor:'system'`; Fase 1 emite apenas `resume.imported`, `resume.parse_failed`, `settings.updated` e `system.kill_switch`, todos com `'user'`. `resume.parse_failed` tem `refs: {}` e `payload:{ code }`; `settings.updated` tem `payload:{ keys }` (ordem alfabética); `system.kill_switch` tem `payload:{ enabled, by: 'user' }` (publicado após `settings.updated` quando o kill switch muda).

```ts
interface ActivityEvent<T extends Record<string, unknown> = Record<string, unknown>> {
  id: string;                 // eventos de candidatura: String(application_event.id) (estável, replayável pelo DB); demais eventos: ULID (ordenável)
  type: ActivityEventType;
  occurredAt: string;         // ISO
  actor: Actor;
  refs: {
    jobId?: string; jobSourceId?: string; applicationId?: string;
    taskRunId?: string; resumeOriginalId?: string; tailoredResumeId?: string;
  };
  payload: T;                 // tipado por type (tabela abaixo)
}
```

Nota de ID (M5): para `type` `application.*` o `id` do SSE **é** `String(application_event.id)` (bigserial) — fonte durável e sem segundo identificador. Para eventos de task/job/resume/queue/system sem linha `application_event`, o produtor gera ULID. O hub SSE usa `id` opaco para `Last-Event-ID`; consumidores não inferem semântica além de ordenação local.

| type | payload | emissor |
|---|---|---|
| `task.queued` / `task.started` / `task.progress` / `task.completed` / `task.failed` / `task.paused` / `task.cancelled` | `{ queue, status, progress?, error? }` | worker |
| `job.discovered` | `{ title, company, sourceName }` | worker (discover) |
| `job.analyzed` | `{ score, eligibility }` | worker (analyze) |
| `job.status_changed` | `{ from, to }` | worker/api |
| `resume.imported` | `{ fileName, status }` | api |
| `resume.parse_failed` | `{ code }` | worker/api |
| `resume.tailored` | `{ format, templateVersion }` | worker (tailor) |
| `resume.integrity_failed` | `{ violationCodes: string[] }` | worker (tailor) |
| `application.created` | `{ mode, eligibility }` | api/worker |
| `application.status_changed` | `{ from, to, reason? }` | worker/api |
| `application.paused` | `{ state: ApplyState, code }` | worker (apply) |
| `application.submitted` | `{ confirmedAt, evidenceCount }` | worker (apply) |
| `automation.state_detected` | `{ adapterId, state }` | worker |
| `automation.session_expired` | `{ adapterId }` | worker (maintenance) |
| `queue.paused` / `queue.resumed` | `{ queue, by: Actor }` | api/worker |
| `system.kill_switch` | `{ enabled, by: Actor }` | api |
| `settings.updated` | `{ keys: string[] }` | api |

- EV-1: `type` desconhecido ⇒ cliente ignora (forward-compatible).
- EV-2: todo evento que altera estado persistido tem **antes** o registro no DB (ex.: `application_event`), depois a publicação SSE — SSE é notificação, nunca fonte da verdade.

---

## 5. Settings — chaves iniciais e schemas

| key | tipo | default | descrição |
|---|---|---|---|
| `kill_switch` | boolean | `false` | pausa global (ADR-0003 §5) |
| `discovery.enabled` | boolean | `true` | liga/desliga repeatable discover |
| `discovery.interval_minutes` | int 5..1440 | `60` | período do repeatable |
| `matching.weights` | object (SPEC-core-matching §5.1) | pesos default | soma=1 validada |
| `matching.eligible_threshold` | int 0..100 | `70` | |
| `matching.review_threshold` | int 0..100 | `50` | ≤ eligible |
| `apply.mode` | `'manual'\|'approved'\|'auto'` | `'approved'` | auto só com eligibility=eligible (ST-4) |
| `apply.daily_limit` | int 1..200 | `10` | teto de submits/dia (UTC); atingiu ⇒ novas aprovações ficam `pending_approval` |
| `apply.paused_queues` | QueueName[] | `[]` | espelho auditável de pausas de fila |
| `tailoring.config` | TailoringRuleConfig (SPEC-core-resume §4) | `DEFAULT_TAILORING_CONFIG` = `{ maxExperiences:4, maxBulletsPerExperience:4, maxSkillsListed:20, includeProjects:true, includeCertifications:true, orderExperiencesBy:'relevance' }` | |

Valores default de referência (`DEFAULT_SETTINGS` em `schemas.ts` — fonte única): `killSwitch=false`; `discovery={enabled:true, intervalMinutes:60}`; `matching={weights: DEFAULT_MATCHING_WEIGHTS, eligibleThreshold:70, reviewThreshold:50}`; `apply={mode:'approved', dailyLimit:10, pausedQueues:[]}`; `tailoring=DEFAULT_TAILORING_CONFIG`. Pesos de `DEFAULT_MATCHING_WEIGHTS`: `required_skills:0.4`, `preferred_skills:0.1`, `experience_years:0.15`, `education:0.1`, `languages:0.1`, `location_workmode:0.1`, `certifications:0.05` (soma 1). Seed e migration usam estes objetos (teste de drift obrigatório).

**Validação e erros (B2/B3 — v1.1.0):**
- **Escrita (`PUT /api/v1/settings`):** body completo validado por `SettingsInputSchema` (**estrito, sem `.default()` em nenhum campo/objeto aninhado**; todos os campos obrigatórios; `matching.weights` com as 7 chaves e soma 1; `reviewThreshold <= eligibleThreshold`). Campo ausente, chave extra, tipo/limite inválido ⇒ `400 VALIDATION_ERROR` (`details.issues`, sem valores). Persistência em transação, gravando apenas chaves alteradas; sucesso grava `settings.updated`. `SettingsInput = z.infer<typeof SettingsInputSchema>` (exportado em `schemas.ts`/barrel).
- **Leitura/validação de valores persistidos (`GET /api/v1/settings` e consumidores internos):** `SettingsSchema` existente (com defaults) permanece apenas para leitura/legado; chave ausente no DB ⇒ default de `DEFAULT_SETTINGS`; linha presente inválida **nunca** faz fallback silencioso ⇒ `500 CONFIG_INVALID` (`details.invalidKeys`/`issues`).
- **Regra geral de erro:** request inválido ⇒ `400 VALIDATION_ERROR`; configuração/estado persistido inválido (env, settings no DB, rascunho persistido) ⇒ `500 CONFIG_INVALID`. `CONFIG_INVALID` nunca é usado para body de request.
- Map key DB ↔ campo `SettingsInput`: `kill_switch↔killSwitch`, `discovery.enabled`, `discovery.interval_minutes↔discovery.intervalMinutes`, `matching.weights`, `matching.eligible_threshold↔eligibleThreshold`, `matching.review_threshold↔reviewThreshold`, `apply.mode`, `apply.daily_limit↔dailyLimit`, `apply.paused_queues↔pausedQueues`, `tailoring.config↔tailoring` (detalhes em `SPEC-api-profile-resume` §3.5).

---

## 6. Catálogo inicial de códigos `AppError`

Formato `SCREAMING_SNAKE` (ADR-0004 §5). `retryable` guia o worker; `status` guia a API (erro de worker sem HTTP usa status apenas se propagado).

### Genéricos
| code | status | retryable | descrição |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 (e **413** só para `BODY_TOO_LARGE`) | false | payload/query/params inválidos (details = zod issues, `reason`, `maxBytes`); **nunca** estado persistido |
| `UNAUTHORIZED` | 401 | false | token local ausente/inválido (`details.reason`: `MISSING_TOKEN`/`INVALID_TOKEN`) |
| `FORBIDDEN` | 403 | false | ação não permitida |
| `NOT_FOUND` | 404 | false | entidade inexistente (`details.reason`) |
| `CONFLICT` | 409 | false | colisão de estado/dedupe (details explica: `reason` + dados) |
| `INTERNAL_ERROR` | 500 | false | não-AppError embrulhado (bug; log error, sem stack na resposta) |
| `CONFIG_INVALID` | 500 | false | **configuração/estado persistido** inválido: env, settings no DB, rascunho `parsed_data` persistido, path de storage; **nunca** body de request |
| `DB_ERROR` | 500 | true | falha de banco (cause preserva driver error) |
| `QUEUE_UNAVAILABLE` | 503 | true | Redis/fila indisponível |
| `KILL_SWITCH_ACTIVE` | 409 | false | operação recusada com kill switch ligado |

### Currículo (SPEC-core-resume §7)
`RESUME_UNSUPPORTED_FORMAT` 415·false | `RESUME_FILE_TOO_LARGE` **413**·false (**novo em v1.1.0, PR-1**; upload > 5 MiB; `details:{ maxBytes: 5242880 }`) | `RESUME_PARSE_FAILED` 422·false | `RESUME_EMPTY` 422·false | `RESUME_INTEGRITY_VIOLATION` 422·false | `RESUME_NOT_CONFIRMED` 409·false | `TEMPLATE_NOT_FOUND` 500·false | `TEMPLATE_RENDER_FAILED` 500·true

### Matching (SPEC-core-matching §8)
`MATCHING_CONFIG_INVALID` 500·false | `MATCHING_PROFILE_NOT_CONFIRMED` 409·false | `MATCHING_TAXONOMY_INVALID` 500·false

### Domínio/candidatura
| code | status | retryable | descrição |
|---|---|---|---|
| `APPLICATION_INVALID_TRANSITION` | 409 | false | fora da tabela §2 |
| `APPLICATION_NOT_ELIGIBLE_AUTO` | 409 | false | auto-apply bloqueado por elegibilidade/limits |
| `APPLICATION_DAILY_LIMIT` | 409 | false | `apply.daily_limit` atingido |
| `DEDUPE_CROSS_POSTING` | 409 | false | mesma vaga (contentFingerprint) já em processo ativo; modo `auto` bloqueia (409); modo `manual`/`approved` emite warning + exige confirmação humana explícita antes de avançar |
| `TAILORING_PLAN_INVALID` | 422 | false | plano com item órfão/operação ilegal |

### Automação/fontes (SPEC-automation §6)
`CAPTCHA_DETECTED` 409·false | `MFA_REQUIRED` 409·false | `LOGIN_REQUIRED` 409·false | `SESSION_EXPIRED` 409·false | `DOM_UNEXPECTED` 500·false | `JOB_CLOSED` 409·false | `FORM_VALIDATION_FAILED` 422·false | `SUBMIT_UNCONFIRMED` 500·false | `EVIDENCE_CAPTURE_FAILED` 500·false | `SOURCE_UNAVAILABLE` 502·true | `SOURCE_RATE_LIMITED` 429·true | `SOURCE_PARSE_FAILED` 502·false | `TASK_ABORTED` 499·false

Subclasses por domínio (ADR-0004): `ResumeError`, `MatchingError`, `TailoringError`, `DedupeError`, `AutomationError` (com campo `state: ApplyState | null`), `DbError`, `ConfigError`, `ApplicationError` (domínio de candidatura).

Regras:
- ER-1: códigos novos são aditivos; remover/renomear código ⇒ major + ADR.
- ER-2: `details` estruturado (nunca string livre como único dado); sem PII além de IDs e trechos mínimos. Em erros de upload/parse, nunca incluir conteúdo do CV/`rawExcerpt`; apenas `reason`/códigos/contagens/`issues` sem valores.
- ER-3: worker usa `retryable` como **único** critério de retry da fila, respeitando política por fila (ADR-0003: apply = 0 retries).
- ER-4 (v1.1.0): `VALIDATION_ERROR` usa HTTP **400** por padrão; a única exceção é body JSON acima do limite (`MAX_JSON_BODY_BYTES` = 1 MiB) ⇒ **413** com `code:'VALIDATION_ERROR'`, `details:{ reason:'BODY_TOO_LARGE', maxBytes: 1048576 }`. Upload acima do limite usa o código próprio `RESUME_FILE_TOO_LARGE` (413). `CONFIG_INVALID` (500) é reservado a configuração/estado persistido inválido e **nunca** é retornado para body/query/params de request (esses são `VALIDATION_ERROR`). `resume_original.parsed_data` corrompido ou com schema major desconhecido ⇒ `CONFIG_INVALID` (500); valor `ParsedResume` validado como contrato em memória com major desconhecido ⇒ `VALIDATION_ERROR` (400) (SPEC-core-resume §10).
- **Atualização pendente em `packages/shared/src/errors.ts` (PR-1):** adicionar `RESUME_FILE_TOO_LARGE: 'RESUME_FILE_TOO_LARGE'` ao objeto `ErrorCode` e comentários de `VALIDATION_ERROR`/`CONFIG_INVALID` alinhados a estas regras. Nenhum código existente é removido/renomeado.

Detalhes estruturados por `details.reason` (contrato de `SPEC-api-profile-resume` §6): `CONFLICT` usa `RESUME_DUPLICATE`, `REVIEW_REVISION_CONFLICT`, `RESUME_ALREADY_CONFIRMED`, `RESUME_STATE_INVALID`, `REVIEW_INCOMPLETE`, `SUMMARY_EXISTS`, `DUPLICATE_CANONICAL_ITEM`, `PROFILE_EMAIL_CONFLICT`; `NOT_FOUND` usa `NO_RESUME`, `RESUME_NOT_FOUND`, `REVIEW_ITEM_NOT_FOUND`; `UNAUTHORIZED` usa `MISSING_TOKEN`/`INVALID_TOKEN`; `RESUME_UNSUPPORTED_FORMAT`/`RESUME_PARSE_FAILED`/`RESUME_EMPTY` usam `EXTENSION`/`MIME`/`MAGIC_BYTES` e `PDF_ENCRYPTED`/`PDF_TOO_MANY_PAGES`/`PDF_INVALID`/`DOCX_INVALID`/`DOCX_LIMIT_EXCEEDED`/`EXTRACTION_FAILED`/`PARSER_FAILED`/`NO_TEXT`/`EMPTY_FILE`.

---

## 7. Logging (recapitulando ADR-0004 §6)

`logger.ts` (novo, PR-2) exporta `createLogger(component: 'api'|'worker'|'automation'|'core', bindings?)` usando wrapper `pino`. **Exportação apenas via subpath `@autojob/shared/logger`** (não re-exportar no `index.ts` raiz — evita pino no bundle web). Componentes injetam o logger (`createApp({ logger })` na API; default `createLogger('api')` em `main.ts`); testes usam sink em memória.
- Campos padrão por contexto: `jobId`/`taskRunId` (em jobs), `platform`/`sourceId` (automação), `requestId` (api).
- Redaction configurada no logger (pino): `req.headers.authorization`, `req.headers['x-api-token']`, `req.headers.cookie`, `*.token`, `*.rawExcerpt`, `*.parsedResume`, `*.parsedData`, `*.text` (em logs de erro).
- Proibido logar: conteúdo de CV/bytes/texto extraído/`parsed_data`, contato (nome/email/telefone/links), nome original do arquivo, cookies, tokens, headers de auth, query strings, senhas, stack em resposta HTTP.
- Permitido (metadados): `requestId`, método, path sem query, status, duração, `resumeOriginalId`, `mimeType`, `sizeBytes`, `fileHash`, `parserVersion`, códigos/`reason` de erro, `reviewRevision`.

---

## 8. Versionamento e compatibilidade

- **Spec v1.1.0** (aditiva): `SCHEMA_VERSION` (constants.ts) = versão deste contrato; será bumpado de `'1.0.0'` para `'1.1.0'` no PR-1 (mudança minor/aditiva). Versões de payload persistido são independentes: `ParsedResume.schemaVersion` é emitido pelo parser (`RESUME_SCHEMA_VERSION='1.1.0'` em `@autojob/core`; major 1); `ResumeDraftData.schemaVersion` usa `RESUME_DRAFT_SCHEMA_VERSION='1.0.0'` (major 1) em `parsed_data`; ambos validados por major na leitura (`CONFIG_INVALID` 500 se estado persistido com major desconhecido; `VALIDATION_ERROR` 400 para `ParsedResume` como valor/contrato em memória).
- **Sem breaking changes em v1.1.0:** nenhum enum value/código/export existente é removido/renomeado; `Actor` não recebe `'api'`. Tipos do CV movidos de `@autojob/core` para `@autojob/shared/src/resume.ts` mantêm exatamente os mesmos nomes/exports (`core` re-exporta — PR-3). `SettingsSchema`/`SettingsDto` mantêm compatibilidade (adiciona-se `SettingsInputSchema`/`SettingsInput`/`HealthDto`).
- Aditivo (campo opcional, novo enum value, novo event type, novo error code, nova constante) ⇒ minor; consumidores tolerantes a desconhecidos (EV-1, §1 EN-1). Leitura de JSON persistido tolera campos extras (forward-compat); escrita é estrita.
- Breaking ⇒ major + ADR + migration (dados persistidos com versão antiga continuam legíveis — nunca reescrever histórico).

## 9. Testabilidade

- `packages/shared` cobre schemas com Vitest (round-trip parse/serialize, rejeição de inválidos, tabela de transições §2 como função pura `canTransition(from,to): boolean` testada exaustivamente — 8×8 casos).
- Cobertura mínima 70% (apps/libs não críticas) — tabela de transições e schemas de settings exigem 100% de branches por serem núcleo de integridade. `SettingsInputSchema` (campo ausente/extra/aninhado, soma de pesos, thresholds, intervalos), `SettingsSchema` (leitura/legado com defaults), `normalizeProfileLinkUrl` (`links.ts`, todos os ramos), `PartialDateSchema`/`normalizePartialDate`, schemas de revisão (`review.ts`) e `ParsedResumeSchema` (`resume.ts`) exigem 100% de branches. Testes de importação garantem que o barrel raiz não carrega `pino`/`@autojob/core`.
