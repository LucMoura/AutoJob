/**
 * Enums compartilhados (catálogo único) — SPEC-shared-types-and-events §1.
 * Runtime = objetos `as const` + union type (sem TS `enum`).
 * Valores em snake_case/lowercase estáveis (persistidos no Postgres).
 */

// Fila/worker (ADR-0003)
export const QueueName = {
  DISCOVER: 'discover',
  ANALYZE: 'analyze',
  TAILOR: 'tailor',
  APPLY: 'apply',
  MAINTENANCE: 'maintenance',
} as const;
export type QueueName = (typeof QueueName)[keyof typeof QueueName];

export const TaskRunStatus = {
  QUEUED: 'queued',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  PAUSED: 'paused',
  CANCELLED: 'cancelled',
} as const;
export type TaskRunStatus = (typeof TaskRunStatus)[keyof typeof TaskRunStatus];

// Vagas
export const JobStatus = {
  DISCOVERED: 'discovered',
  ANALYZED: 'analyzed',
  APPLIED: 'applied',
  CLOSED: 'closed',
  STALE: 'stale',
  ARCHIVED: 'archived',
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];

export const WorkMode = {
  REMOTE: 'remote',
  HYBRID: 'hybrid',
  ONSITE: 'onsite',
  UNKNOWN: 'unknown',
} as const;
export type WorkMode = (typeof WorkMode)[keyof typeof WorkMode];

export const SeniorityLevel = {
  INTERN: 'intern',
  JUNIOR: 'junior',
  MID: 'mid',
  SENIOR: 'senior',
  LEAD: 'lead',
  UNKNOWN: 'unknown',
} as const;
export type SeniorityLevel = (typeof SeniorityLevel)[keyof typeof SeniorityLevel];

export const ContractType = {
  CLT: 'clt',
  PJ: 'pj',
  CONTRACT: 'contract',
  TEMPORARY: 'temporary',
  INTERNSHIP: 'internship',
  UNKNOWN: 'unknown',
} as const;
export type ContractType = (typeof ContractType)[keyof typeof ContractType];

// Matching (SPEC-core-matching)
export const EligibilityDecision = {
  ELIGIBLE: 'eligible',
  REVIEW: 'review',
  NOT_ELIGIBLE: 'not_eligible',
} as const;
export type EligibilityDecision = (typeof EligibilityDecision)[keyof typeof EligibilityDecision];

export const RequirementCategory = {
  SKILL: 'skill',
  EXPERIENCE_YEARS: 'experience_years',
  EDUCATION: 'education',
  CERTIFICATION: 'certification',
  LANGUAGE: 'language',
  LOCATION: 'location',
  WORK_MODE: 'work_mode',
  AUTHORIZATION: 'authorization',
  OTHER: 'other',
} as const;
export type RequirementCategory = (typeof RequirementCategory)[keyof typeof RequirementCategory];

export const RequirementLevel = {
  REQUIRED: 'required',
  PREFERRED: 'preferred',
} as const;
export type RequirementLevel = (typeof RequirementLevel)[keyof typeof RequirementLevel];

export const MatchState = {
  MATCHED: 'matched',
  PARTIAL: 'partial',
  MISSING: 'missing',
  UNKNOWN: 'unknown',
} as const;
export type MatchState = (typeof MatchState)[keyof typeof MatchState];

// Currículo (SPEC-core-resume)
export const ResumeOriginalStatus = {
  PARSING: 'parsing',
  PARSED: 'parsed',
  NEEDS_REVIEW: 'needs_review',
  CONFIRMED: 'confirmed',
  FAILED: 'failed',
} as const;
export type ResumeOriginalStatus = (typeof ResumeOriginalStatus)[keyof typeof ResumeOriginalStatus];

export const TailoredResumeStatus = {
  PLANNED: 'planned',
  RENDERED: 'rendered',
  VALIDATED: 'validated',
  FAILED: 'failed',
  ARCHIVED: 'archived',
} as const;
export type TailoredResumeStatus = (typeof TailoredResumeStatus)[keyof typeof TailoredResumeStatus];

