# SPEC-db-schema-initial — Schema Postgres inicial (Prisma)

- **Spec-Version:** 1.1.0 (emenda pós-auditoria da Fase 1)
- **Status:** Aprovada (base para T-0008/T-0012; migração 0002 é pré-requisito de T-0015)
- **Owner:** architect
- **Módulo:** `packages/db` (`prisma/schema.prisma` + migrations)
- **Depende de:** ADR-0002 (Prisma, Postgres 16, convenções de nomes), ADR-0003 (`task_run` como fonte auditável), **ADR-0005** (rascunho/auth/storage), `SPEC-shared-types-and-events` v1.1.0 (enums/tipos/defaults), `SPEC-core-resume` v1.1.0, `SPEC-api-profile-resume` v1.1.0, demais specs (campos derivados)
- **Convenções (ADR-0002 §5):** tabelas `snake_case` singular; `id` uuid para entidades de domínio, bigserial para logs/eventos; FK `<tabela>_id`; `created_at`/`updated_at` em todas; `idx_<tabela>_<cols>`, `uq_<tabela>_<cols>`, `ck_<tabela>_<desc>`. Enums Prisma `PascalCase` espelhando 1:1 os enums de `SPEC-shared §1`.

**Nota de emenda (v1.1.0, 2026-12-28):** resolve a auditoria da Fase 1. Mudanças aditivas no schema/migração **0002_resume_review** (M1/M2/M3/M12/B4/B5): colunas `parsed_data`/`review_revision` (+ CHECK) em `resume_original`; `file_path`/`raw_text_path` passam a ser **relativos POSIX ao storage root sem prefixo `storage/`**; `education.location` documentada como **reservada/não usada na Fase 1** (B4); normalização determinística de dados legados (paths, `settings` `matching.weights`/`tailoring.config` de `updated_by='system'`, `source_refs` inválidos do seed); seed passa a usar `DEFAULT_SETTINGS` e `SourceRef[]` válido e `packages/db` passa a depender de `@autojob/shared`. O mapa completo está em `SPEC-api-profile-resume` §12.

Notação: `!` = NOT NULL, `?` = nullable, `→` = FK, `⇉` = FK nullable. Tipos Prisma-ish (`String`, `Int`, `BigInt`, `DateTime`, `Json`, `Boolean`).

---

## 1. Visão geral (ERD textual)

```
profile 1──N resume_original 1──N (procedência de) skill/experience/education/
                                   project/certification/language/summary_variant (N──1 profile)
job_source 1──N job 1──N job_analysis
job 1──N tailored_resume N──1 resume_original
job 1──1 application N──1 tailored_resume   (unique job_id+profile_id)
application 1──N application_event
task_run ⇉ job / application / job_source   (refs opcionais)
automation_log ⇉ task_run / application / job_source
platform_session 1──1 job_source.adapter_id (sessão de navegador por plataforma)
settings (chave/valor global)
```

---

## 2. Tabelas

### 2.1 `profile`
Perfil do usuário (single-user no MVP; schema já comporta N).

| coluna | tipo | notas |
|---|---|---|
| id | String(uuid) PK | default uuid |
| full_name | String | |
| email | String | |
| phone | String? | |
| location | String? | cidade/UF livre |
| headline | String? | título profissional |
| summary_text | String? | resumo canônico (confirmado) |
| links | Json? | `[{label?,url}]` (SPEC-core-resume §2 contact) |
| authorization_status | String? | 'authorized_to_work' etc. — declarado pelo usuário (matching R-AUTH) |
| created_at / updated_at | DateTime | |

- `uq_profile_email (email)`

### 2.2 `resume_original`
Arquivo de CV importado + estado do parsing.

| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| profile_id | uuid → profile | |
| file_path | String | **relativo POSIX ao storage root**: `resumes/original/<id>.<ext>` (**sem** prefixo `storage/` — v1.1.0/M3; leitura aceita legado `storage/...`) |
| file_hash | String | sha256 |
| mime_type | String | `application/pdf`/OLE DOCX (`text/plain` reservado; upload TXT fora da Fase 1) |
| size_bytes | Int | ≤ `MAX_RESUME_FILE_BYTES` (5 MiB fixo) |
| parser_version | String? | |
| parsed_at | DateTime? | |
| raw_text_path | String? | **relativo POSIX ao storage root**: `resumes/raw/<id>.txt` (sem `storage/`; texto extraído, para auditoria) |
| status | Enum `ResumeOriginalStatus` | parsing/parsed/needs_review/confirmed/failed |
| warnings | Json? | `ParseWarning[]` |
| error | Json? | `{code,message}` quando failed |
| parsed_data | Json? | **(migração 0002; aditivo, nullable)** `ResumeDraftData`: `{ schemaVersion:'1.0.0', parsedResume (imutável), review (editável) }` (SPEC-api-profile-resume §3.3) |
| review_revision | Int NOT NULL default 0 | **(migração 0002; aditivo)** concorrência otimista: `PATCH /review` incrementa; `POST /confirm` **não** incrementa (B5) |
| created_at / updated_at | DateTime | |

- `uq_resume_original_file_hash (file_hash)` — impede reimportar o mesmo arquivo
- `idx_resume_original_profile (profile_id)`
- `ck_resume_original_review_revision`: `review_revision >= 0` (SQL manual na 0002; espelhar em comentário no `schema.prisma`)
- Linhas legadas/seed podem ter `parsed_data = NULL` e `review_revision = 0` (leitura tolerada; `GET` retorna sem `parsedResume`/`review`). Leitura de `parsed_data` com major de schema desconhecido ou JSON inválido ⇒ `CONFIG_INVALID` 500 (não é corrigido por DB constraint).
- **Migração 0002** também normaliza linhas existentes (idempotente): remove prefixo `storage/` de `file_path`/`raw_text_path`; corrige `settings` legados; corrige `source_refs` inválidos do seed (§4).

### 2.3 Itens canônicos do perfil (todas com `profile_id → profile!`, `resume_original_id ⇉ resume_original`, `edited_by_user Boolean! default false`, `source_refs Json?` = `SourceRef[]`, `created_at/updated_at`)

- **`source_refs` (M12):** quando presente, deve ser `SourceRef[]` válido (`resumeOriginalId`, `section`, `rawExcerpt` literal não vazio, `confidence`; ver `SourceRefSchema` em `@autojob/shared/resume.ts`). Item `origin='user_provided'` (adicionado na revisão) grava `resume_original_id = NULL`, `source_refs = []`, `edited_by_user = true`; item procedente do parser mantém `resume_original_id` e `source_refs` do item revisado. Dados de seed legados com `{section, evidence}` (inválidos) são corrigidos deterministicamente pela migração 0002 e o seed novo grava `SourceRef[]` válido (§4).

**`skill`**: `id` uuid PK, `name String!` (literal como no CV, preservado para CV-1; apenas N-5/trim na escrita), `name_normalized String!` (derivado determinístico: N-5 + casefold/lowercase + remoção de acento + collapse spaces; usado para dedupe/matching), `canonical_name String?`, `level Enum SkillLevel?`.
- `uq_skill_profile_name (profile_id, name_normalized)` · `idx_skill_profile (profile_id)`

**`experience`**: `id` uuid PK, `company String!`, `role String!`, `location String?`, `start_date DateTime?`, `start_precision Enum DatePrecision?`, `end_date DateTime?`, `end_precision Enum DatePrecision?`, `is_current Boolean! default false`, `bullets Json!` (`string[]`), `skills_mentioned Json?` (`string[]`).
- `ck_experience_end_after_start`: `end_date IS NULL OR start_date IS NULL OR end_date >= start_date`
- `ck_experience_current_open`: `is_current = false OR end_date IS NULL`
- `idx_experience_profile (profile_id)`

