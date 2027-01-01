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

const RESUME_ID = '11111111-1111-4111-8111-111111111111';
const JOB_ID = '22222222-2222-4222-8222-222222222222';
const PROFILE_ID = '33333333-3333-4333-8333-333333333333';

function makeDraft() {
  const now = '2026-01-01T00:00:00.000Z';
  const ref = {
    resumeOriginalId: RESUME_ID,
    section: 'skills' as const,
    rawExcerpt: 'Node.js',
    confidence: 'high' as const,
  };
  const contactRef = {
    resumeOriginalId: RESUME_ID,
    section: 'contact' as const,
    rawExcerpt: 'Ana',
    confidence: 'high' as const,
  };
  return {
    schemaVersion: '1.0.0',
    parsedResume: {
      schemaVersion: '1.0.0',
      parserVersion: '1.0.0',
      sourceFile: {
        path: 'resumes/original/x.pdf',
        hash: 'abc',
        mimeType: 'application/pdf',
        sizeBytes: 10,
      },
      parsedAt: now,
      language: 'pt-BR',
      contact: { fullName: 'Ana Silva', email: 'ana@example.com', links: [], refs: [contactRef] },
      summary: {
        text: 'Dev backend Node.js',
        ref: { ...contactRef, section: 'summary', rawExcerpt: 'Dev backend Node.js' },
      },
      skills: [
        { name: 'Node.js', nameNormalized: 'nodejs', canonicalName: 'nodejs', refs: [ref] },
        {
          name: 'TypeScript',
          nameNormalized: 'typescript',
          canonicalName: 'typescript',
          refs: [ref],
        },
      ],
      experiences: [
        {
          company: 'Acme',
          role: 'Desenvolvedor Backend',
          isCurrent: true,
          startDate: { year: 2021, month: 1, precision: 'month', raw: '01/2021' },
          bullets: ['APIs Node.js'],
          skillsMentioned: ['nodejs', 'typescript'],
          refs: [{ ...ref, section: 'experience', rawExcerpt: 'Acme' }],
        },
      ],
      educations: [],
      certifications: [],
      languages: [],
      projects: [],
      warnings: [],
      needsReview: false,
      stats: { wordCount: 10, sectionCount: 3 },
    },
    review: {
      profile: {
        fullName: 'Ana Silva',
        email: 'ana@example.com',
        phone: undefined,
        location: undefined,
        headline: undefined,
        authorizationStatus: undefined,
        links: [],
        editedByUser: false,
        needsReview: false,
        decision: 'accepted',
      },
      summary: {
        id: '55555555-5555-4555-8555-555555555555',
        data: { text: 'Dev backend Node.js' },
        sourceRefs: [],
        origin: 'parsed',
        editedByUser: false,
        needsReview: false,
        decision: 'accepted',
      },
      skills: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          data: { name: 'Node.js', nameNormalized: 'nodejs', canonicalName: 'nodejs' },
          sourceRefs: [],
          origin: 'parsed',
          editedByUser: false,
          needsReview: false,
          decision: 'accepted',
        },
        {
          id: '66666666-6666-4666-8666-666666666667',
          data: { name: 'TypeScript', nameNormalized: 'typescript', canonicalName: 'typescript' },
          sourceRefs: [],
          origin: 'parsed',
          editedByUser: false,
          needsReview: false,
          decision: 'accepted',
        },
      ],
      experiences: [
        {
          id: '77777777-7777-4777-8777-777777777777',
          data: {
            company: 'Acme',
            role: 'Desenvolvedor Backend',
            isCurrent: true,
            startDate: { year: 2021, month: 1, precision: 'month', raw: '01/2021' },
            bullets: ['APIs Node.js'],
            skillsMentioned: ['nodejs', 'typescript'],
          },
          sourceRefs: [],
          origin: 'parsed',
          editedByUser: false,
          needsReview: false,
          decision: 'accepted',
        },
      ],
      educations: [],
      certifications: [],
      languages: [],
      projects: [],
      warningsAcknowledged: true,
    },
  };
}

