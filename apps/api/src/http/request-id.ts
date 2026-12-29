import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function getOrCreateRequestId(req: Request): string {
  const header = req.header('x-request-id');
  if (typeof header === 'string' && REQUEST_ID_RE.test(header)) {
    return header;
  }
  return `req_${randomUUID()}`;
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = getOrCreateRequestId(req);
  res.locals['requestId'] = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
