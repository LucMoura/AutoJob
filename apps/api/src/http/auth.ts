import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { AppError, ErrorCode } from '@autojob/shared';

export interface AuthConfig {
  token: string;
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function tokensEqual(provided: string, expected: string): boolean {
  const a = sha256(provided);
  const b = sha256(expected);
  return timingSafeEqual(a, b);
}

function extractBearer(value: string): string | null {
  // "Bearer <token>" scheme case-insensitive, one space
  const match = /^Bearer[ ](.+)$/i.exec(value);
  if (!match) return null;
  const token = match[1] ?? '';
  return token;
}

export function createAuthMiddleware(config: AuthConfig) {
  const expected = config.token;
  return function authMiddleware(req: Request, _res: Response, next: NextFunction): void {
    const authHeader = req.header('authorization');
    const xApiToken = req.header('x-api-token');

    let provided: string | null = null;
    let hasCredential = false;

    if (typeof authHeader === 'string') {
      // Authorization present => has precedence (even if malformed)
      hasCredential = true;
      const bearer = extractBearer(authHeader);
      if (bearer !== null && bearer.length > 0) {
        provided = bearer;
      } else {
        // malformed bearer or empty token
        next(
          new AppError({
            code: ErrorCode.UNAUTHORIZED,
            message: 'Token de autenticação inválido',
            statusCode: 401,
            retryable: false,
            details: { reason: 'INVALID_TOKEN' },
          }),
        );
        return;
      }
    } else if (typeof xApiToken === 'string') {
      hasCredential = true;
      if (xApiToken.length > 0) {
        provided = xApiToken;
      } else {
        next(
          new AppError({
            code: ErrorCode.UNAUTHORIZED,
            message: 'Token de autenticação inválido',
            statusCode: 401,
            retryable: false,
            details: { reason: 'INVALID_TOKEN' },
          }),
        );
        return;
      }
    }

    if (!hasCredential || provided === null) {
      next(
        new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'Token de autenticação ausente',
          statusCode: 401,
          retryable: false,
          details: { reason: 'MISSING_TOKEN' },
        }),
      );
      return;
    }

    if (!tokensEqual(provided, expected)) {
      next(
        new AppError({
          code: ErrorCode.UNAUTHORIZED,
          message: 'Token de autenticação inválido',
          statusCode: 401,
          retryable: false,
          details: { reason: 'INVALID_TOKEN' },
        }),
      );
      return;
    }

    next();
  };
}
