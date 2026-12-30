# SPEC-automation-contracts — JobSourceAdapter, ApplyAdapter, evidências e pausas

- **Spec-Version:** 1.0.0
- **Status:** Aprovada (base para Fase 1+)
- **Owner:** architect
- **Módulo:** `packages/automation` (consumido por `apps/worker`; tipos/enums em `packages/shared`)
- **Depende de:** ADR-0001/0003 (filas, kill switch, apply sem retry)/0004 (erros, fixtures); `SPEC-shared-types-and-events` (enums `ApplyState`, `TaskRunStatus`, erros), `SPEC-db-schema-initial` (`job`, `application`, `platform_session`, `automation_log`, `task_run`)
- **Regras duras:** sem burlar CAPTCHA/MFA/anti-bot; candidatura `submitted` **só** com confirmação real + evidência; falha segura (pausar) em qualquer estado inesperado.

---

## 1. JobSourceAdapter (descoberta)

```ts
interface JobSourceAdapter {
  readonly id: string;                 // estável, kebab-case, ex.: 'gupy', 'linkedin', 'remotar'
  readonly name: string;               // exibição PT-BR
  readonly kind: 'scraper' | 'api' | 'rss';
  readonly supportsDiscovery: boolean;
  readonly supportsApply: boolean;     // false na maioria; apply é domínio de ApplyAdapter
  readonly rateLimit: { maxRequestsPerMinute: number; minDelayMs: number }; // auto-limitação determinística

  discover(criteria: DiscoverCriteria, ctx: SourceContext): Promise<RawJob[]>;
  normalize(raw: RawJob): NormalizedJob;         // puro, sem I/O
  fetchDetail?(job: NormalizedJob, ctx: SourceContext): Promise<JobDetailPatch>; // descrição completa quando listagem é rasa
}

interface DiscoverCriteria {
  keywords: string[];                  // termos de busca (OR)
  locations?: string[];
  workModes?: WorkMode[];              // enum compartilhado
  seniorityLevels?: SeniorityLevel[];
  postedWithinDays?: number;           // janela; default via settings.discovery
  maxResults?: number;                 // default 50
  cursor?: string;                     // paginação opaca do adaptador
}

interface SourceContext {
  taskRunId: string;                   // para logs/heartbeat
  jobSourceId: string;                 // registro DB (config por fonte)
  config: Record<string, unknown>;     // job_source.config validado por zod do adaptador
  logger: Logger;                      // wrapper pino (SPEC-shared §7); nunca logar conteúdo sensível
  signal: AbortSignal;                 // cancelamento (kill switch / graceful shutdown)
}

interface RawJob {
  externalId: string;                  // id na origem (obrigatório; estável)
  url: string;                         // como coletado
  title: string;
  company: string;
  descriptionRaw?: string;             // pode vir só via fetchDetail
  locationRaw?: string;
  postedAtRaw?: string;                // texto literal da origem ("há 2 dias")
  fetchedAt: string;                   // ISO
  payload: Record<string, unknown>;    // metadados específicos da origem (preservados p/ auditoria)
}

interface NormalizedJob {
  externalId: string;
  title: string;
  company: string;
  urlRaw: string;
  urlCanonical: string;                // §5.1
  fingerprint: string;                 // §5.2 (sha256 hex)
  contentFingerprint: string;          // §5.3 (sha256 hex)
  location?: string;
  workMode: WorkMode;                  // 'unknown' se não detectável por dicionário
  contractType?: ContractType;
  seniorityLevel?: SeniorityLevel;
  postedAt?: string;                   // ISO; só quando derivável deterministicamente de postedAtRaw
  descriptionText: string;             // texto normalizado (trim/colapso; sem HTML)
  requirementsText?: string;           // seção de requisitos isolada, quando detectável
}

interface JobDetailPatch {           // mesclado no job existente (nunca sobrescreve fingerprint)
  descriptionText?: string;
  requirementsText?: string;
  postedAt?: string;
}
```

Regras:
- JS-1: `normalize` é função pura e determinística; mesma `RawJob` ⇒ mesmo `NormalizedJob`.
- JS-2: adaptador respeita `robots.txt`/ToS da origem e `rateLimit`; violação é bug.
- JS-3: falha de rede/indisponibilidade ⇒ `AppError` `SOURCE_UNAVAILABLE` (retryable=true, a fila `discover` tem 3 retries — ADR-0003). Markup mudou ⇒ `SOURCE_PARSE_FAILED` (retryable=false; alerta no dashboard).
- JS-4: `ctx.signal` abortado ⇒ lançar `AutomationError` code `TASK_ABORTED` (retryable=false; handler marca `task_run` paused/cancelled, não failed).

---

## 2. ApplyAdapter (candidatura)