**`education`**: `id`, `institution String!`, `degree String?`, `field_of_study String?`, `start_date?`, `end_date?`, `location String?`.
- `ck_education_end_after_start` (idem) · `idx_education_profile`
- **`education.location` é reservada/não usada na Fase 1 (B4):** permanece na tabela para evolução futura, mas o contrato de revisão/confirm não a aceita nem a grava (fica `NULL`). O parser não a emite. Nenhum mapeamento para ela na confirmação (SPEC-api-profile-resume §3.4/§4.9).

**`project`**: `id`, `name String!`, `description String?`, `url String?`, `start_date?`, `end_date?`, `skills_mentioned Json?`.
- `idx_project_profile`

**`certification`**: `id`, `name String!`, `issuer String?`, `issued_at DateTime?`, `expires_at DateTime?`, `credential_id String?`.
- `ck_certification_expires_after_issued` · `idx_certification_profile`
- Dedupe de certificação (nome+issuer normalizados) feita na camada de aplicação (NULLs em unique do Postgres não colidem).

**`language`**: `id`, `language String!` (literal como no CV), `language_normalized String!` (derivado determinístico: N-5 + casefold/lowercase + remoção de acento + collapse spaces), `proficiency Enum LanguageProficiency?`.
- `uq_language_profile_language (profile_id, language_normalized)`

**`summary_variant`** (A3): `id` uuid PK, `profile_id` → profile!, `resume_original_id` ⇉ resume_original, `text String!` (literal; só texto existente/importado/confirmado pelo usuário — sem geração livre), `is_primary Boolean! default false`, `edited_by_user Boolean! default false`, `source_refs Json?` (`SourceRef[]`), `created_at/updated_at`.
- `idx_summary_variant_profile (profile_id)`
- `uq_summary_variant_primary (profile_id) WHERE is_primary = true` (partial unique — SQL manual na migration; garante no máximo 1 primary por perfil)
- Regra anti-invenção: `set-summary-variant` no tailoring só referencia `summary_variant.id` existente do perfil; se não houver variante, operação omitida (TP-3).

### 2.4 `job_source`
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| adapter_id | String | id do `JobSourceAdapter` (SPEC-automation §1) |
| name | String | exibição |
| kind | Enum `JobSourceKind` | scraper/api/rss |
| enabled | Boolean default true | |
| config | Json | validado pelo zod do adaptador |
| adapter_version | String? | última versão usada |
| last_discovery_at | DateTime? | |
| created_at / updated_at | DateTime | |

- `uq_job_source_adapter (adapter_id)`

### 2.5 `job`
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| job_source_id | uuid → job_source | |
| external_id | String | id na origem |
| title | String | |
| company | String | |
| url_raw | String | como coletado |
| url_canonical | String | SPEC-automation §5.1 |
| fingerprint | String | sha256 `url\|sourceId\|urlCanonical` (§5.2) |
| content_fingerprint | String | sha256 title+company+postedDate (§5.3) |
| location | String? | |
| work_mode | Enum `WorkMode` default unknown | |
| contract_type | Enum `ContractType`? | |
| seniority_level | Enum `SeniorityLevel`? | |
| posted_at | DateTime? | |
| description_text | String? | |
| requirements_text | String? | |
| status | Enum `JobStatus` default discovered | |
| raw_payload | Json? | `RawJob.payload` (auditoria) |
| first_seen_at | DateTime | |
| last_seen_at | DateTime | atualizado no dedupe hit (DD-1) |
| closed_at | DateTime? | |
| created_at / updated_at | DateTime | |

- `uq_job_fingerprint (fingerprint)` — **dedupe primário**
- `uq_job_source_external (job_source_id, external_id)` — **dedupe por origem**
- `idx_job_content_fingerprint (content_fingerprint)` — agrupar cross-posting (DD-2)
- `idx_job_status_created (status, created_at desc)` · `idx_job_posted (posted_at)` · `idx_job_source (job_source_id)`
- `ck_job_last_seen_after_first`: `last_seen_at >= first_seen_at`

