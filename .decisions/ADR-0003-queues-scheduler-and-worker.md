# ADR-0003 — Filas, Scheduler e Worker (BullMQ + Redis)

## Status
Aceita

## Data
2026-12-28

## Contexto
O AutoJob executa trabalho em background, independente de aba de navegador: descoberta de vagas agendada, análise, tailoring, candidatura via Playwright e manutenção. Requisitos:

- Jobs agendados recorrentes (discovery periódico).
- Retries com backoff, concorrência controlada, heartbeats e recuperação de tasks presas (stuck).
- Idempotência (não duplicar candidatura/discovery).
- Kill switch para pausar tudo rapidamente (falha segura: CAPTCHA/MFA/DOM inesperado).
- Ambiente: Docker disponível; stack já planejada com BullMQ + Redis.

## Decisão

### 1. Tecnologia: **BullMQ sobre Redis 7**

- Redis como único backend de filas (serviço `redis:7-alpine` no `docker-compose.yml` da raiz, volume nomeado `redisdata`, porta 6379).
- **Um único processo worker** (`apps/worker`) hospedando todas as Workers e o scheduler. Múltiplos consumidores/replicas ficam para quando houver necessidade real de escala — a arquitetura permite (BullMQ é horizontal por design) sem mudança de contrato.
- Justificativa de processo único: Playwright com sessões persistentes por plataforma exige estado de browser local e controle de concorrência fino; um processo simplifica heartbeats, kill switch e observabilidade.

### 2. Filas nomeadas (fixas, versionadas)

| Fila | Produtor | Concorrência | Retry/backoff |
|---|---|---|---|
| `discover` | scheduler (repeatable) / api | 2 | 3x, exponential 30s base, max 5min |
| `analyze` | discover / api | 4 | 3x, exponential 10s |
| `tailor` | analyze / api | 2 | 2x, exponential 15s |
| `apply` | api (aprovação) / analyze (modo auto) | **1** | **0 retries automáticos** (requeue manual explícito) |
| `maintenance` | scheduler (repeatable) | 1 | 2x, fixed 60s |

- `apply` com concorrência 1 e sem retry automático: candidatura é efeito colateral irreversível; falhou → status `failed` + evidência + decisão humana. Nunca re-tentar submit automaticamente (risco de duplicação).
- Repeatable jobs: `discover` a cada N minutos (config em `settings`), `maintenance` diário (limpeza de logs/sessões expiradas/vagas stale). Repeatables usam cron/interval com **job id determinístico** (`repeat key`) para não duplicar ao reiniciar o worker.

### 3. Idempotência

- Todo job carrega `idempotencyKey` no payload, derivada deterministicamente:
  - discover: `discover:{jobSourceId}:{criteriaHash}:{windowDate}`
  - analyze/tailor: `analyze:{jobId}` / `tailor:{jobId}:{profileVersion}`
  - apply: `apply:{jobId}:{tailoredResumeId}`
- Job ID do BullMQ = `idempotencyKey` → dedupe nativo na adição (jobId existente não duplica).
- Handlers additionally registram `task_run` no Postgres (status: queued/running/succeeded/failed) — fila é transporte, **Postgres é a fonte de verdade auditável** (requisito de rastreabilidade).

### 4. Heartbeats e recuperação de stuck tasks

- Handlers longos (discovery, apply) atualizam `progress` do job (BullMQ `job.updateProgress`) a cada passo significativo + heartbeat em `task_run.last_heartbeat_at` no Postgres (intervalo máx. 60s).
- **Stalled jobs**: config BullMQ `stalledInterval: 30_000`, `maxStalledCount: 1` — job stalled volta para ativa automaticamente; se estourar `maxStalledCount`, vai para failed com reason `stalled`.
- No boot do worker: varredura de `task_run` com status `running` e heartbeat vencido (>3 min) → marca `failed(reason=worker_restart)` e, para filas idempotentes (`discover/analyze/tailor`), re-enqueue; para `apply`, **nunca** re-enqueue automático (apenas alerta no dashboard).
- Graceful shutdown: `SIGTERM` → `worker.close()` (aguarda job ativo até 30s), browser contexts fechados, task_run marcado para recuperação no próximo boot.

### 5. Pause / Kill switch

- Camadas (todas determinísticas, sem rede externa):
  1. **Global**: flag `settings.kill_switch` (Postgres) consultada pelo worker a cada job iniciado e por heartbeat (jobs longos checam e abortam de forma segura: fecha browser, marca `paused`).
  2. **Por fila**: `queue.pause()` via endpoint da API (`POST /admin/queues/:name/pause`), refletido no dashboard.
  3. **Automático**: handler de `apply` que detectar `captcha|mfa|unknown` (contrato `ApplyAdapter.detectState`) seta pause na fila `apply` + registra evento — falha segura por design.
- Resume igualmente explícito (API/dashboard), com auditoria em `application_event`/logs.

### 6. Docker e ambientes

- Dev: `docker-compose.yml` raiz sobe `postgres` + `redis`; worker roda em host (`npm run -w apps/worker dev`, tsx watch) para facilitar debug de Playwright.
- Prod-like: compose com `apps/worker` containerizado (Playwright image oficial `mcr.microsoft.com/playwright`), mesma `REDIS_URL`/`DATABASE_URL` via env.
- Redis **sem** persistência AOF para filas (estado de trabalho durável vive no Postgres via `task_run`); volume apenas para sobreviver a restarts de container.

## Alternativas consideradas
1. **pg-boss (filas no Postgres)** — menos infraestrutura (sem Redis); rejeitado: BullMQ já estava na stack planejada, oferece stalled detection, repeatables e rate limiting maduros; Redis separado é custo operacional aceitável.
2. **Múltiplos processos consumidores desde o início** — rejeitado: Playwright com perfis de sessão persistentes por plataforma complica concorrência entre processos (locks de user-data-dir); YAGNI — escalar depois é trivial com BullMQ.
3. **node-cron dentro da API** — rejeitado: mistura responsabilidades, sem retries/backoff/observabilidade de jobs, e a API não deve depender de navegador nem executar trabalho longo.
4. **Retry automático em `apply`** — rejeitado explicitamente: risco de candidatura duplicada viola integridade do produto.

## Consequências
- Positivas: execução background confiável e auditável; dedupe nativo por jobId; kill switch em 3 camadas; recuperação automática de stuck sem duplicar efeitos colaterais.
- Negativas/riscos: Redis é mais um serviço no compose (mitigado: estado durável no Postgres, Redis descartável); stalled detection em jobs Playwright longos exige tuning de `lockDuration` (iniciar com 120s e ajustar por medição em `task_run`).
- Contratos derivados (payloads de job por fila, schemas zod em `packages/shared`) devem ser especificados em `.specs/` antes da implementação da Fase 1.
