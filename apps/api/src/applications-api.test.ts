import { describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
  const profiles: any[] = [];
  const jobs: any[] = [];
  const tailoredResumes: any[] = [];
  const applications: any[] = [];
  const applicationEvents: any[] = [];
  const settingsRows: any[] = [];
  let idSeq = 0;
  let eventSeq = 0;
  const nextId = () => `00000000-0000-4000-9000-${String(++idSeq).padStart(12, '0')}`;
  const nextEventId = () => ++eventSeq;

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
    profile: {
      findFirst: async () => profiles[0] ?? null,
      create: async ({ data }: any) => {
        const row = { id: nextId(), createdAt: new Date(), updatedAt: new Date(), ...data };
        profiles.push(row);
        return row;
      },
    },
    job: {
      findUnique: async ({ where }: any) => jobs.find((j) => j.id === where.id) ?? null,
    },
    tailoredResume: {
      findUnique: async ({ where }: any) => tailoredResumes.find((t) => t.id === where.id) ?? null,
    },
    application: {
      findUnique: async ({ where, include }: any) => {
        const row = applications.find((a) => a.id === where.id) ?? null;
        if (!row) return null;
        if (include?.events) {
          const evs = applicationEvents.filter((e) => e.applicationId === row.id);
          evs.sort((a, b) => b.id - a.id);
          const take = include.events.take ?? evs.length;
          return { ...row, events: evs.slice(0, take).map((e) => ({ ...e })) };
        }
        return { ...row };
      },
      findMany: async ({ where, orderBy, skip, take, include }: any) => {
        let rows = [...applications];
        if (where?.status) rows = rows.filter((r) => r.status === where.status);
        if (where?.jobId) rows = rows.filter((r) => r.jobId === where.jobId);
        if (orderBy) {
          rows.sort((a, b) => {
            for (const o of orderBy) {
              const key = Object.keys(o)[0]!;
              const dir = (o as any)[key] === 'desc' ? -1 : 1;
              const av = a[key];
              const bv = b[key];
              if (av === bv) continue;
              if (av == null) return 1;
              if (bv == null) return -1;
              return av < bv ? -1 * dir : 1 * dir;
            }
            return 0;
          });
        }
        rows = rows.slice(skip ?? 0, (skip ?? 0) + (take ?? rows.length));
        return rows.map((row) => {
          if (include?.events) {
            const evs = applicationEvents.filter((e) => e.applicationId === row.id);
            evs.sort((a, b2) => b2.id - a.id);
            const t = include.events.take ?? evs.length;
            return { ...row, events: evs.slice(0, t).map((e) => ({ ...e })) };
          }
          return { ...row };
        });
      },
      count: async ({ where }: any) => {
        let rows = [...applications];
        if (where?.status) rows = rows.filter((r) => r.status === where.status);
        if (where?.jobId) rows = rows.filter((r) => r.jobId === where.jobId);
        return rows.length;
      },
      create: async ({ data }: any) => {
        if (applications.some((a) => a.jobId === data.jobId && a.profileId === data.profileId)) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          err.meta = { target: ['job_id', 'profile_id'] };
          throw err;
        }
        const row = {
          id: nextId(),
          pausedReason: null,
          failReason: null,
          submittedAt: null,
          confirmedAt: null,
          confirmation: null,
          lastTaskRunId: null,
          createdAt: data.createdAt ?? new Date(),
          updatedAt: data.updatedAt ?? new Date(),
          ...data,
        };
        applications.push(row);
        return { ...row };
      },
      update: async ({ where, data }: any) => {
        const idx = applications.findIndex((a) => a.id === where.id);
        if (idx < 0) throw new Error('application not found');
        applications[idx] = { ...applications[idx], ...data };
        return { ...applications[idx] };
      },
    },
    applicationEvent: {
      create: async ({ data }: any) => {
        const row = {
          id: nextEventId(),
          taskRunId: null,
          payload: null,
          fromStatus: null,
          toStatus: null,
          createdAt: data.createdAt ?? new Date(),
          ...data,
        };
        applicationEvents.push(row);
        return { ...row };
      },
      findMany: async ({ where, orderBy, take }: any) => {
        const rows = applicationEvents.filter((e) => e.applicationId === where.applicationId);
        if (orderBy?.id === 'desc') rows.sort((a, b) => b.id - a.id);
        return rows.slice(0, take ?? rows.length).map((e) => ({ ...e }));
      },
    },
    $transaction: async (fn: any) => fn(db),
  };

  return { db, profiles, jobs, tailoredResumes, applications, applicationEvents };
}

async function makeApp(
  opts: {
    enqueueApply?: (args: { applicationId: string }) => Promise<{ jobId: string; queue: string }>;
  } = {},
) {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-apps-'));
  const { logger } = makeLogger();
  const fake = makeDb();
  const app = createApp({
    db: fake.db,
    authToken: TOKEN,
    storageDir,
    logger,
    clock: () => new Date('2026-01-01T00:00:00.000Z'),
    version: '0.0.0-test',
    enqueueApply: opts.enqueueApply,
  });
  return { app, fake };
}

