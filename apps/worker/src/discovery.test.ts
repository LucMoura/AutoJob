import { describe, expect, it, vi } from 'vitest';
import type { JobSourceAdapter, NormalizedJob, RawJob } from '@autojob/automation';
import { createDiscoveryHandler, DiscoveryError } from './discovery.js';

function makeFakeDb() {
  const jobSources: any[] = [];
  const jobs: any[] = [];
  let idSeq = 0;
  const nextId = (p: string) => `${p}-${++idSeq}`;

  const db: any = {
    jobSource: {
      findUnique: async ({ where }: any) => {
        if (where.adapterId) return jobSources.find((s) => s.adapterId === where.adapterId) ?? null;
        if (where.id) return jobSources.find((s) => s.id === where.id) ?? null;
        return null;
      },
      create: async ({ data }: any) => {
        const row = {
          id: nextId('src'),
          createdAt: new Date(),
          updatedAt: new Date(),
          lastDiscoveryAt: null,
          config: {},
          enabled: true,
          ...data,
        };
        jobSources.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = jobSources.findIndex((s) => s.id === where.id);
        if (idx < 0) throw new Error('not found');
        jobSources[idx] = { ...jobSources[idx], ...data };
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
      create: async ({ data }: any) => {
        if (
          jobs.some((j) => j.jobSourceId === data.jobSourceId && j.externalId === data.externalId)
        ) {
          const err: any = new Error('P2002');
          err.code = 'P2002';
          err.meta = { target: ['job_source_id', 'external_id'] };
          throw err;
        }
        if (jobs.some((j) => j.fingerprint === data.fingerprint)) {
          const err: any = new Error('P2002');
          err.code = 'P2002';
          err.meta = { target: ['fingerprint'] };
          throw err;
        }
        const row = { id: nextId('job'), createdAt: new Date(), updatedAt: new Date(), ...data };
        jobs.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = jobs.findIndex((j) => j.id === where.id);
        if (idx < 0) throw new Error('not found');
        jobs[idx] = { ...jobs[idx], ...data, updatedAt: new Date() };
        return jobs[idx];
      },
    },
    $transaction: async (fn: any) => fn(db),
  };

  return { db, jobSources, jobs };
}

function makeAdapter(rawJobs: RawJob[]): JobSourceAdapter {
  return {
    id: 'gupy',
    name: 'Gupy',
    kind: 'platform',
    supportsDiscovery: true,
    supportsApply: false,
    rateLimit: { maxRequestsPerMinute: 60, minDelayMs: 0 },
    discover: vi.fn(async () => rawJobs),
    normalize: (raw: RawJob): NormalizedJob => ({
      externalId: raw.externalId,
      title: raw.title,
      company: raw.company,
      urlRaw: raw.url,
      urlCanonical: raw.url.split('?')[0] ?? raw.url,
      fingerprint: `fp-${raw.externalId}`,
      contentFingerprint: `cfp-${raw.externalId}`,
      workMode: 'unknown',
      descriptionText: raw.descriptionRaw ?? '',
    }),
  } as any;
}

describe('worker/discovery handler (T-0033)', () => {
  it('descobre, normaliza e persiste jobs (idempotente no segundo run)', async () => {
    const { db, jobs, jobSources } = makeFakeDb();
    const adapter = makeAdapter([
      {
        externalId: '1',
        url: 'https://gupy.io/jobs/1?x=1',
        title: 'Dev',
        company: 'Acme',
        fetchedAt: '2026-01-01T00:00:00Z',
        payload: { a: 1 },
      },
      {
        externalId: '2',
        url: 'https://gupy.io/jobs/2',
        title: 'QA',
        company: 'Acme',
        fetchedAt: '2026-01-01T00:00:00Z',
        payload: { a: 2 },
      },
    ]);
    const handler = createDiscoveryHandler({
      db,
      adapters: { gupy: () => adapter },
      clock: () => new Date('2026-01-01T00:00:00.000Z'),
    });

    const r1 = await handler({ adapterId: 'gupy', criteria: { keywords: ['node'] } });
    expect(r1).toMatchObject({
      adapterId: 'gupy',
      discovered: 2,
      created: 2,
      updated: 0,
      skipped: 0,
      failed: 0,
    });
    expect(jobs).toHaveLength(2);
    expect(jobSources).toHaveLength(1);
    expect(jobSources[0].lastDiscoveryAt).toBeInstanceOf(Date);

    // second run: same externalIds => update
    const r2 = await handler({ adapterId: 'gupy', criteria: { keywords: ['node'] } });
    expect(r2).toMatchObject({ discovered: 2, created: 0, updated: 2, skipped: 0, failed: 0 });
    expect(jobs).toHaveLength(2);
  });

  it('falha com adapter desconhecido', async () => {
    const { db } = makeFakeDb();
    const handler = createDiscoveryHandler({ db, adapters: {} });
    await expect(
      handler({ adapterId: 'nope', criteria: { keywords: ['x'] } }),
    ).rejects.toMatchObject({
      name: 'DiscoveryError',
      code: 'ADAPTER_NOT_FOUND',
    });
  });

  it('valida criteria', async () => {
    const { db } = makeFakeDb();
    const handler = createDiscoveryHandler({ db, adapters: { gupy: () => makeAdapter([]) } });
    await expect(
      handler({ adapterId: 'gupy', criteria: { keywords: [] } as any }),
    ).rejects.toBeInstanceOf(DiscoveryError);
  });
});
