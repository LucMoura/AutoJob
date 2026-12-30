import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import {
  AppError,
  ConfigError,
  DbError,
  ErrorCode,
  MAX_JSON_BODY_BYTES,
  MAX_RESUME_FILE_BYTES,
  isAppError,
  toAppError,
  type ErrorDetails,
} from '@autojob/shared';
import type { Logger } from 'pino';

export function getRequestId(res: Response): string {
  const value = res.locals['requestId'];
  return typeof value === 'string' && value ? value : 'req_unknown';
}

export function formatZodIssues(
  error: ZodError,
): Array<{ path: string; code: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    code: issue.code,
    message: issue.message,
  }));
}

export function zodValidationError(error: ZodError, details?: ErrorDetails): AppError {
  return new AppError({
    code: ErrorCode.VALIDATION_ERROR,
    message: 'Dados inválidos',
    statusCode: 400,
    retryable: false,
    details: {
      ...(details ?? {}),
      issues: formatZodIssues(error),
    },
  });
}

function isBodyTooLargeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    status?: number;
    statusCode?: number;
    type?: string;
    name?: string;
    code?: string;
  };
  return (
    anyErr.status === 413 ||
    anyErr.statusCode === 413 ||
    anyErr.type === 'entity.too.large' ||
    anyErr.name === 'PayloadTooLargeError'
  );
}

function isMalformedJsonError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    status?: number;
    statusCode?: number;
    type?: string;
    expose?: boolean;
    body?: unknown;
  };
  // body-parser sets status 400 and type entity.parse.failed for malformed JSON
  return (
    (anyErr instanceof SyntaxError && (anyErr as { status?: number }).status === 400) ||
    anyErr.type === 'entity.parse.failed' ||
    ((anyErr.status === 400 || anyErr.statusCode === 400) &&
      'body' in anyErr &&
      anyErr.expose === true)
  );
}

function isMulterFileTooLarge(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { code?: string; name?: string };
  return (
    anyErr.code === 'LIMIT_FILE_SIZE' ||
    (anyErr.name === 'MulterError' && anyErr.code === 'LIMIT_FILE_SIZE')
  );
}

function isMulterError(
  err: unknown,
): err is { code: string; field?: string; name: string; message: string } {
  return !!err && typeof err === 'object' && (err as { name?: string }).name === 'MulterError';
}

export function normalizeError(err: unknown): AppError {
  if (isAppError(err)) return err;

  if (err instanceof ZodError) {
    return zodValidationError(err);
  }

  if (isMulterFileTooLarge(err)) {
    return new AppError({
      code: ErrorCode.RESUME_FILE_TOO_LARGE,
      message: 'Arquivo de currículo excede o tamanho máximo',
      statusCode: 413,
      retryable: false,
      details: { maxBytes: MAX_RESUME_FILE_BYTES },
    });
  }

  if (isMulterError(err)) {
    const code = err.code;
    if (code === 'LIMIT_UNEXPECTED_FILE') {
      return new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Campo de upload inválido',
        statusCode: 400,
        retryable: false,
        details: { reason: 'UNEXPECTED_FIELD' },
      });
    }
    if (
      code === 'LIMIT_PART_COUNT' ||
      code === 'LIMIT_FILE_COUNT' ||
      code === 'LIMIT_FIELD_COUNT'
    ) {
      return new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Upload inválido',
        statusCode: 400,
        retryable: false,
        details: { reason: code === 'LIMIT_FILE_COUNT' ? 'FILE_COUNT' : 'UNEXPECTED_FIELD' },
      });
    }
    return new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Upload inválido',
      statusCode: 400,
      retryable: false,
      details: { reason: 'INVALID_MULTIPART' },
    });
  }

  if (isBodyTooLargeError(err)) {
    // Distinguish JSON body limit vs resume file handled above
    return new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Corpo da requisição excede o limite',
      statusCode: 413,
      retryable: false,
      details: { reason: 'BODY_TOO_LARGE', maxBytes: MAX_JSON_BODY_BYTES },
    });
  }

  if (isMalformedJsonError(err)) {
    return new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: 'JSON inválido',
      statusCode: 400,
      retryable: false,
      details: { reason: 'INVALID_JSON' },
    });
  }

  // Prisma unique conflict fallback (should be mapped in services, but safe fallback)
  if (err && typeof err === 'object' && (err as { code?: string }).code === 'P2002') {
    return new AppError({
      code: ErrorCode.CONFLICT,
      message: 'Conflito de dados',
      statusCode: 409,
      retryable: false,
      details: { reason: 'DB_UNIQUE_CONFLICT' },
    });
  }

  // Prisma known errors fallback
  if (err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string') {
    const code = (err as { code: string }).code;
    if (code.startsWith('P')) {
      return new DbError({
        code: ErrorCode.DB_ERROR,
        message: 'Erro de banco de dados',
        statusCode: 500,
        retryable: true,
        details: { prismaCode: code },
      });
    }
  }

  return toAppError(err);
}

export function errorHandler(logger: Logger) {
  return function handle(err: unknown, req: Request, res: Response, _next: NextFunction): void {
    const requestId = getRequestId(res);
    const normalized = normalizeError(err);

    // Log without sensitive data/body/stack. Pino redacts configured paths.
    const level = normalized.statusCode >= 500 ? 'error' : 'warn';
    const logPayload = {
      requestId,
      method: req.method,
      path: req.path,
      statusCode: normalized.statusCode,
      code: normalized.code,
      reason: (normalized.details?.['reason'] as string | undefined) ?? undefined,
      errName: err instanceof Error ? err.name : 'UnknownError',
    };
    if (level === 'error') {
      logger.error(logPayload, 'request_failed');
    } else {
      logger.warn(logPayload, 'request_error');
    }

    const body = {
      error: {
        code: normalized.code,
        message: normalized.message,
        ...(normalized.details ? { details: normalized.details } : {}),
        requestId,
      },
    };
    res.status(normalized.statusCode).json(body);
  };
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(
    new AppError({
      code: ErrorCode.NOT_FOUND,
      message: 'Rota não encontrada',
      statusCode: 404,
      retryable: false,
      details: { reason: 'ROUTE_NOT_FOUND' },
    }),
  );
}
