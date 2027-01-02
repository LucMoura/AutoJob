/**
 * Filas BullMQ (ADR-0003).
 * - discover: concorrência 2, retry 3x exponential 30s base.
 * - apply: sem retry automático (não implementado neste MVP).
 *
 * JobId BullMQ = idempotencyKey. Repeatable jobs usam jobId determinístico.
 */

export const DISCOVER_QUEUE_NAME = 'discover' as const;
export const APPLY_QUEUE_NAME = 'apply' as const;

export const DISCOVER_CONCURRENCY = 2;
export const APPLY_CONCURRENCY = 1;

export const APPLY_DEFAULT_JOB_OPTIONS = {
  attempts: 1, // sem retry automático (ADR-0003)
  backoff: undefined,
} as const;

export const APPLY_WORKER_OPTIONS = {
  concurrency: APPLY_CONCURRENCY,
  lockDuration: 300_000, // apply pode envolver browser/assistido
  stalledInterval: 60_000,
  maxStalledCount: 1,
} as const;

export function buildApplyJobId(applicationId: string): string {
  // BullMQ não permite ':' em custom jobId
  return `apply-${applicationId}`;
}

export const DISCOVER_DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: 'exponential' as const,
    delay: 30_000,
  },
} as const;

/** Opções default do worker BullMQ para a fila discover (ADR-0003 §4). */
export const DISCOVER_WORKER_OPTIONS = {
  concurrency: DISCOVER_CONCURRENCY,
  lockDuration: 120_000,
  stalledInterval: 30_000,
  maxStalledCount: 1,
} as const;

/**
 * Monta um jobId determinístico para repeatable/discovery.
 * Usado como idempotencyKey (= jobId BullMQ) para evitar duplicidade de agendamento.
 */
export function buildDiscoverJobId(adapterId: string, slot: string): string {
  return `discover:${adapterId}:${slot}`;
}
