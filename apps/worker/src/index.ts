/**
 * @autojob/worker — scheduler + consumidores BullMQ (ADR-0003).
 */

export {
  DISCOVER_QUEUE_NAME,
  DISCOVER_CONCURRENCY,
  DISCOVER_DEFAULT_JOB_OPTIONS,
  DISCOVER_WORKER_OPTIONS,
  APPLY_QUEUE_NAME,
  APPLY_CONCURRENCY,
  APPLY_DEFAULT_JOB_OPTIONS,
  APPLY_WORKER_OPTIONS,
  buildDiscoverJobId,
  buildApplyJobId,
} from './queues.js';
export { createDiscoveryHandler, DiscoveryError } from './discovery.js';
export type {
  AdapterRegistry,
  DiscoverJobData,
  DiscoverJobResult,
  DiscoveryHandlerDeps,
} from './discovery.js';
export {
  createDiscoverQueue,
  scheduleDiscovery,
  enqueueDiscoveryOnce,
  DISCOVER_REPEAT_SLOT,
  DISCOVER_ONCE_SLOT,
  DISCOVER_REPEAT_JOB_NAME,
  DISCOVER_ONCE_JOB_NAME,
} from './scheduler.js';
export type { ScheduleDiscoveryInput, EnqueueDiscoveryOnceInput } from './scheduler.js';
export { createApplyHandler } from './apply.js';
export type { ApplyJobPayload, ApplyHandlerDeps, ApplyRunResult } from './apply.js';
export {
  startTaskRun,
  heartbeatTaskRun,
  finishTaskRun,
  recoverStuckTaskRuns,
} from './task-runs.js';