function makeDb(opts?: { resumeStatus?: string; noConfirmedResume?: boolean; job?: any }) {
  const profiles: any[] = [
    {
      id: PROFILE_ID,
      fullName: 'Ana',
      email: 'ana@example.com',
      location: 'São Paulo, SP',
      authorizationStatus: 'authorized',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
  ];
  const resumes: any[] = opts?.noConfirmedResume
    ? []
    : [
        {
          id: RESUME_ID,
          profileId: PROFILE_ID,
          status: opts?.resumeStatus ?? 'confirmed',
          filePath: 'resumes/original/x.pdf',
          rawTextPath: null,
          mimeType: 'application/pdf',
          sizeBytes: 10,
          fileHash: 'abc',
          parsedData: makeDraft(),
          parserVersion: '1.0.0',
          parsedAt: new Date('2026-01-01T00:00:00Z'),
          reviewRevision: 0,
          warnings: [],
          error: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
        },
      ];
  const jobs: any[] = [
    opts?.job ?? {
      id: JOB_ID,
      jobSourceId: 'src-1',
      externalId: 'ext-1',
      title: 'Desenvolvedor Node.js',
      company: 'Acme',
      urlRaw: 'https://example.com/job/1',
      urlCanonical: 'https://example.com/job/1',
      fingerprint: 'fp-1',
      contentFingerprint: 'cfp-1',
      location: 'São Paulo, SP',
      workMode: 'remote',
      contractType: null,
      seniorityLevel: null,
      postedAt: null,
      descriptionText: 'Buscamos dev com Node.js e TypeScript. Experiência com APIs.',
      requirementsText: 'Requisitos: Node.js, TypeScript. Diferencial: Docker.',
      status: 'discovered',
      rawPayload: {},
      firstSeenAt: new Date('2026-01-01T00:00:00Z'),
      lastSeenAt: new Date('2026-01-01T00:00:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
  ];
  const analyses: any[] = [];
  const settingsRows: any[] = [];
  let idSeq = 0;
  const nextId = () => `00000000-0000-4000-9000-${String(++idSeq).padStart(12, '0')}`;

  function matchesWhere(row: any, where: any): boolean {
    if (!where) return true;
    for (const [k, v] of Object.entries(where)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if ('not' in (v as any)) {
          if ((v as any).not === null && row[k] == null) return false;
          if ((v as any).not !== null && row[k] === (v as any).not) return false;
          continue;
        }
        if ('in' in (v as any)) {
          if (!(v as any).in.includes(row[k])) return false;
          continue;
        }
        // nested not supported generally
      } else {
        if (row[k] !== v) return false;
      }
    }
    return true;
  }

  function applyOrder(rows: any[], orderBy: any) {
    if (!orderBy) return rows;
    const arr = Array.isArray(orderBy) ? orderBy : [orderBy];
    return rows.sort((a, b) => {
      for (const o of arr) {
        const key = Object.keys(o)[0]!;
        const dir = (o as any)[key] === 'asc' ? 1 : -1;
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
      findFirst: async ({ where, orderBy }: any = {}) => {
        let rows = [...profiles];
        if (where?.email) rows = rows.filter((p) => p.email === where.email);
        if (where?.NOT?.id) rows = rows.filter((p) => p.id !== where.NOT.id);
        rows = applyOrder(rows, orderBy);
        return rows[0] ?? null;
      },
      create: async ({ data }: any) => {
        const row = { id: nextId(), createdAt: new Date(), updatedAt: new Date(), ...data };
        profiles.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = profiles.findIndex((p) => p.id === where.id);
        if (idx < 0) throw new Error('not found');
        profiles[idx] = { ...profiles[idx], ...data };
        return profiles[idx];
      },
    },
    resumeOriginal: {
      count: async () => resumes.length,
      findMany: async () => resumes,
      findFirst: async ({ where, orderBy }: any = {}) => {
        let rows = resumes.filter((r) => matchesWhere(r, where));
        rows = applyOrder([...rows], orderBy);
        return rows[0] ?? null;
      },
      findUnique: async ({ where }: any) => resumes.find((r) => r.id === where.id) ?? null,
      create: async ({ data }: any) => {
        const row = { id: nextId(), ...data };
        resumes.push(row);
        return row;
      },
      updateMany: async () => ({ count: 0 }),
      update: async ({ where, data }: any) => {
        const idx = resumes.findIndex((r) => r.id === where.id);
        resumes[idx] = { ...resumes[idx], ...data };
        return resumes[idx];
      },
    },
    jobSource: {
      findUnique: async () => null,
      create: async ({ data }: any) => ({ id: nextId(), ...data }),
      update: async ({ where, data }: any) => ({ id: where.id, ...data }),
    },
    job: {
      findUnique: async ({ where }: any) => {
        if (where.id) return jobs.find((j) => j.id === where.id) ?? null;
        return null;
      },
      findMany: async () => [],
      count: async () => 0,
      create: async ({ data }: any) => {
        const row = { id: nextId(), ...data };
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
    jobAnalysis: {
      findFirst: async ({ where, orderBy }: any = {}) => {
        let rows = analyses.filter((a) => matchesWhere(a, where));
        rows = applyOrder([...rows], orderBy);
        return rows[0] ?? null;
      },
      findUnique: async ({ where }: any) => analyses.find((a) => a.id === where.id) ?? null,
      create: async ({ data }: any) => {
        // enforce unique (jobId, matcherVersion, profileSnapshotHash)
        const dup = analyses.find(
          (a) =>
            a.jobId === data.jobId &&
            a.matcherVersion === data.matcherVersion &&
            a.profileSnapshotHash === data.profileSnapshotHash,
        );
        if (dup) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          err.meta = { target: ['job_id', 'matcher_version', 'profile_snapshot_hash'] };
          throw err;
        }
        const row = { id: nextId(), createdAt: new Date('2026-01-01T00:00:00.000Z'), ...data };
        analyses.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = analyses.findIndex((a) => a.id === where.id);
        if (idx < 0) throw new Error('not found');
        analyses[idx] = { ...analyses[idx], ...data };
        return analyses[idx];
      },
    },
    $transaction: async (fn: any) => fn(db),
  };

  return { db, settingsRows, profiles, resumes, jobs, analyses };
}

async function makeTestApp(opts?: Parameters<typeof makeDb>[0]) {
  const state = makeDb(opts);
  const { logger } = makeLogger();
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-analysis-test-'));
  const app = createApp({
    db: state.db,
    authToken: TOKEN,
    storageDir,
    logger,
    clock: () => new Date('2026-01-01T00:00:00.000Z'),
  });
  return {
    app,
    db: state.db,
    analyses: state.analyses,
    settingsRows: state.settingsRows,
    jobs: state.jobs,
  };
}

describe('job analysis API', () => {
  it('POST /api/v1/jobs/:id/analyze cria análise e retorna envelope data', async () => {
    const { app, analyses } = await makeTestApp();

    const res = await request(app)
      .post(`/api/v1/jobs/${JOB_ID}/analyze`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      jobId: JOB_ID,
      profileId: PROFILE_ID,
      matcherVersion: '0.1.0',
    });
    expect(typeof res.body.data.score).toBe('number');
    expect(res.body.data.score).toBeGreaterThanOrEqual(0);
    expect(res.body.data.score).toBeLessThanOrEqual(100);
    expect(['eligible', 'review', 'not_eligible']).toContain(res.body.data.eligibility);
    expect(Array.isArray(res.body.data.requirements)).toBe(true);
    expect(Array.isArray(res.body.data.matches)).toBe(true);
    expect(Array.isArray(res.body.data.blockers)).toBe(true);
    expect(res.body.data.profileSnapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect(analyses).toHaveLength(1);
  });

  it('POST analyze é idempotente por (jobId, matcherVersion, profileSnapshotHash) e atualiza a mesma linha', async () => {
    const { app, analyses } = await makeTestApp();

    const r1 = await request(app)
      .post(`/api/v1/jobs/${JOB_ID}/analyze`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();
    const r2 = await request(app)
      .post(`/api/v1/jobs/${JOB_ID}/analyze`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(analyses).toHaveLength(1);
    expect(r2.body.data.id).toBe(r1.body.data.id);
    expect(r2.body.data.profileSnapshotHash).toBe(r1.body.data.profileSnapshotHash);
  });

  it('GET /api/v1/jobs/:id/analysis retorna a última análise', async () => {
    const { app } = await makeTestApp();

    const created = await request(app)
      .post(`/api/v1/jobs/${JOB_ID}/analyze`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();
    expect(created.status).toBe(201);

    const res = await request(app)
      .get(`/api/v1/jobs/${JOB_ID}/analysis`)
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(created.body.data.id);
    expect(res.body.data.jobId).toBe(JOB_ID);
  });

  it('GET /api/v1/jobs/:id/analysis retorna 404 quando não existe análise', async () => {
    const { app } = await makeTestApp();
    const res = await request(app)
      .get(`/api/v1/jobs/${JOB_ID}/analysis`)
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('POST analyze retorna 404 para job inexistente', async () => {
    const { app } = await makeTestApp();
    const res = await request(app)
      .post('/api/v1/jobs/22222222-2222-4222-8222-999999999999/analyze')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('POST analyze retorna 409 quando não há perfil/currículo confirmado', async () => {
    const { app } = await makeTestApp({ noConfirmedResume: true });
    const res = await request(app)
      .post(`/api/v1/jobs/${JOB_ID}/analyze`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MATCHING_PROFILE_NOT_CONFIRMED');
  });

  it('usa thresholds de settings.matching (threshold alto força review/not_eligible)', async () => {
    const { db, settingsRows } = makeDb({
      job: {
        id: JOB_ID,
        jobSourceId: 'src-1',
        externalId: 'ext-1',
        title: 'Desenvolvedor Node.js Sênior',
        company: 'Acme',
        urlRaw: 'https://example.com/job/1',
        urlCanonical: 'https://example.com/job/1',
        fingerprint: 'fp-1',
        contentFingerprint: 'cfp-1',
        location: 'São Paulo, SP',
        workMode: 'remote',
        contractType: null,
        seniorityLevel: null,
        postedAt: null,
        descriptionText: 'Buscamos dev com Node.js e TypeScript. Experiência com APIs.',
        requirementsText:
          'Requisitos obrigatórios: Node.js, TypeScript, Kubernetes. Diferencial: Docker.',
        status: 'discovered',
        rawPayload: {},
        firstSeenAt: new Date('2026-01-01T00:00:00Z'),
        lastSeenAt: new Date('2026-01-01T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
      },
    });
    // Threshold alto: mesmo um match bom não vira eligible
    settingsRows.push(
      {
        key: 'matching.eligible_threshold',
        value: 100,
        updatedAt: new Date('2026-01-01T00:00:00Z'),
      },
      { key: 'matching.review_threshold', value: 99, updatedAt: new Date('2026-01-01T00:00:00Z') },
    );
    const { logger } = makeLogger();
    const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-analysis-test-'));
    const app = createApp({
      db,
      authToken: TOKEN,
      storageDir,
      logger,
      clock: () => new Date('2026-01-01T00:00:00.000Z'),
    });

    const res = await request(app)
      .post(`/api/v1/jobs/${JOB_ID}/analyze`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();
    expect(res.status).toBe(201);
    expect(['review', 'not_eligible']).toContain(res.body.data.eligibility);
  });

  it('rejeita id inválido', async () => {
    const { app } = await makeTestApp();
    const res = await request(app)
      .post('/api/v1/jobs/not-a-uuid/analyze')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send();
    expect(res.status).toBe(400);
  });
});
