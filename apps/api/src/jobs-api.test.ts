import { describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import type { AdapterRegistry } from './services/job-service.js';
import type { JobSourceAdapter, NormalizedJob, RawJob } from '@autojob/automation';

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
  const profiles: any[] = [];
  const resumes: any[] = [];
  const jobSources: any[] = [];
  const jobs: any[] = [];
  let idSeq = 0;
  const nextId = () => `00000000-0000-4000-9000-${String(++idSeq).padStart(12, '0')}`;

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
      update: async ({ where, data }: any) => {
        const idx = profiles.findIndex((p) => p.id === where.id);
        profiles[idx] = { ...profiles[idx], ...data };
        return profiles[idx];
      },
    },
    resumeOriginal: {
      count: async () => 0,
      findMany: async () => [],
      findFirst: async () => null,
      findUnique: async () => null,
      create: async ({ data }: any) => {
        const row = { id: nextId(), ...data };
        resumes.push(row);
        return row;
      },
      updateMany: async () => ({ count: 0 }),
    },
    jobSource: {
      findUnique: async ({ where }: any) => {
        if (where.adapterId) return jobSources.find((s) => s.adapterId === where.adapterId) ?? null;
        if (where.id) return jobSources.find((s) => s.id === where.id) ?? null;
        return null;
      },
      create: async ({ data }: any) => {
        const row = {
          id: nextId(),
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          enabled: true,
          config: {},
          adapterVersion: null,
          lastDiscoveryAt: null,
          ...data,
        };
        jobSources.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = jobSources.findIndex((s) => s.id === where.id);
        if (idx < 0) throw new Error('jobSource not found');
        jobSources[idx] = { ...jobSources[idx], ...data, updatedAt: new Date() };
        return jobSources[idx];
      },
    },
    job: {
      findUnique: async ({ where }: any) => {
        if (where.id) return jobs.find((j) => j.id === where.id) ?? null;
        if (where.fingerprint) return jobs.find((j) => j.fingerprint === where.fingerprint) ?? null;
        if (where.jobSourceId_externalId) {
          const { jobSourceId, externalId } = where.jobSourceId_externalId;
          return (
            jobs.find((j) => j.jobSourceId === jobSourceId && j.externalId === externalId) ?? null
          );
        }
        return null;
      },
      findMany: async ({ where, orderBy, skip, take }: any) => {
        let rows = [...jobs];
        if (where?.status) rows = rows.filter((j) => j.status === where.status);
        if (where?.jobSourceId) rows = rows.filter((j) => j.jobSourceId === where.jobSourceId);
        if (where?.OR) {
          const q = (where.OR[0]?.title?.contains ?? '').toLowerCase();
          rows = rows.filter((j) => {
            const hay = `${j.title} ${j.company} ${j.descriptionText ?? ''}`.toLowerCase();
            return hay.includes(q);
          });
        }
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
        let rows = [...jobs];
        if (where?.status) rows = rows.filter((j) => j.status === where.status);
        if (where?.jobSourceId) rows = rows.filter((j) => j.jobSourceId === where.jobSourceId);
        if (where?.OR) {
          const q = (where.OR[0]?.title?.contains ?? '').toLowerCase();
          rows = rows.filter((j) =>
            `${j.title} ${j.company} ${j.descriptionText ?? ''}`.toLowerCase().includes(q),
          );
        }
        return rows.length;
      },
      create: async ({ data }: any) => {
        if (jobs.some((j) => j.fingerprint === data.fingerprint)) {
          const err: any = new Error('Unique constraint failed on fingerprint');
          err.code = 'P2002';
          err.meta = { target: ['fingerprint'] };
          throw err;
        }
        if (
          jobs.some((j) => j.jobSourceId === data.jobSourceId && j.externalId === data.externalId)
        ) {
          const err: any = new Error('Unique constraint failed on source+external');
          err.code = 'P2002';
          err.meta = { target: ['job_source_id', 'external_id'] };
          throw err;
        }
        const row = {
          id: nextId(),
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          ...data,
        };
        jobs.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = jobs.findIndex((j) => j.id === where.id);
        if (idx < 0) throw new Error('job not found');
        jobs[idx] = { ...jobs[idx], ...data, updatedAt: new Date('2026-01-02T00:00:00.000Z') };
        return jobs[idx];
      },
    },
    $transaction: async (fn: any) => fn(db),
  };

  return { db, settingsRows, profiles, resumes, jobSources, jobs };
}

