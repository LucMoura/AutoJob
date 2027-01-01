import { describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';

const TOKEN = 'test-token-12345678901234567890123456789012';

function makeLogger() {
  const logger: any = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    child: () => logger,
  };
  return logger;
}

function makeDb() {
  const taskRuns: any[] = [];
  let idSeq = 0;
  const nextId = () => `00000000-0000-4000-9000-${String(++idSeq).padStart(12, '0')}`;

  const db: any = {
    $queryRaw: async () => 1,
    settings: {
      findMany: async () => [],
      upsert: async ({ create }: any) => ({ ...create }),
    },
    profile: {
      findFirst: async () => null,
      create: async ({ data }: any) => ({ id: nextId(), ...data }),
      update: async ({ where, data }: any) => ({ id: where.id, ...data }),
    },
    resumeOriginal: {
      count: async () => 0,
      findMany: async () => [],
      findFirst: async () => null,
      findUnique: async () => null,
      create: async ({ data }: any) => ({ id: nextId(), ...data }),
      updateMany: async () => ({ count: 0 }),
    },
    jobSource: {
      findUnique: async () => null,
      create: async ({ data }: any) => ({ id: nextId(), ...data }),
      update: async ({ where, data }: any) => ({ id: where.id, ...data }),
    },
    job: {
      findUnique: async () => null,
      findMany: async () => [],
      count: async () => 0,
      create: async ({ data }: any) => ({ id: nextId(), ...data }),
      update: async ({ where, data }: any) => ({ id: where.id, ...data }),
    },
    taskRun: {
      findUnique: async ({ where }: any) => {
        if (where?.id) return taskRuns.find((r) => r.id === where.id) ?? null;
        return null;
      },
      findMany: async ({ where, orderBy, skip, take }: any) => {
        let rows = [...taskRuns];
        if (where?.status) rows = rows.filter((r) => r.status === where.status);
        if (where?.queue) rows = rows.filter((r) => r.queue === where.queue);
        if (orderBy) {
          rows.sort((a, b) => {
            for (const o of orderBy) {
              const key = Object.keys(o)[0]!;
              const dir = (o as any)[key] === 'desc' ? -1 : 1;
              const av = a[key];
              const bv = b[key];
              if (av == null && bv == null) continue;
              if (av == null) return 1;
              if (bv == null) return -1;
              if (av < bv) return -1 * dir;
              if (av > bv) return 1 * dir;
            }
            return 0;
          });
        }
        return rows.slice(skip ?? 0, (skip ?? 0) + (take ?? rows.length));
      },
      count: async ({ where }: any) => {
        let rows = [...taskRuns];
        if (where?.status) rows = rows.filter((r) => r.status === where.status);
        if (where?.queue) rows = rows.filter((r) => r.queue === where.queue);
        return rows.length;
      },
    },
    $transaction: async (fn: any) => fn(db),
  };

  return { db, taskRuns, nextId };
}

async function makeApp(opts?: { db?: any }) {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-taskruns-'));
  const fake = opts?.db ? { db: opts.db } : makeDb();
  const app = createApp({
    db: fake.db,
    authToken: TOKEN,
    storageDir,
    logger: makeLogger(),
    clock: () => new Date('2026-01-01T00:00:00.000Z'),
    version: '0.0.0-test',
  });
  return { app, fake: (opts?.db ? null : (fake as any)) as any };
}

function sampleTaskRun(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    queue: 'discover',
    idempotencyKey: 'discover:gupy:abc',
    attemptSeq: 1,
    bullmqJobId: 'bull-1',
    status: 'succeeded',
    attempts: 1,
    progress: 100,
    payload: { secretToken: 'should-not-leak', criteria: { keywords: ['node'] } },
    jobId: null,
    applicationId: null,
    jobSourceId: '22222222-2222-4222-8222-222222222222',
    error: null,
    queuedAt: new Date('2026-01-01T00:00:00.000Z'),
    startedAt: new Date('2026-01-01T00:00:10.000Z'),
    finishedAt: new Date('2026-01-01T00:00:20.000Z'),
    lastHeartbeatAt: new Date('2026-01-01T00:00:15.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:20.000Z'),
    ...overrides,
  };
}