### 2.6 `job_analysis`
Histórico imutável de análises (uma linha por execução distinta).

| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| job_id | uuid → job | |
| profile_id | uuid → profile | |
| score | Int | |
| eligibility | Enum `EligibilityDecision` | |
| breakdown | Json | `ScoreBreakdown` |
| requirements | Json | `ExtractedRequirement[]` |
| matches | Json | `RequirementMatch[]` |
| blockers | Json | `Blocker[]` |
| explanation | String | |
| matcher_version | String | |
| taxonomy_version | String | |
| profile_snapshot_hash | String | |
| warnings | Json? | |
| created_at | DateTime | (análise é imutável: sem updated_at de conteúdo) |

- `ck_job_analysis_score`: `score BETWEEN 0 AND 100`
- `uq_job_analysis_dedupe (job_id, matcher_version, profile_snapshot_hash)` — impede reanálise idêntica (idempotência do handler `analyze:{jobId}`)
- `idx_job_analysis_job_created (job_id, created_at desc)` — "última análise" = primeira linha

### 2.7 `tailored_resume`
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| resume_original_id | uuid → resume_original | **NOT NULL** (invariante TB-1) |
| profile_id | uuid → profile | |
| job_id | uuid → job | **NOT NULL** (TB-1) |
| job_analysis_id | uuid → job_analysis | análise que motivou |
| template_id | String | |
| template_version | String | semver |
| plan | Json | `TailoringPlan` completo |
| plan_hash | String | sha256 |
| inputs_hash | String | sha256 (reprodutibilidade) |
| file_path | String? | gerado após render |
| file_hash | String? | sha256 do arquivo |
| format | Enum `ResumeFormat` (pdf/docx)? | |
| integrity_check | Json? | `IntegrityCheck` |
| status | Enum `TailoredResumeStatus` default planned | |
| created_at / updated_at | DateTime | |

- `uq_tailored_resume_dedupe (resume_original_id, job_id, template_version, plan_hash)`
- `idx_tailored_resume_job (job_id)` · `idx_tailored_resume_status (status)`
- `ck_tailored_rendered_has_file`: `status IN ('planned','failed') OR file_path IS NOT NULL`

### 2.8 `application`
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| profile_id | uuid → profile | |
| job_id | uuid → job | |
| tailored_resume_id | uuid → tailored_resume | **NOT NULL** (TB-2; só `status='validated'` — IC-1, checado na aplicação) |
| status | Enum `ApplicationStatus` default draft | máquina de estados SPEC-shared §2 |
| mode | Enum `ApplicationMode` | manual/approved/auto |
| paused_reason | String? | quando status=paused: valor de `ApplyState` ou `'kill_switch'` |
| fail_reason | Json? | `{code,message}` |
| submitted_at | DateTime? | |
| confirmed_at | DateTime? | |
| confirmation | Json? | `ConfirmationResult` (imutável após gravado — CF-4) |
| last_task_run_id | uuid ⇉ task_run? | FK deferred (task_run criada depois; nullable para evitar ciclo de inserção) |
| created_at / updated_at | DateTime | |

- **`uq_application_job_profile (job_id, profile_id)`** — prevenção de duplicidade: uma linha por vaga/perfil; re-tentativa **reusa a linha** via transição de status (SPEC-shared §2), nunca INSERT novo.
- `idx_application_status (status)` · `idx_application_profile_created (profile_id, created_at desc)`
- `ck_application_submitted_confirmed` (SQL manual): `status <> 'submitted' OR (confirmed_at IS NOT NULL AND submitted_at IS NOT NULL AND confirmation IS NOT NULL AND confirmation->>'confirmed' = 'true' AND jsonb_typeof(confirmation->'evidence') = 'array' AND jsonb_array_length(confirmation->'evidence') > 0)` — **submitted exige confirmação real + evidência não vazia** no nível do banco
- `ck_application_paused_reason`: `status <> 'paused' OR paused_reason IS NOT NULL`

