import { describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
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
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autojob-api-ac-'));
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

function seedProfileAndResume(fake: any, overrides: Record<string, any> = {}) {
  fake.profiles.push({
    id: 'p1',
    fullName: 'Perfil local',
    email: 'local@autojob.invalid',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    phone: null,
    location: null,
    headline: null,
    summaryText: null,
    links: null,
    authorizationStatus: null,
  });

  const resumeId = overrides.id ?? '00000000-0000-4000-8000-000000000099';
  const base = {
    id: resumeId,
    profileId: 'p1',
    filePath: `resumes/original/${resumeId}.pdf`,
    fileHash: 'h-' + resumeId,
    mimeType: 'application/pdf',
    sizeBytes: 10,
    status: 'parsed',
    warnings: [],
    error: null,
    parserVersion: '0.1.0',
    parsedAt: new Date('2026-01-01T00:00:00.000Z'),
    rawTextPath: `resumes/raw/${resumeId}.txt`,
    reviewRevision: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    parsedData: {
      schemaVersion: '1.0.0',
      parsedResume: {
        schemaVersion: '1.1.0',
        parserVersion: '0.1.0',
        sourceFile: {
          path: `resumes/original/${resumeId}.pdf`,
          hash: 'h-' + resumeId,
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
  };

  fake.resumes.push({ ...base, ...overrides, parsedData: overrides.parsedData ?? base.parsedData });
  return resumeId;
}

function expectErrorEnvelope(res: any, status: number) {
  expect(res.status).toBe(status);
  expect(res.body).toHaveProperty('error');
  expect(res.body.error).toHaveProperty('code');
  expect(res.body.error).toHaveProperty('message');
  expect(typeof res.body.error.requestId).toBe('string');
  expect(res.body.error.requestId.length).toBeGreaterThan(0);
  expect(res.headers['x-request-id']).toBeTruthy();
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.headers['pragma']).toBe('no-cache');
}

describe('AC-01 auth', () => {
  it('sem header => 401 MISSING_TOKEN com envelope e no-store', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/settings');
    expectErrorEnvelope(res, 401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.body.error.details.reason).toBe('MISSING_TOKEN');
  });

  it('?token não autentica (ignorado) => 401 MISSING_TOKEN', async () => {
    const { app } = await makeApp();
    const res = await request(app).get(`/api/v1/settings?token=${TOKEN}`);
    expectErrorEnvelope(res, 401);
    expect(res.body.error.details.reason).toBe('MISSING_TOKEN');
  });

  it('Authorization precede X-Api-Token (Authorization inválido + X-Api-Token válido => 401)', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .get('/api/v1/settings')
      .set('Authorization', 'Bearer wrong-token')
      .set('X-Api-Token', TOKEN);
    expectErrorEnvelope(res, 401);
    expect(res.body.error.details.reason).toBe('INVALID_TOKEN');
  });

  it('Authorization válido tem precedência sobre X-Api-Token inválido => 200', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .get('/api/v1/settings')
      .set('Authorization', `Bearer ${TOKEN}`)
      .set('X-Api-Token', 'wrong-token');
    expect(res.status).toBe(200);
    expect(res.body.data.killSwitch).toBe(false);
  });
});

describe('AC-03/AC-17 health e envelope de erro', () => {
  it('health degradado retorna 503 envelope de sucesso + no-store', async () => {
    const fake = makeDb();
    fake.db.$queryRaw = async () => {
      throw new Error('db down');
    };
    const { app } = await makeApp({ db: fake.db });
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      data: {
        status: 'degraded',
        version: '0.0.0-test',
        db: 'error',
        timestamp: '2026-01-01T00:00:00.000Z',
      },
    });
    expect(res.body.error).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['pragma']).toBe('no-cache');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('health ok retorna 200 envelope de sucesso + no-store', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.db).toBe('ok');
    expect(res.body.data.version).toBe('0.0.0-test');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('erro de validação tem requestId e envelope', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .get('/api/v1/resumes/not-a-uuid')
      .set('Authorization', `Bearer ${TOKEN}`);
    expectErrorEnvelope(res, 400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(res.body.error.details.issues)).toBe(true);
  });
});

