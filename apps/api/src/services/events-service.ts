import type { Response } from 'express';
import type { Logger } from 'pino';
import {
  SSE_BUFFER_SIZE,
  type ActivityEvent,
  type ActivityEventRefs,
  type ActivityEventType,
  type Actor,
} from '@autojob/shared';
import { isValidUlid } from '../lib/ulid.js';

export interface EventsHubDeps {
  logger: Logger;
  clock: () => Date;
  eventIdFactory: (nowMs: number) => string;
  bufferSize?: number;
}

export interface PublishEventInput {
  type: ActivityEventType;
  actor: Actor;
  refs?: ActivityEventRefs;
  payload?: Record<string, unknown>;
}

interface SseClient {
  res: Response;
  heartbeat: NodeJS.Timeout;
}

export class EventsHub {
  private readonly logger: Logger;
  private readonly clock: () => Date;
  private readonly eventIdFactory: (nowMs: number) => string;
  private readonly bufferSize: number;
  private readonly buffer: ActivityEvent[] = [];
  private readonly clients = new Set<SseClient>();

  constructor(deps: EventsHubDeps) {
    this.logger = deps.logger;
    this.clock = deps.clock;
    this.eventIdFactory = deps.eventIdFactory;
    this.bufferSize = deps.bufferSize ?? SSE_BUFFER_SIZE;
  }

  publish(input: PublishEventInput): ActivityEvent | null {
    try {
      const occurredAt = this.clock().toISOString();
      const event: ActivityEvent = {
        id: this.eventIdFactory(Date.parse(occurredAt)),
        type: input.type,
        occurredAt,
        actor: input.actor,
        refs: input.refs ?? {},
        payload: input.payload ?? {},
      };
      this.buffer.push(event);
      if (this.buffer.length > this.bufferSize) {
        this.buffer.splice(0, this.buffer.length - this.bufferSize);
      }
      this.broadcast(event);
      return event;
    } catch (err) {
      this.logger.warn(
        { errName: err instanceof Error ? err.name : 'Error' },
        'sse_publish_failed',
      );
      return null;
    }
  }

  subscribe(res: Response, sinceId?: string): void {
    this.writeSseHeaders(res);

    // Replay
    if (sinceId && isValidUlid(sinceId)) {
      for (const event of this.buffer) {
        if (event.id > sinceId) {
          this.writeEvent(res, event);
        }
      }
    }

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        // ignore; close will clean up
      }
    }, 15_000);
    heartbeat.unref?.();

    const client: SseClient = { res, heartbeat };
    this.clients.add(client);

    const cleanup = () => {
      clearInterval(heartbeat);
      this.clients.delete(client);
    };
    res.on('close', cleanup);
    res.on('finish', cleanup);
  }

  closeAll(): void {
    for (const client of this.clients) {
      clearInterval(client.heartbeat);
      try {
        client.res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }

  private writeSseHeaders(res: Response): void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    // X-Request-Id already set by global middleware
    res.flushHeaders?.();
  }

  private writeEvent(res: Response, event: ActivityEvent): void {
    const data = JSON.stringify(event);
    // data is single-line JSON
    res.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${data}\n\n`);
  }

  private broadcast(event: ActivityEvent): void {
    for (const client of this.clients) {
      try {
        this.writeEvent(client.res, event);
      } catch {
        // ignore broken client; close handler will cleanup
      }
    }
  }
}
