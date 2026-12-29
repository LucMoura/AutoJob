/**
 * Máquina de estados de ApplicationStatus — SPEC-shared-types-and-events §2.
 * Função pura: fonte da verdade para validação de transições (core/domain).
 */

import { ApplicationStatus } from './enums.js';
import type { ApplicationStatus as ApplicationStatusType } from './enums.js';

/**
 * Tabela de transições permitidas (de -> para[]).
 * ST-1: transição fora da tabela => CONFLICT (APPLICATION_INVALID_TRANSITION).
 * ST-3: `submitted` é terminal (não regride).
 */
export const ALLOWED_APPLICATION_TRANSITIONS: Readonly<
  Record<ApplicationStatusType, readonly ApplicationStatusType[]>
> = {
  [ApplicationStatus.DRAFT]: [ApplicationStatus.PENDING_APPROVAL, ApplicationStatus.CANCELLED],
  [ApplicationStatus.PENDING_APPROVAL]: [ApplicationStatus.APPROVED, ApplicationStatus.CANCELLED],
  [ApplicationStatus.APPROVED]: [ApplicationStatus.IN_PROGRESS, ApplicationStatus.CANCELLED],
  [ApplicationStatus.IN_PROGRESS]: [
    ApplicationStatus.SUBMITTED,
    ApplicationStatus.PAUSED,
    ApplicationStatus.FAILED,
    ApplicationStatus.CANCELLED,
  ],
  [ApplicationStatus.PAUSED]: [
    ApplicationStatus.IN_PROGRESS,
    ApplicationStatus.FAILED,
    ApplicationStatus.CANCELLED,
  ],
  [ApplicationStatus.FAILED]: [ApplicationStatus.PENDING_APPROVAL, ApplicationStatus.CANCELLED],
  [ApplicationStatus.CANCELLED]: [ApplicationStatus.PENDING_APPROVAL],
  [ApplicationStatus.SUBMITTED]: [],
} as const;

/** Retorna true se a transição de status de candidatura é permitida. */
export function canTransitionApplicationStatus(
  from: ApplicationStatusType,
  to: ApplicationStatusType,
): boolean {
  const allowed = ALLOWED_APPLICATION_TRANSITIONS[from];
  return allowed.includes(to);
}
