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
  const settingsRows: any[] = [];
  const profiles: any[] = [];
  const resumes: any[] = [];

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
      findFirst: async ({ orderBy, where }: any) => {
        let rows = [...profiles];
        if (where?.email) rows = rows.filter((p) => p.email === where.email);
        if (where?.NOT?.id) rows = rows.filter((p) => p.id !== where.NOT.id);
        if (orderBy) {
          rows.sort((a, b) => {
            for (const o of orderBy) {
              const key = Object.keys(o)[0]!;
              const dir = (o as any)[key] === 'asc' ? 1 : -1;
              const av = a[key];
              const bv = b[key];
              if (av < bv) return -1 * dir;
              if (av > bv) return 1 * dir;
            }
            return 0;
          });
        }
        return rows[0] ?? null;
      },
      create: async ({ data }: any) => {
        const row = {
          id: data.id ?? `profile-${profiles.length + 1}`,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          phone: null,
          location: null,
          headline: null,
          summaryText: null,
          links: null,
          authorizationStatus: null,
          ...data,
        };
        profiles.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = profiles.findIndex((p) => p.id === where.id);
        if (idx < 0) throw new Error('not found');
        profiles[idx] = { ...profiles[idx], ...data, updatedAt: new Date() };
        return profiles[idx];
      },
    },
    resumeOriginal: {
      count: async ({ where }: any) =>
        resumes.filter((r) => r.profileId === where.profileId).length,
      findMany: async ({ where, orderBy, skip, take }: any) => {
        const rows = resumes.filter((r) => r.profileId === where.profileId);
        if (orderBy) {
          rows.sort((a, b) => {
            for (const o of orderBy) {
              const key = Object.keys(o)[0]!;
              const dir = (o as any)[key] === 'desc' ? -1 : 1;
              const av = a[key];
              const bv = b[key];
              if (av < bv) return -1 * dir;
              if (av > bv) return 1 * dir;
            }
            return 0;
          });
        }
        return rows.slice(skip ?? 0, (skip ?? 0) + (take ?? rows.length));
      },
      findFirst: async ({ where, orderBy }: any) => {
        let rows = [...resumes];
        if (where?.profileId) rows = rows.filter((r) => r.profileId === where.profileId);
        if (where?.id) rows = rows.filter((r) => r.id === where.id);
        if (orderBy) {
          rows.sort((a, b) => {
            for (const o of orderBy) {
              const key = Object.keys(o)[0]!;
              const dir = (o as any)[key] === 'desc' ? -1 : 1;
              const av = a[key];
              const bv = b[key];
              if (av < bv) return -1 * dir;
              if (av > bv) return 1 * dir;
            }
            return 0;
          });
        }
        return rows[0] ?? null;
      },
      findUnique: async ({ where }: any) => {
        if (where.id) return resumes.find((r) => r.id === where.id) ?? null;
        if (where.fileHash) return resumes.find((r) => r.fileHash === where.fileHash) ?? null;
        return null;
      },
      create: async ({ data }: any) => {
        if (resumes.some((r) => r.fileHash === data.fileHash)) {
          const err: any = new Error('Unique constraint');
          err.code = 'P2002';
          err.meta = { target: ['file_hash'] };
          throw err;
        }
        const row = {
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          ...data,
        };
        resumes.push(row);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const r of resumes) {
          if (where.id && r.id !== where.id) continue;
          if (where.reviewRevision !== undefined && r.reviewRevision !== where.reviewRevision)
            continue;
          if (where.status?.in && !where.status.in.includes(r.status)) continue;
          Object.assign(r, data, { updatedAt: new Date() });
          count++;
        }
        return { count };
      },
    },
    $transaction: async (fn: any) => fn(db),
  };

  return { db, settingsRows, profiles, resumes };
}