### 2.9 `application_event` (append-only)
| coluna | tipo | notas |
|---|---|---|
| id | BigInt PK autoincrement | alto volume (ADR-0002) |
| application_id | uuid → application | |
| type | String | ex.: `application.status_changed` (mesmo vocabulário de SPEC-shared §4) |
| from_status | Enum ApplicationStatus? | |
| to_status | Enum ApplicationStatus? | |
| actor | Enum `Actor` | user/system/worker/automation |
| task_run_id | uuid ⇉ task_run? | |
| payload | Json? | sem PII/conteúdo de CV |
| created_at | DateTime | |

- `idx_application_event_app (application_id, id)` · `idx_application_event_created (created_at)` (limpeza pela maintenance)
- Sem UPDATE/DELETE na aplicação (append-only; repositório não expõe update).

### 2.10 `automation_log` (append-only)
| coluna | tipo | notas |
|---|---|---|
| id | BigInt PK | |
| task_run_id | uuid ⇉ task_run? | |
| application_id | uuid ⇉ application? | |
| job_source_id | uuid ⇉ job_source? | |
| adapter_id | String | |
| adapter_version | String? | |
| step | String | 'start','detect_state','fill','submit','confirm',… |
| state | Enum `ApplyState`? | estado detectado |
| level | Enum `LogLevel` (debug/info/warn/error) | |
| message | String | **sem** credenciais/cookies/conteúdo de CV (ADR-0004 §6) |
| evidence_path | String? | referência a arquivo, nunca inline |
| created_at | DateTime | |

- `idx_automation_log_task (task_run_id)` · `idx_automation_log_app (application_id, created_at)` · `idx_automation_log_created (created_at)`

### 2.11 `task_run` (fonte auditável de execução — ADR-0003 §3/§4)
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| queue | Enum `QueueName` | discover/analyze/tailor/apply/maintenance |
| idempotency_key | String | determinística por intenção de execução (ex.: `analyze:{jobId}`, `apply:{applicationId}`) |
| attempt_seq | Int default 1 | 1 = primeira execução; re-tentativa explícita humana/manual incrementa (`2,3,...`) criando nova linha |
| bullmq_job_id | String? | id do job na fila; derivado da intenção: `<idempotency_key>` (seq 1) ou `<idempotency_key>:<attempt_seq>` (requeue explícito) |
| status | Enum `TaskRunStatus` default queued | |
| attempts | Int default 0 | tentativas internas do worker/BullMQ para a mesma linha |
| progress | Int? | 0..100 |
| payload | Json? | cópia sem dados sensíveis |
| job_id | uuid ⇉ job? | ref de domínio |
| application_id | uuid ⇉ application? | |
| job_source_id | uuid ⇉ job_source? | |
| error | Json? | `{code,message,retryable,cause?}` |
| queued_at | DateTime | |
| started_at | DateTime? | |
| finished_at | DateTime? | |
| last_heartbeat_at | DateTime? | varredura de stuck (boot do worker) |
| created_at / updated_at | DateTime | |

- `uq_task_run_idempotency (queue, idempotency_key, attempt_seq)` — impede duplicata acidental da mesma intenção+tentativa; **permite** nova linha para re-tentativa explícita (attempt_seq incrementado). Dedupe de "já em fila/ativo" é responsabilidade do BullMQ via jobId estável da intenção (seq 1) / jobId derivado (seq>1). Re-tentativa automática da fila NÃO cria nova linha (usa `attempts`/retries do BullMQ conforme política da fila; `apply` = 0 retries).
- `idx_task_run_stuck (status, last_heartbeat_at)` — recuperação de stuck
- `idx_task_run_queue_created (queue, created_at desc)`
- `ck_task_run_progress`: `progress IS NULL OR (progress BETWEEN 0 AND 100)`
- `ck_task_run_attempt_seq`: `attempt_seq >= 1`