```ts
interface ApplyAdapter {
  readonly id: string;                 // == platform do job_source (ex.: 'gupy')
  readonly name: string;

  canHandle(url: string): boolean;     // puro: match de host/padrão da plataforma

  /** Abre browser context persistente (platform_session) e navega até a vaga. */
  start(ctx: ApplyContext): Promise<void>;

  /** Estado atual da página — chamado após start e após cada passo relevante. */
  detectState(): Promise<ApplyState>;  // 'login'|'captcha'|'mfa'|'form'|'closed'|'unknown'

  fill(profile: ApplyProfile, answers: ApplyAnswer[]): Promise<void>;
  attachResume(filePath: string): Promise<void>;   // upload do PDF/DOCX validado

  /** Pré-checagem determinística antes do submit (campos obrigatórios preenchidos?). */
  validate(): Promise<ValidationResult>;

  /** Clica enviar. NÃO decide status — só a confirmação (§4) decide. */
  submit(): Promise<void>;

  /** Obrigatório: detecta confirmação real da plataforma. */
  confirm(): Promise<ConfirmationResult>;

  /** Captura evidência sob demanda (screenshot + html). */
  captureEvidence(label: string): Promise<Evidence>;

  /** Libera recursos (fecha context sem apagar perfil de sessão). */
  stop(): Promise<void>;
}

interface ApplyContext {
  taskRunId: string;
  applicationId: string;
  jobId: string;
  job: { urlCanonical: string; title: string; company: string; externalId: string };
  tailoredResume: { filePath: string; fileHash: string; format: 'pdf' | 'docx' };
  platformSessionId: string;           // registro DB; user_data_dir em storage/sessions/<adapterId>/
  evidenceDir: string;                 // storage/evidence/<applicationId>/
  answers: ApplyAnswer[];              // perguntas frequentes pré-configuradas (§2.1)
  timeouts: { navMs: number; actionMs: number; confirmMs: number }; // defaults: 30k/10k/15k
  logger: Logger;
  signal: AbortSignal;                 // kill switch / graceful shutdown
}

interface ApplyProfile {
  fullName: string; email: string; phone?: string;
  location?: string; links?: { label?: string; url: string }[];
  // Somente dados canônicos confirmados; nunca conteúdo de CV inline (privacidade).
}

/** Resposta determinística para perguntas de formulário (configurada pelo usuário). */
interface ApplyAnswer {
  questionPattern: string;             // regex ou texto normalizado (lowercase/sem acento)
  answer: string;                      // literal
  kind: 'text' | 'select' | 'boolean' | 'number';
}

interface ValidationResult {
  ok: boolean;
  issues: { field: string; message: string }[]; // campos obrigatórios vazios/inválidos detectados no DOM
}
```

### 2.1 Regras do fluxo de apply (worker — fila `apply`, concorrência 1, 0 retry)

Orquestração no handler (não no adaptador):

```
start(ctx)
loop:
  state = detectState()
  match state:
    'login'   → PAUSE  (code LOGIN_REQUIRED)   — login é manual do usuário na sessão persistente
    'captcha' → PAUSE  (code CAPTCHA_DETECTED) — NUNCA tentar resolver/contornar
    'mfa'     → PAUSE  (code MFA_REQUIRED)
    'closed'  → FAIL   (code JOB_CLOSED, não retryable; application → failed)
    'unknown' → PAUSE  (code DOM_UNEXPECTED) + captureEvidence('unknown-state')
    'form'    → prosseguir
fill + attachResume + validate
  validate.ok=false → FAIL (FORM_VALIDATION_FAILED) com issues + evidence
submit() → confirm()
  confirmed=true  → application 'submitted' + evidências anexadas (§4)
  confirmed=false → FAIL (SUBMIT_UNCONFIRMED) — status NUNCA vai para submitted
stop()
```

- AP-1: **PAUSE** = `AutomationError` com `state` estruturado ⇒ handler: pausa a fila `apply` (ADR-0003 §5.3), `application.status='paused'` + `paused_reason`, evento `application.status_changed`, `automation_log`, screenshot do estado. Retomada é explícita (usuário resolve login/CAPTCHA manualmente na sessão e clica "retomar" no dashboard).
- AP-2: `kill switch`/abort via `ctx.signal` em qualquer ponto ⇒ `stop()` seguro, `task_run.status='paused'`; se a application estava `in_progress`, vai para `paused` com `paused_reason='kill_switch'` (valor fora do enum `ApplyState` — coluna String, ver SPEC-db). Retomada é explícita.
- AP-3: cada passo significativo ⇒ `automation_log` (step, state) + `task_run.progress` + heartbeat (ADR-0003 §4).
- AP-4: um único `submit()` por task_run. Falhou após submit ⇒ `SUBMIT_UNCONFIRMED`; re-execução exige decisão humana (a fila nunca re-tenta sozinha). Re-tentativa explícita cria **nova** linha `task_run` com `attempt_seq` incrementado e novo BullMQ jobId derivado (`<idempotencyKey>:<attempt_seq>`), preservando histórico (A2; SPEC-shared/db).