function makeFakeAdapter(
  overrides?: Partial<JobSourceAdapter> & { jobs?: RawJob[] },
): JobSourceAdapter {
  const rawJobs: RawJob[] = overrides?.jobs ?? [
    {
      externalId: 'ext-1',
      url: 'https://portal.gupy.io/jobs/1?utm=abc',
      title: 'Dev Node.js',
      company: 'Acme',
      descriptionRaw: 'Descricao vaga 1',
      locationRaw: 'Sao Paulo - SP',
      fetchedAt: '2026-01-01T00:00:00.000Z',
      payload: { source: 'gupy', n: 1 },
    },
  ];

  const normalize = (raw: RawJob): NormalizedJob => {
    const base: any = (overrides as any)?.normalize;
    if (typeof base === 'function') return base(raw);
    const id = raw.externalId;
    return {
      externalId: id,
      title: raw.title,
      company: raw.company,
      urlRaw: raw.url,
      urlCanonical: raw.url.split('?')[0] ?? raw.url,
      fingerprint: `fp-${id}`,
      contentFingerprint: `cfp-${id}`,
      location: raw.locationRaw,
      workMode: 'unknown',
      postedAt: undefined,
      descriptionText: raw.descriptionRaw ?? '',
      requirementsText: undefined,
    };
  };

  return {
    id: overrides?.id ?? 'gupy',
    name: overrides?.name ?? 'Gupy',
    kind: overrides?.kind ?? 'scraper',
    supportsDiscovery: true,
    supportsApply: false,
    rateLimit: { maxRequestsPerMinute: 60, minDelayMs: 0 },
    discover: overrides?.discover ?? (async () => rawJobs),
    normalize: overrides?.normalize ?? normalize,
  };
}

async function makeApp(opts?: { adapters?: AdapterRegistry; db?: any }) {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-jobs-'));
  const { logger } = makeLogger();
  const fake = opts?.db ? { db: opts.db } : makeDb();
  const app = createApp({
    db: fake.db,
    authToken: TOKEN,
    storageDir,
    logger,
    clock: () => new Date('2026-01-01T00:00:00.000Z'),
    version: '0.0.0-test',
    jobAdapters: opts?.adapters,
  });
  return { app, fake: (opts?.db ? null : (fake as any)) as any, storageDir };
}