describe('AC-04/05 settings', () => {
  it('GET /settings retorna defaults quando vazio', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/settings').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.data.killSwitch).toBe(false);
    expect(res.body.data.discovery).toEqual({ enabled: true, intervalMinutes: 60 });
    expect(res.body.data.matching.eligibleThreshold).toBe(70);
    expect(res.body.data.matching.reviewThreshold).toBe(50);
    expect(res.body.data.apply).toEqual({ mode: 'approved', dailyLimit: 10, pausedQueues: [] });
    expect(res.body.data.tailoring.maxExperiences).toBe(4);
    expect(res.body.data.updatedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('PUT /settings com campo ausente => 400 VALIDATION_ERROR', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .put('/api/v1/settings')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ killSwitch: true, discovery: { enabled: true, intervalMinutes: 60 } }); // missing matching/apply/tailoring
    expectErrorEnvelope(res, 400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.issues.length).toBeGreaterThan(0);
  });
});

describe('AC-06/07 upload validações', () => {
  it('sem multipart (content-type json) => 400 INVALID_CONTENT_TYPE', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ nope: true });
    expectErrorEnvelope(res, 400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.reason).toBe('INVALID_CONTENT_TYPE');
  });

  it('multipart com campo errado => 400 UNEXPECTED_FIELD', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('resume', Buffer.from('%PDF-1.4 fake'), {
        filename: 'cv.pdf',
        contentType: 'application/pdf',
      });
    expectErrorEnvelope(res, 400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.reason).toBe('UNEXPECTED_FIELD');
  });

  it('multipart sem arquivo => 400 FILE_REQUIRED', async () => {
    const { app } = await makeApp();
    // send multipart boundary with no file parts (supertest .field creates text part but multer is configured fields:0;
    // easier to use a raw multipart body)
    const body = `------TestBoundary7MA4YWxkTrZu0gW--\r\n`;
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .set('Content-Type', `multipart/form-data; boundary=----TestBoundary7MA4YWxkTrZu0gW`)
      .send(body);
    // no file field present => FILE_REQUIRED
    expectErrorEnvelope(res, 400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.reason).toBe('FILE_REQUIRED');
  });

  it('extensão errada => 415 RESUME_UNSUPPORTED_FORMAT', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', Buffer.from('hello'), { filename: 'cv.txt', contentType: 'text/plain' });
    expectErrorEnvelope(res, 415);
    expect(res.body.error.code).toBe('RESUME_UNSUPPORTED_FORMAT');
  });

  it('MIME ruim para extensão pdf => 415', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', Buffer.from('%PDF-1.4 fake'), {
        filename: 'cv.pdf',
        contentType: 'application/octet-stream',
      });
    expectErrorEnvelope(res, 415);
    expect(res.body.error.code).toBe('RESUME_UNSUPPORTED_FORMAT');
    expect(res.body.error.details.reason).toBe('MIME');
  });

  it('PDF magic inválido => 415', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', Buffer.from('NOTPDF garbage bytes'), {
        filename: 'cv.pdf',
        contentType: 'application/pdf',
      });
    expectErrorEnvelope(res, 415);
    expect(res.body.error.code).toBe('RESUME_UNSUPPORTED_FORMAT');
    expect(res.body.error.details.reason).toBe('MAGIC_BYTES');
  });

  it('arquivo maior que 5MiB => 413', async () => {
    const { app } = await makeApp();
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41);
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', big, { filename: 'cv.pdf', contentType: 'application/pdf' });
    expectErrorEnvelope(res, 413);
    expect(res.body.error.code).toBe('RESUME_FILE_TOO_LARGE');
  });

  it('PDF com magic válido mas conteúdo inválido => 422 RESUME_PARSE_FAILED', async () => {
    const { app } = await makeApp();
    // Starts with %PDF- so magic passes, but content is not a valid parseable PDF.
    const fakePdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.from('this is not a real pdf body'),
    ]);
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', fakePdf, { filename: 'cv.pdf', contentType: 'application/pdf' });
    // Should be 422 parse failure (extraction fails on malformed PDF)
    expect(res.status).toBe(422);
    expect(['RESUME_PARSE_FAILED', 'RESUME_EMPTY']).toContain(res.body.error.code);
    expect(res.body.error.requestId).toBeTruthy();
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('AC-09/10 PATCH review', () => {
  it('REVIEW_REVISION_CONFLICT quando expectedRevision diverge', async () => {
    const { app, fake } = await makeApp();
    const resumeId = seedProfileAndResume(fake, { reviewRevision: 2, status: 'parsed' });

    const res = await request(app)
      .patch(`/api/v1/resumes/${resumeId}/review`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ expectedRevision: 1, operations: [{ op: 'acknowledge-warnings' }] });

    expectErrorEnvelope(res, 409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.details.reason).toBe('REVIEW_REVISION_CONFLICT');
    expect(res.body.error.details.currentRevision).toBe(2);
  });

  it('RESUME_ALREADY_CONFIRMED quando status confirmed', async () => {
    const { app, fake } = await makeApp();
    const resumeId = seedProfileAndResume(fake, { reviewRevision: 1, status: 'confirmed' });

    const res = await request(app)
      .patch(`/api/v1/resumes/${resumeId}/review`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ expectedRevision: 1, operations: [{ op: 'acknowledge-warnings' }] });

    expectErrorEnvelope(res, 409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.details.reason).toBe('RESUME_ALREADY_CONFIRMED');
  });

  it('RESUME_STATE_INVALID quando status não revisável (failed)', async () => {
    const { app, fake } = await makeApp();
    const resumeId = seedProfileAndResume(fake, { reviewRevision: 0, status: 'failed' });

    const res = await request(app)
      .patch(`/api/v1/resumes/${resumeId}/review`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ expectedRevision: 0, operations: [{ op: 'acknowledge-warnings' }] });

    expectErrorEnvelope(res, 409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.details.reason).toBe('RESUME_STATE_INVALID');
    expect(res.body.error.details.status).toBe('failed');
  });
});

