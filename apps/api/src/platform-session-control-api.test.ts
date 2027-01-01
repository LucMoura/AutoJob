import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';

const TOKEN = 'test-token-12345678901234567890123456789012';

function makeLogger() {
  const entries: any[] = [];
  const logger: any = {
    info: (o: any, m?: string) => entries.push({ level: 'info', ...(o ?? {}), msg: m }),
    warn: (o: any, m?: string) => entries.push({ level: 'warn', ...(o ?? {}), msg: m }),
    error: (o: any, m?: string) => entries.push({ level: 'error', ...(o ?? {}), msg: m }),
    debug: (o: any, m?: string) => entries.push({ level: 'debug', ...(o ?? {}), msg: m }),
    child: () => logger,
  };
  return { logger, entries };
}

function makeDb() {
  const settingsRows: any[] = [];
  const platformSessions: any[] = [];

  const db: any = {
    $queryRaw: async () => 1,
    settings: {
      findMany: async ({ where }: any) => {
        const keys: string[] = where?.key?.in ?? [];
        return settingsRows.filter((r) => keys.includes(r.key)).map((r) => ({ ...r }));
      },
      upsert: async ({ where, create, update }: any) => {
        const idx = settingsRows.findIndex((r) => r.key === where.key);
        const now = new Date('2026-01-01T00:00:00.000Z');
        if (idx >= 0) {
          settingsRows[idx] = { ...settingsRows[idx], ...update, updatedAt: now };
          return settingsRows[idx];
        }
        const row = { ...create, createdAt: now, updatedAt: now };
        settingsRows.push(row);
        return row;
      },
    },
    platformSession: {
      findMany: async ({ orderBy }: any = {}) => {
        const rows = [...platformSessions];
        if (orderBy?.adapterId === 'asc')
          rows.sort((a, b) => a.adapterId.localeCompare(b.adapterId));
        if (orderBy?.adapterId === 'desc')
          rows.sort((a, b) => b.adapterId.localeCompare(a.adapterId));
        return rows.map((r) => ({ ...r }));
      },
      findUnique: async ({ where }: any) => {
        if (where.adapterId)
          return platformSessions.find((r) => r.adapterId === where.adapterId) ?? null;
        if (where.id) return platformSessions.find((r) => r.id === where.id) ?? null;
        return null;
      },
      create: async ({ data }: any) => {
        if (platformSessions.some((r) => r.adapterId === data.adapterId)) {
          const err: any = new Error('Unique constraint');
          err.code = 'P2002';
          err.meta = { target: ['adapter_id'] };
          throw err;
        }
        const now = new Date('2026-01-01T00:00:00.000Z');
        const row = {
          id: data.id ?? `ps-${platformSessions.length + 1}`,
          adapterId: data.adapterId,
          userDataDir: data.userDataDir,
          status: data.status ?? 'unknown',
          lastCheckedAt: data.lastCheckedAt ?? null,
          lockedAt: data.lockedAt ?? null,
          lockedByTaskRunId: data.lockedByTaskRunId ?? null,
          notes: data.notes ?? null,
          createdAt: now,
          updatedAt: now,
        };
        platformSessions.push(row);
        return { ...row };
      },
      update: async ({ where, data }: any) => {
        const idx = platformSessions.findIndex(
          (r) => r.adapterId === where.adapterId || r.id === where.id,
        );
        if (idx < 0) {
          const err: any = new Error('not found');
          err.code = 'P2025';
          throw err;
        }
        platformSessions[idx] = {
          ...platformSessions[idx],
          ...data,
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        };
        return { ...platformSessions[idx] };
      },
    },
    $transaction: async (fn: any) => fn(db),
  };

  return { db, settingsRows, platformSessions };
}

async function makeApp() {
  const { logger } = makeLogger();
  const fake = makeDb();
  const app = createApp({
    db: fake.db,
    authToken: TOKEN,
    logger,
    storageDir: '/tmp/autojob-test-storage',
    clock: () => new Date('2026-01-01T00:00:00.000Z'),
    version: '0.0.0-test',
  });
  return { app, ...fake };
}

function auth() {
  return { Authorization: `Bearer ${TOKEN}` };
}