function seedBase(fake: ReturnType<typeof makeDb>) {
  const profile = {
    id: '00000000-0000-4000-8000-000000000001',
    fullName: 'Lucas',
    email: 'lucas@example.com',
  };
  fake.profiles.push(profile);
  const job = {
    id: '00000000-0000-4000-8000-000000000010',
    title: 'Dev',
    company: 'Acme',
  };
  fake.jobs.push(job);
  const tailored = {
    id: '00000000-0000-4000-8000-000000000020',
    profileId: profile.id,
    jobId: job.id,
  };
  fake.tailoredResumes.push(tailored);
  return { profile, job, tailored };
}

describe('Applications API (T-0054)', () => {
  it('POST /applications cria candidatura (manual -> draft)', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const res = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('draft');
    expect(res.body.data.mode).toBe('manual');
    expect(res.body.data.jobId).toBe(job.id);
    expect(res.body.data.tailoredResumeId).toBe(tailored.id);
    expect(res.headers.location).toContain(`/api/v1/applications/${res.body.data.id}`);
    expect(fake.applications).toHaveLength(1);
    expect(fake.applicationEvents).toHaveLength(1);
    expect(fake.applicationEvents[0].type).toBe('application.created');
  });

  it('POST /applications cria candidatura (approved mode -> pending_approval)', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const res = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'approved' });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('pending_approval');
  });

  it('POST /applications valida body strict e referências', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const extra = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual', nope: true });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe('VALIDATION_ERROR');

    const badJob = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({
        jobId: '00000000-0000-4000-8000-999999999999',
        tailoredResumeId: tailored.id,
        mode: 'manual',
      });
    expect(badJob.status).toBe(404);

    const badTailored = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({
        jobId: job.id,
        tailoredResumeId: '00000000-0000-4000-8000-999999999999',
        mode: 'manual',
      });
    expect(badTailored.status).toBe(404);
  });

  it('POST /applications rejeita tailoredResume de outro job', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored, profile } = seedBase(fake);
    const otherJob = { id: '00000000-0000-4000-8000-000000000011', title: 'Other', company: 'B' };
    fake.jobs.push(otherJob);
    // tailored belongs to original job
    expect(tailored.jobId).toBe(job.id);

    const res = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: otherJob.id, tailoredResumeId: tailored.id, mode: 'manual' });

    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('TAILORED_RESUME_JOB_MISMATCH');
    expect(profile.id).toBeTruthy();
  });

  it('GET /applications lista paginada e filtra por status', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    // create two
    await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });

    // second app needs different job due unique(jobId,profileId)
    const job2 = { id: '00000000-0000-4000-8000-000000000012', title: 'Dev2', company: 'Acme' };
    fake.jobs.push(job2);
    const tailored2 = {
      id: '00000000-0000-4000-8000-000000000021',
      profileId: fake.profiles[0].id,
      jobId: job2.id,
    };
    fake.tailoredResumes.push(tailored2);
    await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job2.id, tailoredResumeId: tailored2.id, mode: 'approved' });

    const list = await request(app)
      .get('/api/v1/applications?page=1&pageSize=10')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.meta.total).toBe(2);
    expect(list.body.meta.page).toBe(1);

    const filtered = await request(app)
      .get('/api/v1/applications?status=draft')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0].status).toBe('draft');
  });

  it('GET /applications/:id retorna detalhe com eventos', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;

    const res = await request(app)
      .get(`/api/v1/applications/${id}`)
      .set('Authorization', `Bearer ${TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(id);
    expect(Array.isArray(res.body.data.lastEvents)).toBe(true);
    expect(res.body.data.lastEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('POST /applications/:id/confirm marca submitted+confirmed com evidência', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;

    const res = await request(app)
      .post(`/api/v1/applications/${id}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({
        confirmation: {
          method: 'success_url',
          evidenceUrl: 'https://example.com/applications/123',
          note: 'Confirmado manualmente',
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('submitted');
    expect(res.body.data.submittedAt).toBeTruthy();
    expect(res.body.data.confirmedAt).toBeTruthy();
    expect(res.body.data.confirmation.confirmed).toBe(true);
    expect(res.body.data.confirmation.method).toBe('success_url');
    expect(res.body.data.confirmation.evidenceUrl).toBe('https://example.com/applications/123');
    expect(res.body.data.lastEvents[0].type).toBe('application.submitted');

    // persisted
    const stored = fake.applications.find((a: any) => a.id === id);
    expect(stored.status).toBe('submitted');
    expect(stored.confirmation.method).toBe('success_url');
  });

  it('POST /applications/:id/confirm rejeita body inválido/sem confirmação explícita', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;

    const missing = await request(app)
      .post(`/api/v1/applications/${id}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({});
    expect(missing.status).toBe(400);

    const extra = await request(app)
      .post(`/api/v1/applications/${id}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ confirmation: { method: 'success_url' }, extra: true });
    expect(extra.status).toBe(400);

    const badMethod = await request(app)
      .post(`/api/v1/applications/${id}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ confirmation: { method: 'nope' } });
    expect(badMethod.status).toBe(400);
  });

  it('POST /applications/:id/confirm rejeita quando já submetida', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;

    const ok = await request(app)
      .post(`/api/v1/applications/${id}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ confirmation: { method: 'email_receipt', note: 'ok' } });
    expect(ok.status).toBe(200);

    const again = await request(app)
      .post(`/api/v1/applications/${id}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ confirmation: { method: 'email_receipt', note: 'ok' } });
    expect(again.status).toBe(409);
    expect(again.body.error.details.reason).toBe('APPLICATION_ALREADY_SUBMITTED');
  });

  it('POST /applications/:id/fail marca como failed com reason', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;

    // move to in_progress via confirm path? fail is only valid from in_progress/paused.
    // create a second app and force status to in_progress to test fail endpoint directly.
    fake.applications[0].status = 'in_progress';

    const res = await request(app)
      .post(`/api/v1/applications/${id}/fail`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ reason: 'form error' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('failed');
    expect(res.body.data.failReason).toContain('form error');
  });

  it('POST /applications/:id/fail rejeita transição inválida', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);

    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;
    // draft -> failed is not allowed by transition table
    const res = await request(app)
      .post(`/api/v1/applications/${id}/fail`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ reason: 'x' });

    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('APPLICATION_INVALID_TRANSITION');
  });

  it('POST /applications/:id/run retorna 409 quando estado não elegível', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);
    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' }); // draft
    const id = created.body.data.id;

    const res = await request(app)
      .post(`/api/v1/applications/${id}/run`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();

    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('APPLICATION_INVALID_TRANSITION');
  });

  it('POST /applications/:id/run retorna 503 quando fila não configurada (estado elegível)', async () => {
    const { app, fake } = await makeApp();
    const { job, tailored } = seedBase(fake);
    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;
    // força estado elegível (approved) no fake db
    const row = fake.applications.find((a: any) => a.id === id);
    row.status = 'approved';

    const res = await request(app)
      .post(`/api/v1/applications/${id}/run`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();

    expect(res.status).toBe(503);
    expect(res.body.error.details.reason).toBe('APPLY_QUEUE_NOT_CONFIGURED');
  });

  it('POST /applications/:id/run enfileira quando configurado (202)', async () => {
    const calls: any[] = [];
    const { app, fake } = await makeApp({
      enqueueApply: async ({ applicationId }) => {
        calls.push(applicationId);
        return { jobId: `apply-${applicationId}`, queue: 'apply' };
      },
    });
    const { job, tailored } = seedBase(fake);
    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;
    const row = fake.applications.find((a: any) => a.id === id);
    row.status = 'approved';

    const res = await request(app)
      .post(`/api/v1/applications/${id}/run`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();

    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({
      applicationId: id,
      queued: true,
      queue: 'apply',
      jobId: `apply-${id}`,
    });
    expect(calls).toEqual([id]);
  });

  it('POST /applications/:id/run permite estado paused (retomada)', async () => {
    const calls: any[] = [];
    const { app, fake } = await makeApp({
      enqueueApply: async ({ applicationId }) => {
        calls.push(applicationId);
        return { jobId: `apply-${applicationId}`, queue: 'apply' };
      },
    });
    const { job, tailored } = seedBase(fake);
    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'manual' });
    const id = created.body.data.id;
    const row = fake.applications.find((a: any) => a.id === id);
    row.status = 'paused';

    const res = await request(app)
      .post(`/api/v1/applications/${id}/run`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();

    expect(res.status).toBe(202);
    expect(calls).toEqual([id]);
  });

  it('POST /applications/:id/approve aprova pending_approval e permite run', async () => {
    const calls: any[] = [];
    const { app, fake } = await makeApp({
      enqueueApply: async ({ applicationId }) => {
        calls.push(applicationId);
        return { jobId: `apply-${applicationId}`, queue: 'apply' };
      },
    });
    const { job, tailored } = seedBase(fake);
    const created = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: job.id, tailoredResumeId: tailored.id, mode: 'approved' }); // pending_approval
    const id = created.body.data.id;
    expect(created.body.data.status).toBe('pending_approval');

    const approved = await request(app)
      .post(`/api/v1/applications/${id}/approve`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('approved');

    const run = await request(app)
      .post(`/api/v1/applications/${id}/run`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();
    expect(run.status).toBe(202);
    expect(calls).toEqual([id]);
  });
});