describe('AC-14/15 confirm', () => {
  it('REVIEW_INCOMPLETE quando há item needsReview pendente', async () => {
    const { app, fake } = await makeApp();
    const resumeId = seedProfileAndResume(fake, {
      reviewRevision: 0,
      status: 'needs_review',
      parsedData: {
        schemaVersion: '1.0.0',
        parsedResume: {
          schemaVersion: '1.1.0',
          parserVersion: '0.1.0',
          sourceFile: {
            path: 'resumes/original/x.pdf',
            hash: 'h',
            mimeType: 'application/pdf',
            sizeBytes: 10,
          },
          parsedAt: '2026-01-01T00:00:00.000Z',
          language: 'pt-BR',
          contact: { links: [], refs: [] },
          skills: [
            {
              name: 'TypeScript',
              nameNormalized: 'typescript',
              needsReview: true,
              refs: [
                {
                  resumeOriginalId: '00000000-0000-4000-8000-000000000099',
                  section: 'skills',
                  rawExcerpt: 'TypeScript',
                  confidence: 'high',
                },
              ],
            },
          ],
          experiences: [],
          educations: [],
          certifications: [],
          languages: [],
          projects: [],
          warnings: [],
          needsReview: true,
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
          summary: undefined,
          skills: [
            {
              id: '00000000-0000-4000-8000-0000000000a1',
              data: { name: 'TypeScript', nameNormalized: 'typescript' },
              sourceRefs: [],
              origin: 'parsed',
              editedByUser: false,
              needsReview: true,
              decision: 'pending',
            },
          ],
          experiences: [],
          educations: [],
          certifications: [],
          languages: [],
          projects: [],
          warningsAcknowledged: true,
        },
      },
    });

    const res = await request(app)
      .post(`/api/v1/resumes/${resumeId}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ expectedRevision: 0 });

    expectErrorEnvelope(res, 409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.details.reason).toBe('REVIEW_INCOMPLETE');
    expect(Array.isArray(res.body.error.details.pendingItems)).toBe(true);
    expect(res.body.error.details.pendingItems[0]).toMatchObject({
      section: 'skills',
      itemId: '00000000-0000-4000-8000-0000000000a1',
    });
  });

  it('idempotente quando já confirmado com mesma revisão', async () => {
    const { app, fake } = await makeApp();
    const resumeId = seedProfileAndResume(fake, { reviewRevision: 3, status: 'confirmed' });

    const res = await request(app)
      .post(`/api/v1/resumes/${resumeId}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ expectedRevision: 3 });

    expect(res.status).toBe(200);
    expect(res.body.data.resume.status).toBe('confirmed');
    expect(res.body.data.reviewRevision).toBe(3);
  });

  it('REVIEW_REVISION_CONFLICT quando confirmado mas revisão antiga', async () => {
    const { app, fake } = await makeApp();
    const resumeId = seedProfileAndResume(fake, { reviewRevision: 3, status: 'confirmed' });

    const res = await request(app)
      .post(`/api/v1/resumes/${resumeId}/confirm`)
      .set('Authorization', `Bearer ${TOKEN}`)
      .send({ expectedRevision: 2 });

    expectErrorEnvelope(res, 409);
    expect(res.body.error.details.reason).toBe('REVIEW_REVISION_CONFLICT');
    expect(res.body.error.details.currentRevision).toBe(3);
  });
});