describe('Platform sessions API', () => {
  it('GET /api/v1/platform-sessions requer auth', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/platform-sessions');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('lista vazia e depois upsert cria/atualiza', async () => {
    const { app } = await makeApp();

    const empty = await request(app).get('/api/v1/platform-sessions').set(auth());
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ data: [] });

    const created = await request(app)
      .put('/api/v1/platform-sessions/gupy')
      .set(auth())
      .send({ status: 'valid', userDataDir: '/tmp/gupy-profile', notes: 'ok' });
    expect(created.status).toBe(200);
    expect(created.body.data).toMatchObject({
      adapterId: 'gupy',
      status: 'valid',
      userDataDir: '/tmp/gupy-profile',
      notes: 'ok',
    });
    expect(created.body.data.id).toBeTruthy();
    expect(created.body.data.lastCheckedAt).toBe('2026-01-01T00:00:00.000Z');

    const listed = await request(app).get('/api/v1/platform-sessions').set(auth());
    expect(listed.status).toBe(200);
    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0].adapterId).toBe('gupy');

    const updated = await request(app)
      .put('/api/v1/platform-sessions/gupy')
      .set(auth())
      .send({ status: 'expired', notes: null });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      adapterId: 'gupy',
      status: 'expired',
      userDataDir: '/tmp/gupy-profile',
      notes: null,
    });
  });

  it('upsert rejeita body inválido (strict) e adapterId inválido', async () => {
    const { app } = await makeApp();

    const badBody = await request(app)
      .put('/api/v1/platform-sessions/gupy')
      .set(auth())
      .send({ status: 'valid', unknown: true });
    expect(badBody.status).toBe(400);
    expect(badBody.body.error.code).toBe('VALIDATION_ERROR');

    const badStatus = await request(app)
      .put('/api/v1/platform-sessions/gupy')
      .set(auth())
      .send({ status: 'nope' });
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.error.code).toBe('VALIDATION_ERROR');

    const badId = await request(app)
      .put('/api/v1/platform-sessions/Bad%20ID')
      .set(auth())
      .send({ status: 'valid' });
    expect(badId.status).toBe(400);
    expect(badId.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('Control API', () => {
  it('POST /api/v1/control/apply/pause inclui apply em pausedQueues (merge) e aceita reason opcional', async () => {
    const { app, settingsRows } = await makeApp();
    // seed existing paused queue
    settingsRows.push({
      key: 'apply.paused_queues',
      value: ['discover'],
      updatedBy: 'user',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
      updatedAt: new Date('2025-01-01T00:00:00.000Z'),
    });

    const res = await request(app)
      .post('/api/v1/control/apply/pause')
      .set(auth())
      .send({ reason: 'login manual necessário' });
    expect(res.status).toBe(200);
    expect(res.body.data.apply.pausedQueues).toEqual(expect.arrayContaining(['discover', 'apply']));
    expect(res.body.data.apply.pausedQueues).toHaveLength(2);

    // idempotent merge
    const res2 = await request(app).post('/api/v1/control/apply/pause').set(auth()).send({});
    expect(res2.status).toBe(200);
    expect(res2.body.data.apply.pausedQueues.filter((q: string) => q === 'apply')).toHaveLength(1);
  });

  it('POST /api/v1/control/apply/pause rejeita body inválido', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/control/apply/pause')
      .set(auth())
      .send({ reason: 123 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('POST /api/v1/control/apply/resume remove apply de pausedQueues', async () => {
    const { app, settingsRows } = await makeApp();
    settingsRows.push({
      key: 'apply.paused_queues',
      value: ['discover', 'apply'],
      updatedBy: 'user',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
      updatedAt: new Date('2025-01-01T00:00:00.000Z'),
    });

    const res = await request(app).post('/api/v1/control/apply/resume').set(auth()).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.apply.pausedQueues).toEqual(['discover']);

    // idempotent
    const res2 = await request(app).post('/api/v1/control/apply/resume').set(auth()).send({});
    expect(res2.status).toBe(200);
    expect(res2.body.data.apply.pausedQueues).toEqual(['discover']);
  });

  it('POST /api/v1/control/apply/resume rejeita body com campos extras', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/control/apply/resume')
      .set(auth())
      .send({ reason: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('POST /api/v1/control/kill-switch seta enabled true/false', async () => {
    const { app } = await makeApp();

    const on = await request(app)
      .post('/api/v1/control/kill-switch')
      .set(auth())
      .send({ enabled: true });
    expect(on.status).toBe(200);
    expect(on.body.data.killSwitch).toBe(true);

    const off = await request(app)
      .post('/api/v1/control/kill-switch')
      .set(auth())
      .send({ enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.data.killSwitch).toBe(false);
  });

  it('POST /api/v1/control/kill-switch valida body', async () => {
    const { app } = await makeApp();

    const missing = await request(app).post('/api/v1/control/kill-switch').set(auth()).send({});
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');

    const wrongType = await request(app)
      .post('/api/v1/control/kill-switch')
      .set(auth())
      .send({ enabled: 'yes' });
    expect(wrongType.status).toBe(400);

    const extra = await request(app)
      .post('/api/v1/control/kill-switch')
      .set(auth())
      .send({ enabled: true, extra: 1 });
    expect(extra.status).toBe(400);
  });
});