---

## 3. Sessão de plataforma (`platform_session`)

- Sessão = browser context persistente (Playwright `userDataDir`) em `storage/sessions/<adapterId>/` (gitignored, ADR-0001).
- SS-1: **nenhuma credencial é armazenada pelo AutoJob** — o usuário faz login manualmente na janela persistente; cookies vivem apenas no perfil do browser.
- SS-2: lock de uso: `platform_session.status='locked'` + `locked_by_task_run_id` durante apply (concorrência 1 já garante, mas o lock protege contra manutenção simultânea).
- SS-3: health check (fila `maintenance`): navegar a página "minhas candidaturas"/home logada ⇒ `valid`/`expired`. `expired` ⇒ evento `automation.session_expired` + fontes daquela plataforma pausadas para apply.

---

## 4. Confirmação e evidência (obrigatórias)

```ts
type ApplyState = 'login' | 'captcha' | 'mfa' | 'form' | 'closed' | 'unknown';

interface ConfirmationResult {
  confirmed: boolean;                  // true SOMENTE com marcador de confirmação detectado
  confirmedAt?: string;                // ISO
  method: 'success_marker' | 'success_url' | 'email_receipt' | 'application_listed' | 'none';
  marker?: string;                     // texto/URL literal detectado (ex.: "Candidatura enviada!")
  evidence: Evidence[];                // ≥1 screenshot ou html quando confirmed=true
  message?: string;
}

interface Evidence {
  type: 'screenshot' | 'html' | 'text' | 'url';
  path?: string;                       // storage/evidence/<applicationId>/<ts>-<label>.<ext>
  value?: string;                      // para 'url' (URL final) e 'text' (trecho, máx 500 chars)
  hash: string;                        // sha256 do arquivo/conteúdo
  capturedAt: string;                  // ISO
  label: string;                       // 'pre-submit' | 'post-submit' | 'confirmation' | 'unknown-state' | …
}
```

Regras:
- CF-1: `confirmed=true` exige detecção **explícita** de pelo menos um: (a) marcador DOM de sucesso por adaptador (lista versionada de seleções/textos), (b) URL de sucesso conhecida, (c) vaga listada em "minhas candidaturas" da plataforma. Heurística fraca ⇒ `confirmed=false`.
- CF-2: `confirmed=true` sem `evidence` (screenshot ou html) ⇒ tratado como `confirmed=false` (EVIDENCE_CAPTURE_FAILED, retryable=false). **Nunca** marcar `submitted` sem evidência persistida.
- CF-3: evidências mínimas por apply: `pre-submit` (form preenchido) e `confirmation` (tela/URL de sucesso). Arquivos no disco com hash registrado em `application.confirmation` (jsonb) — logs nunca contêm o conteúdo (ADR-0004 §6).
- CF-4: `confirmation` é imutável após gravada (append-only via `application_event`).

---

## 5. Dedupe de vagas (contrato)

### 5.1 URL canônica

```
1. parse URL; scheme/host → lowercase; remover porta default
2. remover fragmento (#…)
3. remover query params de tracking: utm_*, gclid, fbclid, igshid, ref, source (allowlist negativa global)
4. adaptador pode declarar stripParams extras (config versionada do adaptador)
5. ordenar params restantes por chave; re-montar
6. remover trailing slash do path (exceto path "/")
```

### 5.2 Fingerprint primário (URL)

`fingerprint = sha256("url|" + sourceId + "|" + urlCanonical)` → `uq_job_fingerprint` no DB.

### 5.3 Fingerprint de conteúdo (cross-fonte / URL instável)

```
contentFingerprint = sha256("content|" + lower(stripAccents(normalizeWhitespace(title))) + "|"
  + lower(stripAccents(normalizeWhitespace(company))) + "|" + (postedAt?.slice(0,10) ?? ""))
```

(Nota: `normalizeWhitespace` aplicado antes de lower/stripAccents para determinismo robusto; emenda T-0030 QA.)

- DD-1: no import: `fingerprint` existente ⇒ **não** cria job; atualiza `last_seen_at` (+ `JobDetailPatch` se houver) e registra `task_run` normally.
- DD-2: `contentFingerprint` igual em jobs de fontes diferentes ⇒ **não** bloqueia criação (mesma vaga cross-posted é legítima); o worker cria `job_duplicate` link? **v1: não** — apenas expõe `contentFingerprint` indexado para o dashboard agrupar visualmente (decisão simples; extensão futura via ADR).
- DD-3: candidatura: unique `(job_id, profile_id)` + checagem de `contentFingerprint` antes de `pending_approval` ⇒ se já existe application ativa (status ∉ {cancelled, failed}) para job com mesmo `contentFingerprint`, o handler emite `DEDUPE_CROSS_POSTING`. Modo `auto`: **bloqueio 409** (não avança, sem auto-apply). Modos `manual`/`approved`: warning + **confirmação humana explícita** antes de avançar (nunca auto-aplica em duplicado). Decisão registrada em `application_event`.