### 2.12 `settings` (chave/valor global)
| coluna | tipo | notas |
|---|---|---|
| key | String PK | ex.: `kill_switch`, `matching.weights` (SPEC-shared §5; mapa completo em `SPEC-api-profile-resume` §3.5) |
| value | Json | validado por zod na escrita (API única); cada chave tem schema próprio (ex.: `MatchingWeightsSchema`, `DiscoverySettingsSchema`, `TailoringConfigSchema`) |
| updated_by | Enum `Actor` | **`system`** (seed/migração) ou **`user`** (PUT da API); **nunca** `'api'` (B1; origem ≠ ator) |
| created_at / updated_at | DateTime | |

- **Fonte única dos defaults (M2):** `DEFAULT_SETTINGS`/`DEFAULT_MATCHING_WEIGHTS`/`DEFAULT_TAILORING_CONFIG` em `@autojob/shared` (`schemas.ts`). O seed (`packages/db/prisma/seed.ts`) importa `DEFAULT_SETTINGS` de `@autojob/shared` — `packages/db` passa a depender desse workspace — e insere apenas chaves ausentes (`updated_by='system'`), nunca sobrescrevendo linhas `updated_by='user'`.
- **Normalização de legado (migração 0002):** linhas `updated_by='system'` com `matching.weights` antigo (5 chaves) ou `tailoring.config` divergente (`maxExperiences=5`, `maxSkillsListed=20`, `orderExperiencesBy='recency'`, etc.) são atualizadas para os defaults de `@autojob/shared` (JSON literais determinísticos); linhas `updated_by='user'` não são tocadas.
- Valores persistidos seguem os tipos da tabela §5 de `SPEC-shared` (ex.: `kill_switch` boolean; `apply.paused_queues` array de `QueueName`; `tailoring.config` objeto de 6 campos).
- Teste de drift (PR-4): literais da migração/seed devem ser deep-equal aos defaults de `@autojob/shared`.

### 2.13 `platform_session`
| coluna | tipo | notas |
|---|---|---|
| id | uuid PK | |
| adapter_id | String | plataforma (ex.: 'gupy') |
| user_data_dir | String | `storage/sessions/<adapterId>/` (gitignored) |
| status | Enum `PlatformSessionStatus` default unknown | |
| last_checked_at | DateTime? | health check (maintenance) |
| locked_at | DateTime? | |
| locked_by_task_run_id | uuid ⇉ task_run? | lock durante apply (SS-2) |
| notes | String? | |
| created_at / updated_at | DateTime | |

- `uq_platform_session_adapter (adapter_id)`
- **Nenhuma coluna de credencial/cookie/storage_state** — SS-1 (SPEC-automation §3): sessão vive só no browser profile em disco.

---

## 3. Invariantes de banco (resumo)

| # | Invariante | Mecanismo |
|---|---|---|
| TB-1 | `tailored_resume` referencia `resume_original` **e** `job` | FKs NOT NULL |
| TB-2 | `application` referencia `job` **e** `tailored_resume` | FKs NOT NULL |
| TB-3 | `application.tailored_resume.job_id == application.job_id` | validação em repositório (transação) como defesa obrigatória + teste de repositório. Melhoria opcional (v1.1): adicionar `uq_tailored_resume_id_job (id, job_id)` em `tailored_resume` e FK composta `(tailored_resume_id, job_id)` em `application` para reforço no DB sem denormalizar dado duplicado além da FK. |
| TB-4 | 1 candidatura por vaga/perfil | `uq_application_job_profile` |
| TB-5 | submitted ⇔ confirmação+evidência | `ck_application_submitted_confirmed` |
| TB-6 | vaga única por fingerprint e por (fonte, external_id) | uniques de `job` |
| TB-7 | análise não duplica para mesmos inputs | `uq_job_analysis_dedupe` |
| TB-8 | eventos/logs append-only | repositórios sem update/delete; limpeza só via `maintenance` por `created_at`. `application_event` e `automation_log` **não têm `updated_at`** (append-only puro). `job_analysis` é imutável (sem `updated_at` de conteúdo). `task_run` é mutável de estado (tem `updated_at`) — não é log append-only. |
| TB-9 | score 0..100, progress 0..100, datas coerentes | CHECKs |

