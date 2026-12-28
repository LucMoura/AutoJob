# SPEC-shared-types-and-events — DTOs, enums, eventos em tempo real, catálogo de erros

- **Spec-Version:** 1.0.0
- **Status:** Aprovada (base para Fase 1)
- **Owner:** architect
- **Módulo:** `packages/shared` (consumido por **todos** os workspaces — ADR-0001)
- **Depende de:** ADR-0001 (camadas), ADR-0003 (filas/kill switch), ADR-0004 (`AppError`, pino)
- **Fonte da verdade:** schemas **zod** em `packages/shared/src/schemas/`; tipos TS exportados via `z.infer`. Nunca duplicar interface à mão. Enums runtime = objetos `as const` + union type (sem TS `enum`).

```
packages/shared/src/
├── schemas/       # zod: enums.ts, job.ts, resume.ts, application.ts, task.ts, settings.ts, events.ts, api.ts
├── errors.ts      # AppError + subclasses (ADR-0004 §5)
├── logger.ts      # wrapper pino (ADR-0004 §6)
├── constants.ts   # SCHEMA_VERSION, STORAGE_VERSION, queue names, limites
└── index.ts       # barrel (único entrypoint exportado no package.json)
```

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

interface SettingsDto {              // chaves iniciais (SPEC-db §settings)
  killSwitch: boolean;
  discovery: { enabled: boolean; intervalMinutes: number };
  matching: { weights: Record<string, number>; eligibleThreshold: number; reviewThreshold: number };
  apply: { mode: ApplicationMode; dailyLimit: number; pausedQueues: QueueName[] };
  tailoring: { maxExperiences: number; maxBulletsPerExperience: number; maxSkillsListed: number; includeProjects: boolean; includeCertifications: boolean; orderExperiencesBy: 'recency' | 'relevance' };
  updatedAt: string;
}

interface DashboardStatsDto {
  jobsByStatus: Record<JobStatus, number>;
  applicationsByStatus: Record<ApplicationStatus, number>;
  submittedLast7d: number; eligibleLast7d: number;
  pausedNow: number; killSwitch: boolean;
  lastDiscoveryAt?: string; queueStates: Record<QueueName, 'active' | 'paused'>;
}
```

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
- Endpoint: `GET /api/v1/events?since=<eventId>` (autenticado). `Content-Type: text/event-stream`.
- Wire format: `event: <type>` / `data: <ActivityEvent JSON>` / `id: <eventId>` (suporta `Last-Event-ID`).
- Entrega: **at-least-once, melhor-esforço em tempo real**. Fonte durável: eventos de candidatura vêm de `application_event`; de tasks, de `task_run`. Buffer em memória (anel, 500 itens) + `since` para replay curto; sem replay longo garantido (dashboard reconcilia via REST ao conectar).
- Produtor: worker/api publicam via bus interno (`packages/shared` define o tipo; api mantém o hub SSE). Eventos nunca contêm conteúdo de CV, credenciais ou cookies (ADR-0004 §6).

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
| `tailoring.config` | TailoringRuleConfig (SPEC-core-resume §4) | defaults | |

Validação: zod por chave (`settings.ts`); escrita via API única `PUT /api/v1/settings` (transação; grava `settings.updated`). Valor inválido ⇒ `CONFIG_INVALID`.

---

## 6. Catálogo inicial de códigos `AppError`

Formato `SCREAMING_SNAKE` (ADR-0004 §5). `retryable` guia o worker; `status` guia a API (erro de worker sem HTTP usa status apenas se propagado).

### Genéricos
| code | status | retryable | descrição |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | false | payload inválido (details = zod issues) |
| `UNAUTHORIZED` | 401 | false | sem autenticação no painel |
| `FORBIDDEN` | 403 | false | ação não permitida |
| `NOT_FOUND` | 404 | false | entidade inexistente |
| `CONFLICT` | 409 | false | colisão de estado/dedupe (details explica) |
| `INTERNAL_ERROR` | 500 | false | não-AppError embrulhado (bug; log error) |
| `CONFIG_INVALID` | 500 | false | settings/env inválido |
| `DB_ERROR` | 500 | true | falha de banco (cause preserva driver error) |
| `QUEUE_UNAVAILABLE` | 503 | true | Redis/fila indisponível |
| `KILL_SWITCH_ACTIVE` | 409 | false | operação recusada com kill switch ligado |

### Currículo (SPEC-core-resume §7)
`RESUME_UNSUPPORTED_FORMAT` 415·false | `RESUME_PARSE_FAILED` 422·false | `RESUME_EMPTY` 422·false | `RESUME_INTEGRITY_VIOLATION` 422·false | `RESUME_NOT_CONFIRMED` 409·false | `TEMPLATE_NOT_FOUND` 500·false | `TEMPLATE_RENDER_FAILED` 500·true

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
- ER-2: `details` estruturado (nunca string livre como único dado); sem PII além de IDs e trechos mínimos.
- ER-3: worker usa `retryable` como **único** critério de retry da fila, respeitando política por fila (ADR-0003: apply = 0 retries).

---

## 7. Logging (recapitulando ADR-0004 §6)

`logger.ts` exporta `createLogger(component: 'api'|'worker'|'automation'|'core', bindings?)`. Campos padrão por contexto: `jobId`/`taskRunId` (em jobs), `platform`/`sourceId` (automação), `requestId` (api). Proibido: conteúdo de CV, cookies, tokens, senhas.

---

## 8. Versionamento e compatibilidade

- `SCHEMA_VERSION` (constants.ts) = versão deste contrato (inicia `"1.0.0"`); gravado em payloads persistidos relevantes (`MatchResult.schemaVersion`, `ParsedResume.schemaVersion`, …).
- Aditivo (campo opcional, novo enum value, novo event type, novo error code) ⇒ minor; consumidores tolerantes a desconhecidos (EV-1, §1 EN-1).
- Breaking ⇒ major + ADR + migration (dados persistidos com versão antiga continuam legíveis — nunca reescrever histórico).

## 9. Testabilidade

- `packages/shared` cobre schemas com Vitest (round-trip parse/serialize, rejeição de inválidos, tabela de transições §2 como função pura `canTransition(from,to): boolean` testada exaustivamente — 8×8 casos).
- Cobertura mínima 70% (apps/libs não críticas) — tabela de transições e schemas de settings exigem 100% de branches por serem núcleo de integridade.
