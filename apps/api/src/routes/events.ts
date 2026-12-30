import { Router } from 'express';
import { AppError, ErrorCode } from '@autojob/shared';
import { isValidUlid } from '../lib/ulid.js';
import type { EventsHub } from '../services/events-service.js';

export function createEventsRouter(events: EventsHub): Router {
  const router = Router();

  router.get('/events', (req, res) => {
    // Only `since` query param allowed
    const keys = Object.keys(req.query);
    for (const k of keys) {
      if (k !== 'since') {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Parâmetros inválidos',
          statusCode: 400,
          retryable: false,
          details: {
            issues: [{ path: k, code: 'unrecognized_keys', message: 'Unknown query parameter' }],
          },
        });
      }
    }

    const sinceParam = typeof req.query['since'] === 'string' ? req.query['since'] : undefined;
    const lastEventIdHeader = req.header('last-event-id');

    let since: string | undefined;
    if (typeof lastEventIdHeader === 'string' && isValidUlid(lastEventIdHeader)) {
      since = lastEventIdHeader;
    } else if (sinceParam !== undefined) {
      if (!isValidUlid(sinceParam)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Parâmetro since inválido',
          statusCode: 400,
          retryable: false,
          details: { reason: 'INVALID_SINCE' },
        });
      }
      since = sinceParam;
    }

    events.subscribe(res, since);
  });

  return router;
}
