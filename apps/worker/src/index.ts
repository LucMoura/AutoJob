/**
 * apps/worker — scheduler + consumidores BullMQ (ADR-0003).
 * Bootstrap T-0010: placeholder puro, SEM BullMQ ainda.
 */

export const WORKER_BOOT_MESSAGE = 'worker boot';

export function boot(): string {
  return WORKER_BOOT_MESSAGE;
}