describe('Jobs API (T-0032)', () => {
  it('POST /job-sources/:adapterId/discover persiste jobs e retorna contagens', async () => {
    const adapter = makeFakeAdapter();
    const { app, fake } = await makeApp({ adapters: { gupy: () => adapter } });

    const res = await request(app)
      .post('/api/v1/job-sources/gupy/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['node'] } });

    expect(res.status).toBe(200);
    expect(res.body.data.adapterId).toBe('gupy');
    expect(res.body.data.discovered).toBe(1);
    expect(res.body.data.created).toBe(1);
    expect(res.body.data.updated).toBe(0);
    expect(res.body.data.skipped).toBe(0);
    expect(res.body.data.jobs).toHaveLength(1);
    expect(res.body.data.jobs[0]).toMatchObject({
      externalId: 'ext-1',
      title: 'Dev Node.js',
      company: 'Acme',
      status: 'discovered',
    });
    expect(fake.jobs).toHaveLength(1);
    expect(fake.jobSources).toHaveLength(1);
    expect(fake.jobSources[0].adapterId).toBe('gupy');
  });

  it('dedupe: mesma source+externalId => atualiza (não duplica)', async () => {
    const adapter = makeFakeAdapter();
    const { app, fake } = await makeApp({ adapters: { gupy: () => adapter } });

    await request(app)
      .post('/api/v1/job-sources/gupy/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['node'] } });

    // segunda descoberta: mesmo externalId, muda título (adapter retorna mesmo raw)
    const adapter2 = makeFakeAdapter({
      jobs: [
        {
          externalId: 'ext-1',
          url: 'https://portal.gupy.io/jobs/1?utm=def',
          title: 'Dev Node.js Senior',
          company: 'Acme',
          descriptionRaw: 'Descricao atualizada',
          locationRaw: 'Sao Paulo - SP',
          fetchedAt: '2026-01-02T00:00:00.000Z',
          payload: { source: 'gupy', n: 2 },
        },
      ],
    });
    // rebuild app with same db but adapter2 - easier to call service via new app sharing db
    const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-jobs-'));
    const { logger } = makeLogger();
    const app2 = createApp({
      db: fake.db,
      authToken: TOKEN,
      storageDir,
      logger,
      clock: () => new Date('2026-01-02T00:00:00.000Z'),
      version: '0.0.0-test',
      jobAdapters: { gupy: () => adapter2 },
    });

    const res = await request(app2)
      .post('/api/v1/job-sources/gupy/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['node'] } });

    expect(res.status).toBe(200);
    expect(res.body.data.discovered).toBe(1);
    expect(res.body.data.created).toBe(0);
    expect(res.body.data.updated).toBe(1);
    expect(res.body.data.skipped).toBe(0);
    expect(fake.jobs).toHaveLength(1);
    expect(fake.jobs[0].title).toBe('Dev Node.js Senior');
    expect(fake.jobs[0].externalId).toBe('ext-1');
  });

  it('dedupe: fingerprint já existente (outra origem/external) => não cria, atualiza lastSeenAt', async () => {
    const adapters: AdapterRegistry = {
      gupy: () =>
        makeFakeAdapter({
          id: 'gupy',
          name: 'Gupy',
          jobs: [
            {
              externalId: 'ext-a',
              url: 'https://portal.gupy.io/jobs/a',
              title: 'Dev',
              company: 'Acme',
              descriptionRaw: 'Desc',
              fetchedAt: '2026-01-01T00:00:00.000Z',
              payload: {},
            },
          ],
        }),
      other: () =>
        makeFakeAdapter({
          id: 'other',
          name: 'Other',
          kind: 'api',
          jobs: [
            {
              externalId: 'ext-b',
              url: 'https://example.com/jobs/b',
              title: 'Dev',
              company: 'Acme',
              descriptionRaw: 'Desc',
              fetchedAt: '2026-01-01T00:00:00.000Z',
              payload: {},
            },
          ],
          // force same fingerprint as gupy job
          normalize: (raw: RawJob): NormalizedJob => ({
            externalId: raw.externalId,
            title: raw.title,
            company: raw.company,
            urlRaw: raw.url,
            urlCanonical: raw.url,
            fingerprint: 'fp-ext-a',
            contentFingerprint: 'cfp-x',
            workMode: 'unknown',
            descriptionText: raw.descriptionRaw ?? '',
          }),
        }),
    };

    const { app, fake } = await makeApp({ adapters });

    const first = await request(app)
      .post('/api/v1/job-sources/gupy/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['dev'] } });
    expect(first.status).toBe(200);
    expect(fake.jobs).toHaveLength(1);
    const originalLastSeen = fake.jobs[0].lastSeenAt;

    // second app shares DB but has a later clock so lastSeenAt changes
    const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-jobs-'));
    const { logger } = makeLogger();
    const app2 = createApp({
      db: fake.db,
      authToken: TOKEN,
      storageDir,
      logger,
      clock: () => new Date('2026-01-02T00:00:00.000Z'),
      version: '0.0.0-test',
      jobAdapters: adapters,
    });

    const res = await request(app2)
      .post('/api/v1/job-sources/other/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['dev'] } });

    expect(res.status).toBe(200);
    expect(res.body.data.created).toBe(0);
    expect(res.body.data.skipped).toBe(1);
    expect(fake.jobs).toHaveLength(1); // no duplicate
    expect(new Date(fake.jobs[0].lastSeenAt).getTime()).toBeGreaterThan(
      new Date(originalLastSeen).getTime(),
    );
  });

  it('GET /jobs lista paginado com filtros e GET /jobs/:id retorna detalhe', async () => {
    const adapter = makeFakeAdapter({
      jobs: [
        {
          externalId: 'ext-1',
          url: 'https://portal.gupy.io/jobs/1',
          title: 'Backend Node',
          company: 'Acme',
          descriptionRaw: 'Node e APIs',
          fetchedAt: '2026-01-01T00:00:00.000Z',
          payload: {},
        },
        {
          externalId: 'ext-2',
          url: 'https://portal.gupy.io/jobs/2',
          title: 'Frontend React',
          company: 'Beta',
          descriptionRaw: 'React UI',
          fetchedAt: '2026-01-01T00:00:00.000Z',
          payload: {},
        },
      ],
      normalize: (raw: RawJob): NormalizedJob => ({
        externalId: raw.externalId,
        title: raw.title,
        company: raw.company,
        urlRaw: raw.url,
        urlCanonical: raw.url,
        fingerprint: `fp-${raw.externalId}`,
        contentFingerprint: `cfp-${raw.externalId}`,
        workMode: 'unknown',
        descriptionText: raw.descriptionRaw ?? '',
      }),
    });
    const { app } = await makeApp({ adapters: { gupy: () => adapter } });

    await request(app)
      .post('/api/v1/job-sources/gupy/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['dev'] } });

    const list = await request(app)
      .get('/api/v1/jobs?page=1&pageSize=10')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.meta.total).toBe(2);

    const filtered = await request(app)
      .get('/api/v1/jobs?q=React')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0].title).toBe('Frontend React');

    const id = list.body.data[0].id;
    const detail = await request(app)
      .get(`/api/v1/jobs/${id}`)
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.id).toBe(id);
    expect(detail.body.data).toHaveProperty('urlCanonical');
    expect(detail.body.data).toHaveProperty('fingerprint');
  });

  it('requer auth e valida adapterId', async () => {
    const { app } = await makeApp({ adapters: { gupy: () => makeFakeAdapter() } });

    const noAuth = await request(app)
      .post('/api/v1/job-sources/gupy/discover')
      .send({ criteria: { keywords: ['node'] } });
    expect(noAuth.status).toBe(401);

    const badAdapter = await request(app)
      .post('/api/v1/job-sources/unknown/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['node'] } });
    expect(badAdapter.status).toBe(404);
    expect(badAdapter.body.error.code).toBe('NOT_FOUND');
  });

  it('A3: rejeita q com mais de 200 caracteres', async () => {
    const { app } = await makeApp({ adapters: { gupy: () => makeFakeAdapter() } });

    const res = await request(app)
      .get(`/api/v1/jobs?q=${'a'.repeat(201)}`)
      .set('Authorization', `Bearer ${TOKEN}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('A5: capa resultados do adapter em maxResults (default 200)', async () => {
    const jobs: RawJob[] = Array.from({ length: 5 }, (_, i) => ({
      externalId: `ext-${i + 1}`,
      url: `https://portal.gupy.io/jobs/${i + 1}`,
      title: `Dev ${i + 1}`,
      company: 'Acme',
      descriptionRaw: 'Desc',
      fetchedAt: '2026-01-01T00:00:00.000Z',
      payload: { i },
    }));
    const adapter = makeFakeAdapter({
      jobs,
      normalize: (raw: RawJob): NormalizedJob => ({
        externalId: raw.externalId,
        title: raw.title,
        company: raw.company,
        urlRaw: raw.url,
        urlCanonical: raw.url,
        fingerprint: `fp-${raw.externalId}`,
        contentFingerprint: `cfp-${raw.externalId}`,
        workMode: 'unknown',
        descriptionText: raw.descriptionRaw ?? '',
      }),
    });
    const { app, fake } = await makeApp({ adapters: { gupy: () => adapter } });

    const res = await request(app)
      .post('/api/v1/job-sources/gupy/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['dev'], maxResults: 2 } });

    expect(res.status).toBe(200);
    expect(res.body.data.discovered).toBe(2);
    expect(res.body.data.created).toBe(2);
    expect(fake.jobs).toHaveLength(2);
  });

  it('A1/A2: race P2002 em create (source+externalId) => read-back e update idempotente', async () => {
    const base = makeDb();
    const { db, jobs, jobSources } = base;

    // Pre-create source + existing job (the row that will "win" the race)
    const source = await db.jobSource.create({
      data: { adapterId: 'gupy', name: 'Gupy', kind: 'scraper' },
    });
    const existing = await db.job.create({
      data: {
        jobSourceId: source.id,
        externalId: 'ext-1',
        title: 'Old title',
        company: 'Acme',
        urlRaw: 'https://portal.gupy.io/jobs/1?utm=old',
        urlCanonical: 'https://portal.gupy.io/jobs/1',
        fingerprint: 'fp-old',
        contentFingerprint: 'cfp-old',
        location: null,
        workMode: 'unknown',
        contractType: null,
        seniorityLevel: null,
        postedAt: null,
        descriptionText: 'Old',
        requirementsText: null,
        status: 'discovered',
        rawPayload: {},
        firstSeenAt: new Date('2026-01-01T00:00:00.000Z'),
        lastSeenAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    });

    // Simulate race: findUnique(source+external) returns null ONCE (so code goes to create path),
    // by-fingerprint also misses (fingerprint changed), create throws P2002 (row already exists),
    // then read-back returns the existing row.
    const realFindUnique = db.job.findUnique.bind(db.job);
    let sourceExternalFinds = 0;
    db.job.findUnique = async (args: any) => {
      if (args?.where?.jobSourceId_externalId) {
        sourceExternalFinds += 1;
        if (sourceExternalFinds === 1) return null; // race window
      }
      return realFindUnique(args);
    };

    const realCreate = db.job.create.bind(db.job);
    db.job.create = async (_args: any) => {
      // Force P2002 as if concurrent insert won
      const err: any = new Error('Unique constraint failed');
      err.code = 'P2002';
      err.meta = { target: ['job_source_id', 'external_id'] };
      throw err;
    };

    const adapter = makeFakeAdapter({
      jobs: [
        {
          externalId: 'ext-1',
          url: 'https://portal.gupy.io/jobs/1?utm=new',
          title: 'New title',
          company: 'Acme',
          descriptionRaw: 'New desc',
          fetchedAt: '2026-01-02T00:00:00.000Z',
          payload: { n: 2 },
        },
      ],
      normalize: (raw: RawJob): NormalizedJob => ({
        externalId: raw.externalId,
        title: raw.title,
        company: raw.company,
        urlRaw: raw.url,
        urlCanonical: raw.url.split('?')[0] ?? raw.url,
        fingerprint: 'fp-new',
        contentFingerprint: 'cfp-new',
        workMode: 'unknown',
        descriptionText: raw.descriptionRaw ?? '',
      }),
    });

    const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-jobs-'));
    const { logger } = makeLogger();
    const app = createApp({
      db,
      authToken: TOKEN,
      storageDir,
      logger,
      clock: () => new Date('2026-01-02T00:00:00.000Z'),
      version: '0.0.0-test',
      jobAdapters: { gupy: () => adapter },
    });

    const res = await request(app)
      .post('/api/v1/job-sources/gupy/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['node'] } });

    expect(res.status).toBe(200);
    expect(res.body.data.created).toBe(0);
    expect(res.body.data.updated).toBe(1);
    expect(res.body.data.skipped).toBe(0);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toBe(existing.id);
    expect(jobs[0].title).toBe('New title');

    // restore unused to avoid lint issues in some setups
    void realCreate;
    void jobSources;
  });

  it('A2: race P2002 em create (fingerprint) => read-back e skip idempotente', async () => {
    const base = makeDb();
    const { db, jobs } = base;

    // Pre-create source + existing job owning the fingerprint but different source/externalId
    const sourceA = await db.jobSource.create({
      data: { adapterId: 'gupy', name: 'Gupy', kind: 'scraper' },
    });
    const sourceB = await db.jobSource.create({
      data: { adapterId: 'other', name: 'Other', kind: 'api' },
    });
    await db.job.create({
      data: {
        jobSourceId: sourceA.id,
        externalId: 'ext-a',
        title: 'Original',
        company: 'Acme',
        urlRaw: 'https://a/1',
        urlCanonical: 'https://a/1',
        fingerprint: 'fp-shared',
        contentFingerprint: 'cfp-shared',
        location: null,
        workMode: 'unknown',
        contractType: null,
        seniorityLevel: null,
        postedAt: null,
        descriptionText: null,
        requirementsText: null,
        status: 'discovered',
        rawPayload: {},
        firstSeenAt: new Date('2026-01-01T00:00:00.000Z'),
        lastSeenAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    });

    // Race: findUnique by source+external (sourceB, ext-b) returns null; findUnique by fingerprint returns null once;
    // create throws P2002 fingerprint; then read-back by fingerprint returns existing.
    const realFindUnique = db.job.findUnique.bind(db.job);
    let fpFinds = 0;
    let sourceExternalFinds = 0;
    db.job.findUnique = async (args: any) => {
      if (args?.where?.jobSourceId_externalId) {
        sourceExternalFinds += 1;
        // first lookup (the initial check) returns null to force create path
        if (sourceExternalFinds === 1) return null;
      }
      if (args?.where?.fingerprint === 'fp-shared') {
        fpFinds += 1;
        if (fpFinds === 1) return null; // race window before create
      }
      return realFindUnique(args);
    };

    db.job.create = async () => {
      const err: any = new Error('Unique constraint failed on fingerprint');
      err.code = 'P2002';
      err.meta = { target: ['fingerprint'] };
      throw err;
    };

    const adapter: JobSourceAdapter = {
      id: 'other',
      name: 'Other',
      kind: 'api',
      supportsDiscovery: true,
      supportsApply: false,
      rateLimit: { maxRequestsPerMinute: 60, minDelayMs: 0 },
      discover: async () => [
        {
          externalId: 'ext-b',
          url: 'https://b/1',
          title: 'Other',
          company: 'Acme',
          fetchedAt: '2026-01-02T00:00:00.000Z',
          payload: {},
        },
      ],
      normalize: (raw: RawJob): NormalizedJob => ({
        externalId: raw.externalId,
        title: raw.title,
        company: raw.company,
        urlRaw: raw.url,
        urlCanonical: raw.url,
        fingerprint: 'fp-shared',
        contentFingerprint: 'cfp-shared',
        workMode: 'unknown',
      }),
    };

    const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-jobs-'));
    const { logger } = makeLogger();
    const app = createApp({
      db,
      authToken: TOKEN,
      storageDir,
      logger,
      clock: () => new Date('2026-01-02T00:00:00.000Z'),
      version: '0.0.0-test',
      jobAdapters: { other: () => adapter },
    });

    const res = await request(app)
      .post('/api/v1/job-sources/other/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['dev'] } });

    expect(res.status).toBe(200);
    expect(res.body.data.created).toBe(0);
    expect(res.body.data.skipped).toBe(1);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].externalId).toBe('ext-a');
    expect(new Date(jobs[0].lastSeenAt).toISOString()).toBe('2026-01-02T00:00:00.000Z');
    void sourceB;
  });

  it('A2: P2002 no update por fingerprint collision (race) => degrada mantendo fingerprint antigo', async () => {
    const base = makeDb();
    const { db, jobs } = base;

    const source = await db.jobSource.create({
      data: { adapterId: 'gupy', name: 'Gupy', kind: 'scraper' },
    });
    // existing row (same source+externalId) with old fingerprint
    await db.job.create({
      data: {
        jobSourceId: source.id,
        externalId: 'ext-1',
        title: 'Old',
        company: 'Acme',
        urlRaw: 'https://a/1',
        urlCanonical: 'https://a/1',
        fingerprint: 'fp-old',
        contentFingerprint: 'cfp-old',
        location: null,
        workMode: 'unknown',
        contractType: null,
        seniorityLevel: null,
        postedAt: null,
        descriptionText: 'Old desc',
        requirementsText: null,
        status: 'discovered',
        rawPayload: {},
        firstSeenAt: new Date('2026-01-01T00:00:00.000Z'),
        lastSeenAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    });
    // another row that owns the "new" fingerprint
    const otherSource = await db.jobSource.create({
      data: { adapterId: 'other', name: 'Other', kind: 'api' },
    });
    await db.job.create({
      data: {
        jobSourceId: otherSource.id,
        externalId: 'ext-z',
        title: 'Owner',
        company: 'Acme',
        urlRaw: 'https://b/z',
        urlCanonical: 'https://b/z',
        fingerprint: 'fp-new',
        contentFingerprint: 'cfp-new',
        location: null,
        workMode: 'unknown',
        contractType: null,
        seniorityLevel: null,
        postedAt: null,
        descriptionText: null,
        requirementsText: null,
        status: 'discovered',
        rawPayload: {},
        firstSeenAt: new Date('2026-01-01T00:00:00.000Z'),
        lastSeenAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    });

    // Race: pre-check fpOwner returns null, but update throws P2002 fingerprint.
    const realFindUnique = db.job.findUnique.bind(db.job);
    let fingerprintLookupCount = 0;
    db.job.findUnique = async (args: any) => {
      if (args?.where?.fingerprint === 'fp-new') {
        fingerprintLookupCount += 1;
        // first check (the pre-check in updateBySourceExternal) returns null => race window
        if (fingerprintLookupCount === 1) return null;
      }
      return realFindUnique(args);
    };

    const realUpdate = db.job.update.bind(db.job);
    let updateCalls = 0;
    db.job.update = async (args: any) => {
      updateCalls += 1;
      // first update attempt uses new fingerprint 'fp-new' => simulate unique collision
      if (updateCalls === 1 && args?.data?.fingerprint === 'fp-new') {
        const err: any = new Error('Unique constraint failed on fingerprint');
        err.code = 'P2002';
        err.meta = { target: ['fingerprint'] };
        throw err;
      }
      return realUpdate(args);
    };

    const adapter = makeFakeAdapter({
      jobs: [
        {
          externalId: 'ext-1',
          url: 'https://a/1?new=1',
          title: 'Updated title',
          company: 'Acme',
          descriptionRaw: 'Updated desc',
          fetchedAt: '2026-01-02T00:00:00.000Z',
          payload: { n: 2 },
        },
      ],
      normalize: (raw: RawJob): NormalizedJob => ({
        externalId: raw.externalId,
        title: raw.title,
        company: raw.company,
        urlRaw: raw.url,
        urlCanonical: 'https://a/1',
        fingerprint: 'fp-new', // collides with other row
        contentFingerprint: 'cfp-updated',
        workMode: 'unknown',
        descriptionText: raw.descriptionRaw ?? '',
      }),
    });

    const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-jobs-'));
    const { logger } = makeLogger();
    const app = createApp({
      db,
      authToken: TOKEN,
      storageDir,
      logger,
      clock: () => new Date('2026-01-02T00:00:00.000Z'),
      version: '0.0.0-test',
      jobAdapters: { gupy: () => adapter },
    });

    const res = await request(app)
      .post('/api/v1/job-sources/gupy/discover')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ criteria: { keywords: ['node'] } });

    expect(res.status).toBe(200);
    expect(res.body.data.updated).toBe(1);
    // original row was updated but kept its old fingerprint (degraded safely)
    const updatedRow = jobs.find(
      (j: any) => j.externalId === 'ext-1' && j.jobSourceId === source.id,
    );
    expect(updatedRow.title).toBe('Updated title');
    expect(updatedRow.fingerprint).toBe('fp-old');
    expect(updatedRow.urlCanonical).toBe('https://a/1');
    expect(updatedRow.descriptionText).toBe('Updated desc');
  });
});