Deleções: `job`/`application` **não** usam cascade a partir de `profile` (rastreabilidade); exclusão de dados do usuário = operação dedicada futura (ADR próprio, LGPD). FKs de logs (`automation_log`, `application_event`) usam `ON DELETE CASCADE` apenas para suas entidades-mãe de domínio quando aceitável (application_event → application: cascade; job_analysis → job: RESTRICT).

## 4. Migrations e seed (para T-0008/T-0012)

- Migration inicial única `0001_init` gerada pelo Prisma para estrutura base; **CHECKs e constraints parciais/funcionais NÃO são expressáveis no `schema.prisma`** e devem ser aplicados via SQL manual na migration (gerar com `prisma migrate dev --create-only`/editar SQL; revisar diff). Política anti-drift: toda constraint SQL manual é listada abaixo e espelhada em comentário no `schema.prisma`; teste de integração (T-0012) valida presença das constraints no banco.
- Constraints SQL manual (CHECK/partial/functional) neste v1 (+ 0002):
  - CHECKs: `ck_experience_end_after_start`, `ck_experience_current_open`, `ck_education_end_after_start`, `ck_certification_expires_after_issued`, `ck_job_last_seen_after_first`, `ck_job_analysis_score`, `ck_tailored_rendered_has_file`, `ck_application_submitted_confirmed`, `ck_application_paused_reason`, `ck_task_run_progress`, `ck_task_run_attempt_seq`, **`ck_resume_original_review_revision`** (0002: `review_revision >= 0`).
  - Unique parcial: `uq_summary_variant_primary (profile_id) WHERE is_primary = true`.
  - Uniques/índices padrão (`@@unique`/`@@index`) e FKs: mapeáveis no Prisma.
- Enums Prisma com **mesmos nomes/valores** de SPEC-shared §1 (mapeamento `ApplicationStatus` ↔ enum `ApplicationStatus`).

### 4.1 Migração aditiva `0002_resume_review` (Fase 1 — pré-requisito de T-0015)
- **Schema (espelhar em `schema.prisma`):** `resume_original.parsed_data Json?`; `resume_original.review_revision Int @default(0)` (NOT NULL); CHECK `ck_resume_original_review_revision`.
- **Normalização determinística e idempotente de dados legados (SQL manual na 0002):**
  1. **Paths (M3):** `UPDATE resume_original SET file_path = regexp_replace(file_path, '^storage/', ''), raw_text_path = CASE WHEN raw_text_path IS NULL THEN NULL ELSE regexp_replace(raw_text_path, '^storage/', '') END WHERE file_path LIKE 'storage/%' OR raw_text_path LIKE 'storage/%';`
  2. **Settings de seed (M2):** para linhas `updated_by = 'system'`, substituir `matching.weights` por `DEFAULT_MATCHING_WEIGHTS` e `tailoring.config` por `DEFAULT_TAILORING_CONFIG` (JSON literais exatos de `SPEC-api-profile-resume` §3.4) quando `value IS DISTINCT FROM` o default. Linhas `updated_by <> 'system'` não são tocadas.
  3. **`source_refs` de seed inválidos (M12):** em `skill`, `language`, `summary_variant` (e demais tabelas canônicas com `source_refs`), linhas cujo `source_refs` não valide como `SourceRef[]` (ex.: `{section, evidence}`) são reescritas deterministicamente: com `resume_original_id NOT NULL` ⇒ `[{ resumeOriginalId: resume_original_id, section: <seção canônica>, rawExcerpt: <campo literal primário>, confidence: 'high' }]` (`skill`/`language`/`summary`; campo primário `name`/`language`/`text`); com `resume_original_id IS NULL` ⇒ `[]` e `edited_by_user = true`. Arrays já válidos são preservados.