---

## 6. Erros de automação (`AutomationError` — catálogo completo em SPEC-shared §6)

| code | state | retryable | efeito |
|---|---|---|---|
| `CAPTCHA_DETECTED` | captcha | false | pausa fila `apply`, application `paused` |
| `MFA_REQUIRED` | mfa | false | idem |
| `LOGIN_REQUIRED` | login | false | idem; hint: login manual na sessão |
| `SESSION_EXPIRED` | login | false | idem + `platform_session.status='expired'` |
| `DOM_UNEXPECTED` | unknown | false | pausa + evidência `unknown-state` |
| `JOB_CLOSED` | closed | false | application `failed` (motivo registrado) |
| `FORM_VALIDATION_FAILED` | form | false | application `failed` + issues |
| `SUBMIT_UNCONFIRMED` | form | false | application `failed`; **nunca** submitted |
| `EVIDENCE_CAPTURE_FAILED` | — | false | confirm invalidado (§CF-2) |
| `SOURCE_UNAVAILABLE` | — | true | retry da fila (discover) |
| `SOURCE_RATE_LIMITED` | — | true | retry com backoff |
| `SOURCE_PARSE_FAILED` | — | false | alerta: markup mudou (revisão de adaptador) |
| `TASK_ABORTED` | — | false | kill switch/shutdown; task_run `paused` |

`AutomationError.details` inclui `{ adapterId, state, url (canônica), step, taskRunId }` — sem credenciais/cookies.

---

## 7. Exemplo mínimo (ConfirmationResult gravado em `application.confirmation`)

```json
{
  "confirmed": true,
  "confirmedAt": "2026-12-28T14:03:11Z",
  "method": "success_marker",
  "marker": "Sua candidatura foi enviada!",
  "evidence": [
    { "type": "screenshot", "path": "storage/evidence/ap-91…/20261228T140305-pre-submit.png", "hash": "1f2a…", "capturedAt": "2026-12-28T14:03:05Z", "label": "pre-submit" },
    { "type": "screenshot", "path": "storage/evidence/ap-91…/20261228T140311-confirmation.png", "hash": "9c8b…", "capturedAt": "2026-12-28T14:03:11Z", "label": "confirmation" },
    { "type": "url", "value": "https://plataforma.example/vagas/123/sucesso", "hash": "0a1b…", "capturedAt": "2026-12-28T14:03:11Z", "label": "confirmation" }
  ]
}
```

---

## 8. Invariantes (resumo)

| # | Invariante |
|---|---|
| AP-1 | CAPTCHA/MFA/login/DOM inesperado ⇒ pausa segura + flag; nunca contornar |
| AP-4 | 1 submit por task_run; fila `apply` sem retry automático (ADR-0003) |
| CF-1/2 | `submitted` ⇔ confirmação explícita + evidência persistida com hash |
| SS-1 | Nenhuma credencial em DB/logs/código; login é manual na sessão persistente |
| JS-1/DD-1 | normalize determinístico; dedupe por fingerprint impede job duplicado |
| DD-3 | Dedupe de candidatura: unique (job_id, profile_id) + checagem cross-posting antes de aplicar; `auto` bloqueia (409), `manual/approved` exigem confirmação humana explícita |

## 9. Testabilidade (ADR-0004)

- Adaptadores testados contra **fixtures HTML locais** em `packages/automation/test/pages/` (estados: login, form, captcha, mfa, closed, success) servidas em teste — nunca plataformas reais em CI.
- Contrato mínimo por adaptador novo: suite compartilhada `runAdapterContractTests(adapter, fixtures)` cobrindo `detectState` para cada estado, `validate` com campos faltando, `confirm` com/sem marcador.
- Cobertura mínima 80% em `packages/automation` (unit sobre lógica; fluxo browser via fixtures).

## 10. Compatibilidade

- `ApplyState`, `Evidence.type`, `ConfirmationResult.method`: enums abertos a novos valores (consumidores tratam desconhecido como `unknown`/falha segura).
- Mudar seletores/markers de um adaptador ⇒ bump da `adapterVersion` registrada em `automation_log` (auditoria de por que um apply antigo falhou).
- Interface dos adaptadores: quebra de assinatura ⇒ ADR (afeta todos os adaptadores e o handler do worker).