export const Confidence = {
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
} as const;
export type Confidence = (typeof Confidence)[keyof typeof Confidence];

export const DatePrecision = {
  DAY: 'day',
  MONTH: 'month',
  YEAR: 'year',
} as const;
export type DatePrecision = (typeof DatePrecision)[keyof typeof DatePrecision];

export const SkillLevel = {
  BASIC: 'basic',
  INTERMEDIATE: 'intermediate',
  ADVANCED: 'advanced',
  EXPERT: 'expert',
} as const;
export type SkillLevel = (typeof SkillLevel)[keyof typeof SkillLevel];

export const LanguageProficiency = {
  BASIC: 'basic',
  INTERMEDIATE: 'intermediate',
  ADVANCED: 'advanced',
  FLUENT: 'fluent',
  NATIVE: 'native',
  UNKNOWN: 'unknown',
} as const;
export type LanguageProficiency = (typeof LanguageProficiency)[keyof typeof LanguageProficiency];

// Automação (SPEC-automation)
export const ApplyState = {
  LOGIN: 'login',
  CAPTCHA: 'captcha',
  MFA: 'mfa',
  FORM: 'form',
  CLOSED: 'closed',
  UNKNOWN: 'unknown',
} as const;
export type ApplyState = (typeof ApplyState)[keyof typeof ApplyState];

export const EvidenceType = {
  SCREENSHOT: 'screenshot',
  HTML: 'html',
  TEXT: 'text',
  URL: 'url',
} as const;
export type EvidenceType = (typeof EvidenceType)[keyof typeof EvidenceType];

export const PlatformSessionStatus = {
  UNKNOWN: 'unknown',
  VALID: 'valid',
  EXPIRED: 'expired',
  LOCKED: 'locked',
  ERROR: 'error',
} as const;
export type PlatformSessionStatus =
  (typeof PlatformSessionStatus)[keyof typeof PlatformSessionStatus];

// Candidatura
export const ApplicationStatus = {
  DRAFT: 'draft',
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  IN_PROGRESS: 'in_progress',
  PAUSED: 'paused',
  SUBMITTED: 'submitted',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
} as const;
export type ApplicationStatus = (typeof ApplicationStatus)[keyof typeof ApplicationStatus];

export const ApplicationMode = {
  MANUAL: 'manual',
  APPROVED: 'approved',
  AUTO: 'auto',
} as const;
export type ApplicationMode = (typeof ApplicationMode)[keyof typeof ApplicationMode];

export const Actor = {
  USER: 'user',
  SYSTEM: 'system',
  WORKER: 'worker',
  AUTOMATION: 'automation',
} as const;
export type Actor = (typeof Actor)[keyof typeof Actor];

// Fontes / arquivos / logs / currículo (catálogo único — espelhado no DB)
export const JobSourceKind = {
  SCRAPER: 'scraper',
  API: 'api',
  RSS: 'rss',
} as const;
export type JobSourceKind = (typeof JobSourceKind)[keyof typeof JobSourceKind];

export const ResumeFormat = {
  PDF: 'pdf',
  DOCX: 'docx',
} as const;
export type ResumeFormat = (typeof ResumeFormat)[keyof typeof ResumeFormat];

export const LogLevel = {
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warn',
  ERROR: 'error',
} as const;
export type LogLevel = (typeof LogLevel)[keyof typeof LogLevel];

export const ResumeSection = {
  CONTACT: 'contact',
  SUMMARY: 'summary',
  SKILLS: 'skills',
  EXPERIENCE: 'experience',
  EDUCATION: 'education',
  CERTIFICATION: 'certification',
  LANGUAGE: 'language',
  PROJECT: 'project',
  OTHER: 'other',
} as const;
export type ResumeSection = (typeof ResumeSection)[keyof typeof ResumeSection];

/** Listas runtime (úteis para validação/iteração). */
export const QUEUE_NAMES = Object.values(QueueName);
export const TASK_RUN_STATUSES = Object.values(TaskRunStatus);
export const JOB_STATUSES = Object.values(JobStatus);
export const APPLICATION_STATUSES = Object.values(ApplicationStatus);
export const APPLY_STATES = Object.values(ApplyState);
