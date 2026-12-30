/**
 * AppError base + subclasses e catálogo de códigos — ADR-0004 §5, SPEC-shared-types-and-events §6.
 * Nunca vazar stack/detalhes sensíveis na resposta HTTP (o middleware da API formata o envelope).
 */

import type { ApplyState } from './enums.js';

export type ErrorDetails = Record<string, unknown>;

/** Catálogo inicial de códigos (aditivo; remover/renomear = breaking + ADR). */
export const ErrorCode = {
  // Genéricos
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  /** Estado/env/config persistida inválidos (não confundir com VALIDATION_ERROR de input). */
  CONFIG_INVALID: 'CONFIG_INVALID',
  DB_ERROR: 'DB_ERROR',
  QUEUE_UNAVAILABLE: 'QUEUE_UNAVAILABLE',
  KILL_SWITCH_ACTIVE: 'KILL_SWITCH_ACTIVE',
  // Currículo
  RESUME_UNSUPPORTED_FORMAT: 'RESUME_UNSUPPORTED_FORMAT',
  RESUME_PARSE_FAILED: 'RESUME_PARSE_FAILED',
  RESUME_EMPTY: 'RESUME_EMPTY',
  RESUME_INTEGRITY_VIOLATION: 'RESUME_INTEGRITY_VIOLATION',
  RESUME_NOT_CONFIRMED: 'RESUME_NOT_CONFIRMED',
  /** Upload excede MAX_RESUME_FILE_BYTES (limite fixo). */
  RESUME_FILE_TOO_LARGE: 'RESUME_FILE_TOO_LARGE',
  TEMPLATE_NOT_FOUND: 'TEMPLATE_NOT_FOUND',
  TEMPLATE_RENDER_FAILED: 'TEMPLATE_RENDER_FAILED',
  // Matching
  MATCHING_CONFIG_INVALID: 'MATCHING_CONFIG_INVALID',
  MATCHING_PROFILE_NOT_CONFIRMED: 'MATCHING_PROFILE_NOT_CONFIRMED',
  MATCHING_TAXONOMY_INVALID: 'MATCHING_TAXONOMY_INVALID',
  // Domínio/candidatura
  APPLICATION_INVALID_TRANSITION: 'APPLICATION_INVALID_TRANSITION',
  APPLICATION_NOT_ELIGIBLE_AUTO: 'APPLICATION_NOT_ELIGIBLE_AUTO',
  APPLICATION_DAILY_LIMIT: 'APPLICATION_DAILY_LIMIT',
  DEDUPE_CROSS_POSTING: 'DEDUPE_CROSS_POSTING',
  TAILORING_PLAN_INVALID: 'TAILORING_PLAN_INVALID',
  // Automação/fontes
  CAPTCHA_DETECTED: 'CAPTCHA_DETECTED',
  MFA_REQUIRED: 'MFA_REQUIRED',
  LOGIN_REQUIRED: 'LOGIN_REQUIRED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  DOM_UNEXPECTED: 'DOM_UNEXPECTED',
  JOB_CLOSED: 'JOB_CLOSED',
  FORM_VALIDATION_FAILED: 'FORM_VALIDATION_FAILED',
  SUBMIT_UNCONFIRMED: 'SUBMIT_UNCONFIRMED',
  EVIDENCE_CAPTURE_FAILED: 'EVIDENCE_CAPTURE_FAILED',
  SOURCE_UNAVAILABLE: 'SOURCE_UNAVAILABLE',
  SOURCE_RATE_LIMITED: 'SOURCE_RATE_LIMITED',
  SOURCE_PARSE_FAILED: 'SOURCE_PARSE_FAILED',
  TASK_ABORTED: 'TASK_ABORTED',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Metadados HTTP padrão para códigos onde o contrato fixa status/retryable (aditivo). */
export const ERROR_DEFAULTS: Partial<
  Record<ErrorCode, { statusCode: number; retryable: boolean }>
> = {
  [ErrorCode.VALIDATION_ERROR]: { statusCode: 400, retryable: false },
  [ErrorCode.UNAUTHORIZED]: { statusCode: 401, retryable: false },
  [ErrorCode.FORBIDDEN]: { statusCode: 403, retryable: false },
  [ErrorCode.NOT_FOUND]: { statusCode: 404, retryable: false },
  [ErrorCode.CONFLICT]: { statusCode: 409, retryable: false },
  [ErrorCode.INTERNAL_ERROR]: { statusCode: 500, retryable: false },
  [ErrorCode.CONFIG_INVALID]: { statusCode: 500, retryable: false },
  [ErrorCode.DB_ERROR]: { statusCode: 500, retryable: true },
  [ErrorCode.QUEUE_UNAVAILABLE]: { statusCode: 503, retryable: true },
  [ErrorCode.KILL_SWITCH_ACTIVE]: { statusCode: 409, retryable: false },
  [ErrorCode.RESUME_UNSUPPORTED_FORMAT]: { statusCode: 415, retryable: false },
  [ErrorCode.RESUME_PARSE_FAILED]: { statusCode: 422, retryable: false },
  [ErrorCode.RESUME_EMPTY]: { statusCode: 422, retryable: false },
  [ErrorCode.RESUME_INTEGRITY_VIOLATION]: { statusCode: 422, retryable: false },
  [ErrorCode.RESUME_NOT_CONFIRMED]: { statusCode: 409, retryable: false },
  [ErrorCode.RESUME_FILE_TOO_LARGE]: { statusCode: 413, retryable: false },
  [ErrorCode.TEMPLATE_NOT_FOUND]: { statusCode: 404, retryable: false },
  [ErrorCode.TEMPLATE_RENDER_FAILED]: { statusCode: 500, retryable: false },
  [ErrorCode.MATCHING_CONFIG_INVALID]: { statusCode: 500, retryable: false },
  [ErrorCode.MATCHING_PROFILE_NOT_CONFIRMED]: { statusCode: 409, retryable: false },
  [ErrorCode.MATCHING_TAXONOMY_INVALID]: { statusCode: 500, retryable: false },
  [ErrorCode.APPLICATION_INVALID_TRANSITION]: { statusCode: 409, retryable: false },
  [ErrorCode.APPLICATION_NOT_ELIGIBLE_AUTO]: { statusCode: 409, retryable: false },
  [ErrorCode.APPLICATION_DAILY_LIMIT]: { statusCode: 429, retryable: true },
  [ErrorCode.DEDUPE_CROSS_POSTING]: { statusCode: 409, retryable: false },
  [ErrorCode.TAILORING_PLAN_INVALID]: { statusCode: 422, retryable: false },
  [ErrorCode.CAPTCHA_DETECTED]: { statusCode: 409, retryable: false },
  [ErrorCode.MFA_REQUIRED]: { statusCode: 409, retryable: false },
  [ErrorCode.LOGIN_REQUIRED]: { statusCode: 409, retryable: false },
  [ErrorCode.SESSION_EXPIRED]: { statusCode: 409, retryable: false },
  [ErrorCode.DOM_UNEXPECTED]: { statusCode: 409, retryable: false },
  [ErrorCode.JOB_CLOSED]: { statusCode: 409, retryable: false },
  [ErrorCode.FORM_VALIDATION_FAILED]: { statusCode: 422, retryable: false },
  [ErrorCode.SUBMIT_UNCONFIRMED]: { statusCode: 409, retryable: false },
  [ErrorCode.EVIDENCE_CAPTURE_FAILED]: { statusCode: 500, retryable: false },
  [ErrorCode.SOURCE_UNAVAILABLE]: { statusCode: 503, retryable: true },
  [ErrorCode.SOURCE_RATE_LIMITED]: { statusCode: 429, retryable: true },
  [ErrorCode.SOURCE_PARSE_FAILED]: { statusCode: 422, retryable: false },
  [ErrorCode.TASK_ABORTED]: { statusCode: 409, retryable: false },
};

export interface AppErrorOptions {
  code: string;
  message: string;
  statusCode: number;
  retryable: boolean;
  cause?: unknown;
  details?: ErrorDetails;
}

/** Erro base da aplicação (ADR-0004 §5). */
export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly details?: ErrorDetails;
  public override readonly cause?: unknown;

  constructor(opts: AppErrorOptions) {
    super(opts.message);
    this.name = new.target.name;
    this.code = opts.code;
    this.statusCode = opts.statusCode;
    this.retryable = opts.retryable;
    this.details = opts.details;
    this.cause = opts.cause;
    // Mantém stack limpa quando disponível (Node/V8).
    const capture = (Error as unknown as { captureStackTrace?: (t: object, c?: unknown) => void })
      .captureStackTrace;
    if (typeof capture === 'function') {
      capture(this, new.target);
    }
  }

  /** Serialização segura para log/HTTP (sem stack). */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      statusCode: this.statusCode,
      retryable: this.retryable,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

/** Erro de domínio de currículo (parsing/render/integridade). */
export class ResumeError extends AppError {}

/** Erro de matching/scoring. */
export class MatchingError extends AppError {}

/** Erro de tailoring (plano/render). */
export class TailoringError extends AppError {}

/** Erro de dedupe (cross-posting etc.). */
export class DedupeError extends AppError {}

/** Erro de automação (apply/source) com estado estruturado. */
export class AutomationError extends AppError {
  public readonly state: ApplyState | null;

  constructor(opts: AppErrorOptions & { state?: ApplyState | null }) {
    super(opts);
    this.state = opts.state ?? null;
  }

  public override toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), state: this.state };
  }
}

/** Erro de persistência/banco. */
export class DbError extends AppError {}

/** Erro de configuração/settings/env. */
export class ConfigError extends AppError {}

/** Erro de domínio de candidatura (transições, elegibilidade, limites). */
export class ApplicationError extends AppError {}

/** Type guard. */
export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

/** Normaliza erro desconhecido para AppError (útil em boundaries). */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof Error) {
    return new AppError({
      code: ErrorCode.INTERNAL_ERROR,
      message: err.message || 'Internal error',
      statusCode: 500,
      retryable: false,
      cause: err,
    });
  }
  return new AppError({
    code: ErrorCode.INTERNAL_ERROR,
    message: 'Internal error',
    statusCode: 500,
    retryable: false,
    details: { value: String(err) },
  });
}