async function makeApp(opts?: { token?: string; db?: any }) {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-test-'));
  const { logger, entries } = makeLogger();
  const fake = opts?.db ? { db: opts.db } : makeDb();
  const app = createApp({
    db: fake.db,
    authToken: opts?.token ?? TOKEN,
    storageDir,
    logger,
    clock: () => new Date('2026-01-01T00:00:00.000Z'),
    idFactory: (() => {
      let i = 0;
      return () => `00000000-0000-4000-8000-${String(++i).padStart(12, '0')}`;
    })(),
    eventIdFactory: (() => {
      let i = 0;
      return (_ms: number) => `01ARZ3NDEKTSV4RRFFQ69G5F${String(i++).padStart(2, '0').slice(-2)}`;
    })(),
    version: '0.0.0-test',
  });
  return { app, storageDir, loggerEntries: entries, fake: fake as any };
}

describe('API Fase 1', () => {
  it('health sem auth retorna 200 ok', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.db).toBe('ok');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['pragma']).toBe('no-cache');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('health degradado retorna 503 envelope sucesso', async () => {
    const { db } = makeDb();
    db.$queryRaw = async () => {
      throw new Error('db down');
    };
    const { app } = await makeApp({ db });
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.body.data.status).toBe('degraded');
    expect(res.body.data.db).toBe('error');
    expect(res.body.error).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('auth: missing token => 401 MISSING_TOKEN', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/settings');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.body.error.details.reason).toBe('MISSING_TOKEN');
    expect(res.body.error.requestId).toBeTruthy();
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('auth: invalid token => 401 INVALID_TOKEN', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/settings').set('Authorization', 'Bearer wrong');
    expect(res.status).toBe(401);
    expect(res.body.error.details.reason).toBe('INVALID_TOKEN');
  });

  it('auth: ?token não autentica', async () => {
    const { app } = await makeApp();
    const res = await request(app).get(`/api/v1/settings?token=${TOKEN}`);
    expect(res.status).toBe(401);
    expect(res.body.error.details.reason).toBe('MISSING_TOKEN');
  });

  it('auth: X-Api-Token funciona', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/settings').set('X-Api-Token', TOKEN);
    expect(res.status).toBe(200);
    expect(res.body.data.killSwitch).toBe(false);
  });

  it('settings GET retorna defaults quando vazio', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/settings').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.data.killSwitch).toBe(false);
    expect(res.body.data.matching.eligibleThreshold).toBe(70);
    expect(res.body.data.tailoring.maxExperiences).toBe(4);
    expect(res.body.data.updatedAt).toBeTruthy();
  });

  it('settings PUT campo ausente => 400 VALIDATION_ERROR', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .put('/api/v1/settings')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ killSwitch: true }); // missing other fields
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(res.body.error.details.issues)).toBe(true);
  });

  it('upload rejeita content-type inválido', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ nope: true });
    expect(res.status).toBe(400);
    expect(res.body.error.details.reason).toBe('INVALID_CONTENT_TYPE');
  });

  it('upload rejeita extensão não suportada', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', Buffer.from('hello'), { filename: 'cv.txt', contentType: 'text/plain' });
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('RESUME_UNSUPPORTED_FORMAT');
  });

  it('upload rejeita magic bytes inválidos (pdf nome com zip)', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', Buffer.from('PK\x03\x04garbage'), {
        filename: 'cv.pdf',
        contentType: 'application/pdf',
      });
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('RESUME_UNSUPPORTED_FORMAT');
  });

  it('upload rejeita arquivo > 5MiB', async () => {
    const { app } = await makeApp();
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41);
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', big, { filename: 'cv.pdf', contentType: 'application/pdf' });
    expect([413]).toContain(res.status);
    expect(res.body.error.code).toBe('RESUME_FILE_TOO_LARGE');
  });

  it('respostas /api/v1 incluem no-store (404)', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/nope').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['pragma']).toBe('no-cache');
  });

  it('GET /api/v1/resumes/current sem dados => 404 NO_RESUME', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .get('/api/v1/resumes/current')
      .set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(404);
    expect(res.body.error.details.reason).toBe('NO_RESUME');
  });

  it('SSE rejeita ?token sem header', async () => {
    const { app } = await makeApp();
    const res = await request(app).get(`/api/v1/events?token=${TOKEN}`);
    expect(res.status).toBe(401);
    expect(res.body.error.details.reason).toBe('MISSING_TOKEN');
  });

  it('revisão: conflito de revisão retorna 409 REVIEW_REVISION_CONFLICT', async () => {
    const { app, fake } = await makeApp();
    // seed profile + resume
    fake.db.profile.create({
      data: { id: 'p1', fullName: 'Perfil local', email: 'local@autojob.invalid' },
    });
    fake.db.resumeOriginal.create({
      data: {
        id: '00000000-0000-4000-8000-000000000099',
        profileId: 'p1',
        filePath: 'resumes/original/00000000-0000-4000-8000-000000000099.pdf',
        fileHash: 'h1',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        status: 'parsed',
        warnings: [],
        error: null,
        parsedData: {
          schemaVersion: '1.0.0',
          parsedResume: {
            schemaVersion: '1.1.0',
            parserVersion: '0.1.0',
            sourceFile: {
              path: 'resumes/original/00000000-0000-4000-8000-000000000099.pdf',
              hash: 'h1',
              mimeType: 'application/pdf',
              sizeBytes: 10,
            },
            parsedAt: '2026-01-01T00:00:00.000Z',
            language: 'pt-BR',
            contact: { links: [], refs: [] },
            skills: [],
            experiences: [],
            educations: [],
            certifications: [],
            languages: [],
            projects: [],
            warnings: [],
            needsReview: false,
            stats: { wordCount: 0, sectionCount: 0 },
          },
          review: {
            profile: {
              fullName: 'Ana',
              email: 'ana@example.com',
              links: [],
              editedByUser: false,
              needsReview: false,
              decision: 'accepted',
            },
            skills: [],
            experiences: [],
            educations: [],
            certifications: [],
            languages: [],
            projects: [],
            warningsAcknowledged: false,
          },
        },
        reviewRevision: 2,
      },
    });

    const res = await request(app)
      .patch('/api/v1/resumes/00000000-0000-4000-8000-000000000099/review')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ expectedRevision: 1, operations: [{ op: 'acknowledge-warnings' }] });

    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('REVIEW_REVISION_CONFLICT');
    expect(res.body.error.details.currentRevision).toBe(2);
  });

  it('confirm idempotente quando já confirmado com mesma revisão', async () => {
    const { app, fake } = await makeApp();
    fake.db.profile.create({
      data: { id: 'p1', fullName: 'Perfil local', email: 'local@autojob.invalid' },
    });
    fake.db.resumeOriginal.create({
      data: {
        id: '00000000-0000-4000-8000-000000000088',
        profileId: 'p1',
        filePath: 'resumes/original/00000000-0000-4000-8000-000000000088.pdf',
        fileHash: 'h2',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        status: 'confirmed',
        warnings: [],
        error: null,
        parsedData: {
          schemaVersion: '1.0.0',
          parsedResume: {
            schemaVersion: '1.1.0',
            parserVersion: '0.1.0',
            sourceFile: {
              path: 'resumes/original/00000000-0000-4000-8000-000000000088.pdf',
              hash: 'h2',
              mimeType: 'application/pdf',
              sizeBytes: 10,
            },
            parsedAt: '2026-01-01T00:00:00.000Z',
            language: 'pt-BR',
            contact: { links: [], refs: [] },
            skills: [],
            experiences: [],
            educations: [],
            certifications: [],
            languages: [],
            projects: [],
            warnings: [],
            needsReview: false,
            stats: { wordCount: 0, sectionCount: 0 },
          },
          review: {
            profile: {
              fullName: 'Ana',
              email: 'ana@example.com',
              links: [],
              editedByUser: false,
              needsReview: false,
              decision: 'accepted',
            },
            skills: [],
            experiences: [],
            educations: [],
            certifications: [],
            languages: [],
            projects: [],
            warningsAcknowledged: false,
          },
        },
        reviewRevision: 3,
      },
    });

    const res = await request(app)
      .post('/api/v1/resumes/00000000-0000-4000-8000-000000000088/confirm')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ expectedRevision: 3 });

    expect(res.status).toBe(200);
    expect(res.body.data.resume.status).toBe('confirmed');
    expect(res.body.data.reviewRevision).toBe(3);
  });
});
