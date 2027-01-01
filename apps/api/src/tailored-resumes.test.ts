import { describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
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
const ANALYSIS_ID = '44444444-4444-4444-8444-444444444444';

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
        text: 'Dev backend',
        ref: { ...contactRef, section: 'summary', rawExcerpt: 'Dev backend' },
      },
      skills: [{ name: 'Node.js', nameNormalized: 'nodejs', refs: [ref] }],
      experiences: [
        {
          company: 'Acme',
          role: 'Dev',
          isCurrent: true,
          bullets: ['Fez APIs'],
          skillsMentioned: ['nodejs'],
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
        data: { text: 'Dev backend' },
        sourceRefs: [],
        origin: 'parsed',
        editedByUser: false,
        needsReview: false,
        decision: 'accepted',
      },
      skills: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          data: { name: 'Node.js', nameNormalized: 'nodejs' },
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
            role: 'Dev',
            isCurrent: true,
            bullets: ['Fez APIs'],
            skillsMentioned: ['nodejs'],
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

function makeDb(opts?: { resumeStatus?: string }) {
  const profiles: any[] = [
    {
      id: PROFILE_ID,
      fullName: 'Ana',
      email: 'ana@example.com',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
  ];
  const resumes: any[] = [
    {
      id: RESUME_ID,
      profileId: PROFILE_ID,
      status: opts?.resumeStatus ?? 'confirmed',
      filePath: 'resumes/original/x.pdf',
      rawTextPath: null,
      mimeType: 'application/pdf',
      sizeBytes: 10,
      sha256: 'abc',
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
    { id: JOB_ID, jobSourceId: 'src-1', title: 'Dev', company: 'Acme', status: 'discovered' },
  ];
  const analyses: any[] = [];
  const tailored: any[] = [];

  const db: any = {
    $queryRaw: async () => 1,
    profile: {
      findFirst: async ({ where, orderBy }: any) => {
        let rows = [...profiles];
        if (where?.email) rows = rows.filter((p) => p.email === where.email);
        if (where?.NOT?.id) rows = rows.filter((p) => p.id !== where.NOT.id);
        if (orderBy) {
          rows.sort((a, b) => {
            for (const o of orderBy) {
              const key = Object.keys(o)[0]!;
              const dir = (o as any)[key] === 'asc' ? 1 : -1;
              if (a[key] < b[key]) return -1 * dir;
              if (a[key] > b[key]) return 1 * dir;
            }
            return 0;
          });
        }
        return rows[0] ?? null;
      },
      create: async ({ data }: any) => {
        const row = {
          id: data.id ?? PROFILE_ID,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        profiles.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const i = profiles.findIndex((p) => p.id === where.id);
        profiles[i] = { ...profiles[i], ...data };
        return profiles[i];
      },
    },
    resumeOriginal: {
      findFirst: async ({ where }: any) =>
        resumes.find(
          (r) =>
            (!where?.id || r.id === where.id) &&
            (!where?.profileId || r.profileId === where.profileId),
        ) ?? null,
      findUnique: async ({ where }: any) => resumes.find((r) => r.id === where.id) ?? null,
      count: async () => resumes.length,
      findMany: async () => resumes,
    },
    job: {
      findUnique: async ({ where }: any) => jobs.find((j) => j.id === where.id) ?? null,
    },
    jobAnalysis: {
      findUnique: async ({ where }: any) => analyses.find((a) => a.id === where.id) ?? null,
      findFirst: async ({ where }: any) =>
        analyses.find(
          (a) =>
            (!where?.jobId || a.jobId === where.jobId) &&
            (!where?.matcherVersion || a.matcherVersion === where.matcherVersion) &&
            (!where?.profileSnapshotHash || a.profileSnapshotHash === where.profileSnapshotHash),
        ) ?? null,
      create: async ({ data }: any) => {
        const row = {
          id: data.id ?? ANALYSIS_ID,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          ...data,
        };
        // enforce unique (jobId, matcherVersion, profileSnapshotHash)
        const dup = analyses.find(
          (a) =>
            a.jobId === row.jobId &&
            a.matcherVersion === row.matcherVersion &&
            a.profileSnapshotHash === row.profileSnapshotHash,
        );
        if (dup) {
          const err: any = new Error('Unique');
          err.code = 'P2002';
          throw err;
        }
        analyses.push(row);
        return row;
      },
    },
    tailoredResume: {
      findFirst: async ({ where }: any) =>
        tailored.find(
          (r) =>
            (!where?.id || r.id === where.id) &&
            (!where?.profileId || r.profileId === where.profileId) &&
            (!where?.resumeOriginalId || r.resumeOriginalId === where.resumeOriginalId) &&
            (!where?.jobId || r.jobId === where.jobId) &&
            (!where?.templateVersion || r.templateVersion === where.templateVersion) &&
            (!where?.planHash || r.planHash === where.planHash),
        ) ?? null,
      findMany: async ({ where, skip, take }: any) => {
        let rows = tailored.filter(
          (r) =>
            (!where?.profileId || r.profileId === where.profileId) &&
            (!where?.resumeOriginalId || r.resumeOriginalId === where.resumeOriginalId) &&
            (!where?.jobId || r.jobId === where.jobId) &&
            (!where?.status || r.status === where.status),
        );
        rows = rows.sort(
          (a, b) => (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0),
        );
        return rows.slice(skip ?? 0, (skip ?? 0) + (take ?? rows.length));
      },
      count: async ({ where }: any) =>
        tailored.filter(
          (r) =>
            (!where?.profileId || r.profileId === where.profileId) &&
            (!where?.resumeOriginalId || r.resumeOriginalId === where.resumeOriginalId) &&
            (!where?.jobId || r.jobId === where.jobId) &&
            (!where?.status || r.status === where.status),
        ).length,
      create: async ({ data }: any) => {
        const dup = tailored.find(
          (r) =>
            r.resumeOriginalId === data.resumeOriginalId &&
            r.jobId === data.jobId &&
            r.templateVersion === data.templateVersion &&
            r.planHash === data.planHash,
        );
        if (dup) {
          const err: any = new Error('Unique');
          err.code = 'P2002';
          throw err;
        }
        const row = {
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          ...data,
        };
        tailored.push(row);
        return row;
      },
    },
    $transaction: async (fn: any) => fn(db),
    _stores: { profiles, resumes, jobs, analyses, tailored },
  };
  return db;
}

function makeApp(db: any, storageDir: string) {
  const { logger } = makeLogger();
  let seq = 0;
  const ids = [
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
  ];
  const pdfRunner = async (args: any) => {
    // fake soffice: write a dummy pdf
    await fs.mkdir(args.outputDir, { recursive: true });
    const out = path.join(args.outputDir, `${args.baseName}.pdf`);
    await fs.writeFile(out, Buffer.from('%PDF-1.4 fake'));
    return { exitCode: 0, stdout: '', stderr: '' };
  };
  return createApp({
    db,
    authToken: TOKEN,
    storageDir,
    logger,
    clock: () => new Date('2026-01-01T00:00:00.000Z'),
    idFactory: () => ids[seq++] ?? `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${seq}`,
    eventIdFactory: () => `01TEST${String(seq).padStart(20, '0')}`,
    version: 'test',
    pdfRunner,
  });
}

function baseMatch() {
  return {
    schemaVersion: '1.0.0',
    jobId: JOB_ID,
    requirements: [
      {
        id: 'req-1',
        category: 'skill',
        text: 'Node.js',
        canonicalValue: 'nodejs',
        level: 'required',
      },
    ],
    matches: [
      {
        requirementId: 'req-1',
        state: 'matched',
        matchedBy: [
          { kind: 'skill', itemId: '66666666-6666-4666-8666-666666666666', evidence: {} },
        ],
      },
    ],
  };
}

describe('tailored-resumes API', () => {
  it('POST creates validated tailored resume (happy path)', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aj-tailor-'));
    const db = makeDb();
    const app = makeApp(db, dir);

    const res = await request(app)
      .post('/api/v1/tailored-resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({
        resumeOriginalId: RESUME_ID,
        jobId: JOB_ID,
        match: baseMatch(),
        format: 'docx',
      });

    expect(res.status).toBe(201);
    expect(res.headers.location).toMatch(/\/api\/v1\/tailored-resumes\//);
    expect(res.body.data.status).toBe('validated');
    expect(res.body.data.integrityOk).toBe(true);
    expect(res.body.data.jobId).toBe(JOB_ID);
    expect(res.body.data.resumeOriginalId).toBe(RESUME_ID);
    expect(res.body.data.downloadUrl).toContain('/download');

    // docx file written
    const stored = db._stores.tailored[0];
    expect(stored.filePath).toContain('resumes/tailored/');
    expect(stored.filePath).toContain('.docx');
    const abs = path.join(dir, stored.filePath);
    const stat = await fs.stat(abs);
    expect(stat.size).toBeGreaterThan(0);
    // no pdf requested
    await expect(fs.stat(path.join(path.dirname(abs), 'resume.pdf'))).rejects.toBeTruthy();
  });

  it('POST returns 409 when CV is not confirmed', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aj-tailor-'));
    const db = makeDb({ resumeStatus: 'parsed' });
    const app = makeApp(db, dir);

    const res = await request(app)
      .post('/api/v1/tailored-resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ resumeOriginalId: RESUME_ID, jobId: JOB_ID, match: baseMatch() });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.details.reason).toBe('RESUME_NOT_CONFIRMED');
  });

  it('rejects missing auth and invalid body', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aj-tailor-'));
    const db = makeDb();
    const app = makeApp(db, dir);

    const noAuth = await request(app)
      .post('/api/v1/tailored-resumes')
      .send({ resumeOriginalId: RESUME_ID, jobId: JOB_ID, match: baseMatch() });
    expect(noAuth.status).toBe(401);

    const badBody = await request(app)
      .post('/api/v1/tailored-resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ jobId: JOB_ID });
    expect(badBody.status).toBe(400);
    expect(badBody.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('download blocked when failed', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aj-tailor-'));
    const db = makeDb();
    // seed a failed tailored resume
    db._stores.tailored.push({
      id: '99999999-9999-4999-8999-999999999999',
      resumeOriginalId: RESUME_ID,
      profileId: PROFILE_ID,
      jobId: JOB_ID,
      jobAnalysisId: ANALYSIS_ID,
      templateId: 'classic',
      templateVersion: '1.0.0',
      plan: {},
      planHash: 'hash',
      inputsHash: 'in',
      filePath: null,
      fileHash: null,
      format: 'docx',
      integrityCheck: { ok: false },
      status: 'failed',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    });
    const app = makeApp(db, dir);

    const res = await request(app)
      .get('/api/v1/tailored-resumes/99999999-9999-4999-8999-999999999999/download?format=docx')
      .set('Authorization', `Bearer ${TOKEN}`);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });
});