- **Seed (`packages/db/prisma/seed.ts`):**
  - Importa `DEFAULT_SETTINGS` de `@autojob/shared` (adicionar dependência de workspace em `packages/db/package.json`) e deriva os valores das 10 chaves (`SPEC-api-profile-resume` §3.5); insere apenas chaves ausentes com `updatedBy:'system'`.
  - `resume_original` sintético: `file_path = 'resumes/original/fixture-resume-original-0001.pdf'`, `raw_text_path = 'resumes/raw/fixture-resume-original-0001.txt'` (POSIX relativos ao root, sem `storage/`); `parsed_data` permanece `null` (legado tolerado: GET retorna sem `parsedResume`/`review`, `reviewRevision: 0`, status `confirmed`).
  - `source_refs` válidos usando o `resumeOriginal.id` real: skill `[{ resumeOriginalId, section:'skills', rawExcerpt:'TypeScript', confidence:'high' }]`; language `rawExcerpt:'Inglês'`, `section:'language'`; summary `rawExcerpt:'Resumo fictício confirmado pelo usuário.'`, `section:'summary'`.
- **Testes de drift/contrato (PR-4):** (a) literais do seed/migração deep-equal a `DEFAULT_SETTINGS`/`DEFAULT_MATCHING_WEIGHTS`/`DEFAULT_TAILORING_CONFIG` de `@autojob/shared`; (b) `SourceRef[]` do seed validam em `SourceRefSchema`; (c) paths do seed passam em `resolveStoredPath` e não têm prefixo `storage/`; (d) aplicar 0002 sobre DB com seed legado corrige paths/weights/tailoring/source_refs e é idempotente.

### 4.2 Seed base (ADR-0002 §4)
- 1 profile fictício, 1 resume_original sintético, itens canônicos fake (com `source_refs` válido), 1 job_source (`adapter_id='fixture-local'`), 3 jobs de fixture, settings derivados de `DEFAULT_SETTINGS`. Idempotente por upsert em chaves naturais (`email`, `adapter_id`, `key`, `file_hash`); nunca sobrescreve `settings.updated_by='user'`.
- Índices de FK: toda FK sem unique próprio ganha índice (listados acima); revisão no T-0012.

## 5. Compatibilidade

- Colunas/enums novos (aditivos) ⇒ migration `ALTER TABLE ADD COLUMN`/`ADD VALUE`; sem backfill obrigatório no MVP (registrar quando necessário). A **`0002_resume_review`** é totalmente aditiva (`parsed_data` nullable, `review_revision` default 0, CHECK) e inclui apenas normalizações determinísticas/idempotentes de dados legados conhecidos (paths/settings `updated_by='system'`/`source_refs` de seed — §4.1), sem alterar histórico de eventos nem linhas `updated_by='user'`.
- Renomear/remover coluna ou valor de enum ⇒ breaking: ADR + migration com plano de dados (histórico em `application_event`/`task_run` nunca é reescrito).
- `Json` columns têm schema zod versionado em `packages/shared` (`resume.ts`/`review.ts`/`schemas.ts`); leitura tolerante a campos desconhecidos (forward-compat), escrita estrita. `resume_original.parsed_data` é validado por `ResumeDraftDataSchema`; major desconhecido/corrupção no estado persistido ⇒ `CONFIG_INVALID` 500 na API (B6).
- `education.location` permanece no schema como coluna reservada (não usada na Fase 1 — B4); removê-la ou passar a usá-la exigirá emenda/ADR.
- `review_revision` é o token de concorrência otimista de `PATCH /review` e `POST /confirm`; confirm **não** incrementa (B5, ADR-0005).

## 6. Riscos/notas

- `Json` para estruturas grandes (`plan`, `matches`) simplifica o v1; se houver necessidade de consulta relacional sobre itens do plano/matches, normalizar em tabelas próprias via ADR.
- `content_fingerprint` não é unique de propósito (cross-posting legítimo, DD-2).
- `last_task_run_id` em `application` cria referência circular application↔task_run; mitigada por FK nullable + ordem de inserção (task_run primeiro, update depois).
