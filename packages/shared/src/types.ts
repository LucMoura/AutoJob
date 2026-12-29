/**
 * DTOs e tipos compartilhados — SPEC-shared-types-and-events §3/§4.
 * Fonte única (sem duplicar interface à mão em outros packages).
 */

import type {
  Actor,
  ApplicationMode,
  ApplicationStatus,
  ApplyState,
  ContractType,
  EligibilityDecision,
  EvidenceType,
  JobStatus,
  QueueName,
  ResumeFormat,
  ResumeOriginalStatus,
  SeniorityLevel,
  TailoredResumeStatus,
  TaskRunStatus,
  WorkMode,
} from './enums.js';
import type { MatchingWeightKey } from './schemas.js';

// --- Matching (referenciado por JobAnalysisDto; SPEC-core-matching §5.2) ---
export interface ScoreDimension {
  key: MatchingWeightKey | string;
  weight: number;
  score: number;
  contribution: number;
  requirementIds: string[];
  neutral: boolean;
}

export interface ScoreBreakdown {
  total: number;
  dimensions: ScoreDimension[];
}

export type BlockerReason = 'missing_hard_gate' | 'unknown_hard_gate' | 'overqualify_not_supported';

export interface Blocker {
  requirementId: string;
  reason: BlockerReason;
  text: string;
  resolutionHint?: string;
}

// --- Evidência/Confirmação (SPEC-automation §4) ---
export interface Evidence {
  type: EvidenceType;
  path?: string;
  value?: string;
  hash: string;
  capturedAt: string;
  label: string;
}

export type ConfirmationMethod =
  | 'success_marker'
  | 'success_url'
  | 'email_receipt'
  | 'application_listed'
  | 'none';

export interface ConfirmationResult {
  confirmed: boolean;
  confirmedAt?: string;
  method: ConfirmationMethod;
  marker?: string;
  evidence: Evidence[];
  message?: string;
}

// --- DTOs de API (SPEC-shared §3) ---
export interface JobSourceSummaryDto {
  id: string;
  name: string;
}

export interface JobAnalysisDto {
  id: string;
  jobId: string;
  score: number;
  eligibility: EligibilityDecision;
  breakdown: ScoreBreakdown;
  matched: string[];
  partial: string[];
  missing: string[];
  blockers: Blocker[];
  explanation: string;
  matcherVersion: string;
  computedAt: string;
}

export interface ApplicationEventDto {
  id: string;
  type: string;
  fromStatus?: ApplicationStatus;
  toStatus?: ApplicationStatus;
  actor: Actor;
  payload?: Record<string, unknown>;
  createdAt: string;
}

export interface ApplicationDto {
  id: string;
  jobId: string;
  tailoredResumeId: string;
  status: ApplicationStatus;
  mode: ApplicationMode;
  pausedReason?: string;
  failReason?: string;
  submittedAt?: string;
  confirmedAt?: string;
  confirmation?: ConfirmationResult;
  createdAt: string;
  updatedAt: string;
  lastEvents: ApplicationEventDto[];
}

export interface JobDto {
  id: string;
  status: JobStatus;
  title: string;
  company: string;
  urlCanonical: string;
  location?: string;
  workMode: WorkMode;
  seniorityLevel?: SeniorityLevel;
  contractType?: ContractType;
  postedAt?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  source: JobSourceSummaryDto;
  latestAnalysis?: JobAnalysisDto;
  application?: ApplicationDto;
}

export interface ResumeOriginalDto {
  id: string;
  status: ResumeOriginalStatus;
  fileName: string;
  mimeType: string;
  parsedAt?: string;
  warningsCount: number;
  createdAt: string;
}

export interface TailoredResumeDto {
  id: string;
  jobId: string;
  resumeOriginalId: string;
  status: TailoredResumeStatus;
  format: ResumeFormat;
  templateId: string;
  templateVersion: string;
  planHash: string;
  integrityOk: boolean;
  downloadUrl: string;
  createdAt: string;
}

export interface TaskRunErrorDto {
  code: string;
  message: string;
  retryable: boolean;
}

export interface TaskRunDto {
  id: string;
  queue: QueueName;
  status: TaskRunStatus;
  attemptSeq: number;
  attempts: number;
  progress?: number;
  jobId?: string;
  applicationId?: string;
  jobSourceId?: string;
  idempotencyKey: string;
  error?: TaskRunErrorDto;
  startedAt?: string;
  finishedAt?: string;
  lastHeartbeatAt?: string;
  createdAt: string;
}

export interface SettingsDto {
  killSwitch: boolean;
  discovery: { enabled: boolean; intervalMinutes: number };
  matching: {
    weights: Record<string, number>;
    eligibleThreshold: number;
    reviewThreshold: number;
  };
  apply: { mode: ApplicationMode; dailyLimit: number; pausedQueues: QueueName[] };
  tailoring: {
    maxExperiences: number;
    maxBulletsPerExperience: number;
    maxSkillsListed: number;
    includeProjects: boolean;
    includeCertifications: boolean;
    orderExperiencesBy: 'recency' | 'relevance';
  };
  updatedAt: string;
}

export interface DashboardStatsDto {
  jobsByStatus: Record<JobStatus, number>;
  applicationsByStatus: Record<ApplicationStatus, number>;
  submittedLast7d: number;
  eligibleLast7d: number;
  pausedNow: number;
  killSwitch: boolean;
  lastDiscoveryAt?: string;
  queueStates: Record<QueueName, 'active' | 'paused'>;
}

// --- Envelopes HTTP (SPEC-shared §3.1) ---
export interface ApiErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  requestId: string;
}

export interface ApiErrorEnvelope {
  error: ApiErrorBody;
}

export interface ApiSuccessEnvelope<T> {
  data: T;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface ApiListEnvelope<T> {
  data: T[];
  meta: PaginationMeta;
}

// --- Eventos em tempo real (SSE) (SPEC-shared §4) ---
export type ActivityEventType =
  | 'task.queued'
  | 'task.started'
  | 'task.progress'
  | 'task.completed'
  | 'task.failed'
  | 'task.paused'
  | 'task.cancelled'
  | 'job.discovered'
  | 'job.analyzed'
  | 'job.status_changed'
  | 'resume.imported'
  | 'resume.parse_failed'
  | 'resume.tailored'
  | 'resume.integrity_failed'
  | 'application.created'
  | 'application.status_changed'
  | 'application.paused'
  | 'application.submitted'
  | 'automation.state_detected'
  | 'automation.session_expired'
  | 'queue.paused'
  | 'queue.resumed'
  | 'system.kill_switch'
  | 'settings.updated';

export interface ActivityEventRefs {
  jobId?: string;
  jobSourceId?: string;
  applicationId?: string;
  taskRunId?: string;
  resumeOriginalId?: string;
  tailoredResumeId?: string;
}

export interface ActivityEvent<T extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  type: ActivityEventType;
  occurredAt: string;
  actor: Actor;
  refs: ActivityEventRefs;
  payload: T;
}

// --- Helpers de domínio compartilhados ---
export interface AppErrorShape {
  code: string;
  message: string;
  statusCode: number;
  retryable: boolean;
  details?: Record<string, unknown>;
}

// Re-export de tipo utilitário usado em automação (state no pause reason)
export type PauseReason = ApplyState | 'kill_switch';
