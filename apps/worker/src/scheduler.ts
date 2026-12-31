/**
 * Producer/scheduler da fila `discover` (T-0034).
 * - Cria Queue com defaultJobOptions do ADR-0003.
 * - Agenda repeatable determinístico (sem duplicidade por adapter).
 * - Enfileira execução manual única com jobId determinístico.
 *
 * Sem IA/LLM. Não loga payload sensível.
 */

import { Queue } from 'bullmq';
import type { ConnectionOptions, JobsOptions } from 'bullmq';
import { DISCOVER_DEFAULT_JOB_OPTIONS, DISCOVER_QUEUE_NAME, buildDiscoverJobId } from './queues.js';
import type { DiscoverJobData } from './discovery.js';

export const DISCOVER_REPEAT_SLOT = 'repeat' as const;
export const DISCOVER_ONCE_SLOT = 'once' as const;
export const DISCOVER_REPEAT_JOB_NAME = 'discover.repeat' as const;
export const DISCOVER_ONCE_JOB_NAME = 'discover.once' as const;

export interface ScheduleDiscoveryInput {
  adapterId: string;
  criteria: DiscoverJobData['criteria'];
  intervalMs: number;
}

export interface EnqueueDiscoveryOnceInput {
  adapterId: string;
  criteria: DiscoverJobData['criteria'];
  /** Slot usado para compor o jobId determinístico. Default: 'once'. */
  slot?: string;
}

export function createDiscoverQueue(connection: ConnectionOptions): Queue<DiscoverJobData> {
  return new Queue<DiscoverJobData>(DISCOVER_QUEUE_NAME, {
    connection,
    defaultJobOptions: DISCOVER_DEFAULT_JOB_OPTIONS as JobsOptions,
  });
}

function assertAdapterId(adapterId: string): string {
  const normalized = adapterId?.trim();
  if (!normalized) {
    throw new Error('adapterId is required');
  }
  return normalized;
}

function assertIntervalMs(intervalMs: number): number {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new Error('intervalMs must be a positive number');
  }
  return Math.floor(intervalMs);
}

/**
 * Agenda discovery repeatable com jobId determinístico.
 * Reagendar com o mesmo adapterId reaproveita o mesmo jobId (idempotente no scheduler).
 */
export async function scheduleDiscovery(
  queue: Queue<DiscoverJobData>,
  input: ScheduleDiscoveryInput,
) {
  const adapterId = assertAdapterId(input.adapterId);
  const intervalMs = assertIntervalMs(input.intervalMs);
  const jobId = buildDiscoverJobId(adapterId, DISCOVER_REPEAT_SLOT);

  return queue.add(
    DISCOVER_REPEAT_JOB_NAME,
    { adapterId, criteria: input.criteria, idempotencyKey: jobId },
    {
      jobId,
      repeat: { every: intervalMs },
    },
  );
}

/**
 * Enfileira um discovery manual (uma vez) com jobId determinístico.
 */
export async function enqueueDiscoveryOnce(
  queue: Queue<DiscoverJobData>,
  input: EnqueueDiscoveryOnceInput,
) {
  const adapterId = assertAdapterId(input.adapterId);
  const slot = (input.slot ?? DISCOVER_ONCE_SLOT).trim() || DISCOVER_ONCE_SLOT;
  const jobId = buildDiscoverJobId(adapterId, slot);

  return queue.add(
    DISCOVER_ONCE_JOB_NAME,
    { adapterId, criteria: input.criteria, idempotencyKey: jobId },
    { jobId },
  );
}