describe('AC-16 SSE', () => {
  it('sem header => 401', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/events');
    expectErrorEnvelope(res, 401);
    expect(res.body.error.details.reason).toBe('MISSING_TOKEN');
  });

  it('autenticado retorna 200 com content-type text/event-stream', async () => {
    const { app } = await makeApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = http.get(
          {
            hostname: '127.0.0.1',
            port,
            path: '/api/v1/events',
            headers: { Authorization: `Bearer ${TOKEN}` },
          },
          (response) => resolve(response),
        );
        req.on('error', reject);
      });
      expect(res.statusCode).toBe(200);
      expect(String(res.headers['content-type'])).toContain('text/event-stream');
      expect(res.headers['cache-control']).toBe('no-cache, no-transform');
      expect(res.headers['x-request-id']).toBeTruthy();
      res.destroy();
    } finally {
      (app.locals as any).eventsHub?.closeAll?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('AC-19 no-store em erros', () => {
  it('404 retorna no-store', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .get('/api/v1/nao-existe')
      .set('Authorization', `Bearer ${TOKEN}`);
    expectErrorEnvelope(res, 404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('401 retorna no-store', async () => {
    const { app } = await makeApp();
    const res = await request(app).get('/api/v1/settings');
    expectErrorEnvelope(res, 401);
  });

  it('413 retorna no-store', async () => {
    const { app } = await makeApp();
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41);
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', big, { filename: 'cv.pdf', contentType: 'application/pdf' });
    expectErrorEnvelope(res, 413);
  });

  it('415 retorna no-store', async () => {
    const { app } = await makeApp();
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', Buffer.from('hello'), { filename: 'cv.txt', contentType: 'text/plain' });
    expectErrorEnvelope(res, 415);
  });

  it('422 retorna no-store', async () => {
    const { app } = await makeApp();
    const fakePdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('not a real pdf body')]);
    const res = await request(app)
      .post('/api/v1/resumes')
      .set('Authorization', `Bearer ${TOKEN}`)
      .attach('file', fakePdf, { filename: 'cv.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(422);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['pragma']).toBe('no-cache');
    expect(res.body.error.requestId).toBeTruthy();
  });
});