describe('Task Runs API (T-0061)', () => {
  it('GET /api/v1/task-runs retorna lista paginada com DTO seguro (sem payload bruto)', async () => {
    const { app, fake } = await makeApp();
    fake.taskRuns.push(sampleTaskRun());
    fake.taskRuns.push(
      sampleTaskRun({
        id: '33333333-3333-4333-8333-333333333333',
        queue: 'apply',
        status: 'failed',
        progress: 30,
        error: { code: 'TIMEOUT', message: 'timed out', retryable: true },
        payload: { password: 'secret' },
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        finishedAt: new Date('2026-01-02T00:01:00.000Z'),
      }),
    );

    const res = await request(app).get('/api/v1/task-runs').set('Authorization', `Bearer ${TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, pageSize: 20, total: 2, totalPages: 1 });
    expect(res.body.data).toHaveLength(2);

    // ordenado por createdAt desc
    expect(res.body.data[0].id).toBe('33333333-3333-4333-8333-333333333333');
    expect(res.body.data[0].queue).toBe('apply');
    expect(res.body.data[0].status).toBe('failed');
    expect(res.body.data[0].error).toEqual({
      code: 'TIMEOUT',
      message: 'timed out',
      retryable: true,
    });

    // não vaza payload nem campos internos sensíveis
    expect(res.body.data[0]).not.toHaveProperty('payload');
    expect(res.body.data[1]).not.toHaveProperty('payload');
    expect(res.body.data[0]).not.toHaveProperty('bullmqJobId');
    expect(res.body.data[0]).not.toHaveProperty('updatedAt');
    expect(res.body.data[0]).not.toHaveProperty('queuedAt');

    // campos básicos presentes
    expect(res.body.data[1]).toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
      queue: 'discover',
      status: 'succeeded',
      attemptSeq: 1,
      attempts: 1,
      progress: 100,
      idempotencyKey: 'discover:gupy:abc',
      jobSourceId: '22222222-2222-4222-8222-222222222222',
    });
    expect(res.body.data[1].createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(res.body.data[1].startedAt).toBe('2026-01-01T00:00:10.000Z');
    expect(res.body.data[1].finishedAt).toBe('2026-01-01T00:00:20.000Z');
    expect(res.body.data[1].lastHeartbeatAt).toBe('2026-01-01T00:00:15.000Z');
  });

  it('GET /api/v1/task-runs suporta filtros status/queue e paginação', async () => {
    const { app, fake } = await makeApp();
    fake.taskRuns.push(
      sampleTaskRun({
        id: '11111111-1111-4111-8111-111111111111',
        queue: 'discover',
        status: 'succeeded',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
    );
    fake.taskRuns.push(
      sampleTaskRun({
        id: '22222222-2222-4222-8222-222222222222',
        queue: 'discover',
        status: 'failed',
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
      }),
    );
    fake.taskRuns.push(
      sampleTaskRun({
        id: '33333333-3333-4333-8333-333333333333',
        queue: 'apply',
        status: 'failed',
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
      }),
    );

    const byStatus = await request(app)
      .get('/api/v1/task-runs?status=failed')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(byStatus.status).toBe(200);
    expect(byStatus.body.meta.total).toBe(2);
    expect(byStatus.body.data.map((r: any) => r.id)).toEqual([
      '33333333-3333-4333-8333-333333333333',
      '22222222-2222-4222-8222-222222222222',
    ]);

    const byQueue = await request(app)
      .get('/api/v1/task-runs?queue=apply')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(byQueue.status).toBe(200);
    expect(byQueue.body.meta.total).toBe(1);
    expect(byQueue.body.data[0].id).toBe('33333333-3333-4333-8333-333333333333');

    const paged = await request(app)
      .get('/api/v1/task-runs?page=2&pageSize=1')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(paged.status).toBe(200);
    expect(paged.body.meta).toEqual({ page: 2, pageSize: 1, total: 3, totalPages: 3 });
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.data[0].id).toBe('22222222-2222-4222-8222-222222222222');
  });

  it('GET /api/v1/task-runs rejeita filtros inválidos', async () => {
    const { app } = await makeApp();

    const badStatus = await request(app)
      .get('/api/v1/task-runs?status=bogus')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.error.code).toBe('VALIDATION_ERROR');

    const badQueue = await request(app)
      .get('/api/v1/task-runs?queue=nope')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(badQueue.status).toBe(400);
    expect(badQueue.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /api/v1/task-runs/:id retorna detalhe e 404 quando ausente', async () => {
    const { app, fake } = await makeApp();
    fake.taskRuns.push(
      sampleTaskRun({
        id: '44444444-4444-4444-8444-444444444444',
        error: { code: 'X', message: 'oops', retryable: false },
        payload: { secret: 'x' },
      }),
    );

    const ok = await request(app)
      .get('/api/v1/task-runs/44444444-4444-4444-8444-444444444444')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.id).toBe('44444444-4444-4444-8444-444444444444');
    expect(ok.body.data.error).toEqual({ code: 'X', message: 'oops', retryable: false });
    expect(ok.body.data).not.toHaveProperty('payload');

    const missing = await request(app)
      .get('/api/v1/task-runs/55555555-5555-4555-8555-555555555555')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });

  it('GET /api/v1/task-runs/:id rejeita uuid inválido', async () => {
    const { app } = await makeApp();

    const res = await request(app)
      .get('/api/v1/task-runs/not-a-uuid')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('omite error malformado (não vaza estrutura arbitrária)', async () => {
    const { app, fake } = await makeApp();
    fake.taskRuns.push(
      sampleTaskRun({
        id: '66666666-6666-4666-8666-666666666666',
        status: 'failed',
        error: { stack: 'SECRET_STACK', password: 'leak' },
      }),
    );

    const res = await request(app)
      .get('/api/v1/task-runs/66666666-6666-4666-8666-666666666666')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.data).not.toHaveProperty('error');
    expect(res.body.data).not.toHaveProperty('payload');
  });
});
