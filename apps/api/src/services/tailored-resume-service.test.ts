import { describe, expect, it, vi, beforeEach } from 'vitest';

const RESUME_ID = '11111111-1111-4111-8111-111111111111';
const JOB_ID = '22222222-2222-4222-8222-222222222222';
const PROFILE_ID = '33333333-3333-4333-8333-333333333333';

function makeLogger() {
  const logger: any = {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
    child: () => logger,
  };
  return logger;
}

function makeDraft() {
  const contactRef = {
    resumeOriginalId: RESUME_ID,
    section: 'contact' as const,
    rawExcerpt: 'Ana',
    confidence: 'high' as const,
  };
  const ref = {
    resumeOriginalId: RESUME_ID,
    section: 'skills' as const,
    rawExcerpt: 'Node.js',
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
      parsedAt: '2026-01-01T00:00:00.000Z',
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

function makeDb() {
  const profiles: any[] = [
    {
      id: PROFILE_ID,
      fullName: 'Ana',
      email: 'ana@example.com',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const resumes: any[] = [
    {
      id: RESUME_ID,
      profileId: PROFILE_ID,
      status: 'confirmed',
      filePath: 'resumes/original/x.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      parsedData: makeDraft(),
      parserVersion: '1.0.0',
      parsedAt: new Date(),
      reviewRevision: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const jobs: any[] = [{ id: JOB_ID }];
  const analyses: any[] = [];
  const tailored: any[] = [];
  return {
    $queryRaw: async () => 1,
    profile: { findFirst: async () => profiles[0] ?? null },
    resumeOriginal: {
      findFirst: async ({ where }: any) =>
        resumes.find((r) => r.id === where.id && r.profileId === where.profileId) ?? null,
    },
    job: { findUnique: async ({ where }: any) => jobs.find((j) => j.id === where.id) ?? null },
    jobAnalysis: {
      findFirst: async () => null,
      findUnique: async () => null,
      create: async ({ data }: any) => {
        const row = { id: '44444444-4444-4444-8444-444444444444', createdAt: new Date(), ...data };
        analyses.push(row);
        return row;
      },
    },
    tailoredResume: {
      findFirst: async () => null,
      create: async ({ data }: any) => {
        const row = { createdAt: new Date(), updatedAt: new Date(), ...data };
        tailored.push(row);
        return row;
      },
      count: async () => tailored.length,
      findMany: async () => tailored,
    },
    _stores: { tailored, analyses },
  } as any;
}

describe('createTailoredResumeService (integrity fail)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('persists failed when integrity.ok is false', async () => {
    vi.doMock('@autojob/core', async () => {
      const actual = await vi.importActual<any>('@autojob/core');
      return {
        ...actual,
        checkIntegrity: () => ({
          ok: false,
          tailoredResumeId: 'x',
          planHash: 'h',
          templateId: 'classic',
          templateVersion: '1.0.0',
          checkedAt: '2026-01-01T00:00:00.000Z',
          checkerVersion: 'integrity@1.0.0',
          violations: [{ code: 'TEXT_ALTERED', message: 'fail' }],
        }),
      };
    });

    const { createTailoredResumeService } = await import('./tailored-resume-service.js');
    const db = makeDb();
    const events = { publish: vi.fn() };
    let seq = 0;
    const ids = [
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    ];
    const svc = createTailoredResumeService({
      db,
      storageRoot: '/tmp/aj-test-storage',
      logger: makeLogger(),
      clock: () => new Date('2026-01-01T00:00:00.000Z'),
      idFactory: () => ids[seq++]!,
      events: events as any,
      pdfRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
    });

    const res = await svc.create({
      resumeOriginalId: RESUME_ID,
      jobId: JOB_ID,
      match: {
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
      },
      format: 'both',
    } as any);

    expect(res.created).toBe(true);
    expect(res.dto.status).toBe('failed');
    expect(res.dto.integrityOk).toBe(false);
    expect(res.dto.plan).toBeTruthy();
    expect(res.dto.integrityCheck).toBeTruthy();
    expect(db._stores.tailored[0].filePath).toBeNull();
    expect(events.publish).toHaveBeenCalled();
  });
});
