import { describe, expect, it, vi } from 'vitest';
import { createApplyHandler } from './apply.js';

function makeDb(overrides: any = {}) {
  const app: any = {
    id: 'app-1',
    profileId: 'p1',
    status: 'approved',
    job: {
      id: 'job-1',
      platform: 'test-local',
      urlCanonical: 'file:///tmp/form.html',
      title: 'Dev',
      company: 'ACME',
      externalId: 'ext-1',
    },
    tailoredResume: { docxPath: 'resumes/tailored/r1.docx', planHash: 'h1', format: 'docx' },
  };
  const events: any[] = [];
  const updates: any[] = [];
  const db: any = {
    application: {
      findUnique: vi.fn(async () =>
        overrides.application === undefined ? app : overrides.application,
      ),
      update: vi.fn(async ({ where, data }: any) => {
        updates.push({ where, data });
        return { ...app, ...data };
      }),
    },
    applicationEvent: {
      create: vi.fn(async ({ data }: any) => {
        events.push(data);
        return { id: events.length, ...data };
      }),
    },
    profile: {
      findUnique: vi.fn(async () => ({ id: 'p1', fullName: 'Ana', email: 'ana@example.com' })),
    },
    settings: { findMany: vi.fn(async () => overrides.settingsRows ?? []) },
    _events: events,
    _updates: updates,
  };
  return db;
}

function logger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function baseAdapter(overrides: any = {}) {
  return {
    id: 'test-local',
    name: 'Test Local',
    canHandle: () => true,
    start: vi.fn(async () => {}),
    detectState: vi.fn(async () => 'form'),
    fill: vi.fn(async () => {}),
    attachResume: vi.fn(async () => {}),
    validate: vi.fn(async () => ({ ok: true, issues: [] })),
    submit: vi.fn(async () => {}),
    confirm: vi.fn(async () => ({
      confirmed: true,
      method: 'success_marker',
      evidence: [],
      confirmedAt: new Date().toISOString(),
      marker: 'ok',
    })),
    captureEvidence: vi.fn(async () => []),
    stop: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('createApplyHandler', () => {
  it('skips when kill switch is enabled', async () => {
    const db = makeDb({ settingsRows: [{ key: 'kill_switch', value: true }] });
    const adapter = baseAdapter();
    const handler = createApplyHandler({
      db,
      logger: logger(),
      resolveAdapter: () => adapter as any,
      storageDir: '/tmp/opencode/storage',
    });
    const res = await handler({ applicationId: 'app-1' });
    expect(res.status).toBe('skipped');
    expect(adapter.start).not.toHaveBeenCalled();
    // approved -> paused não é transição válida; handler apenas não inicia
    expect(db.application.update).not.toHaveBeenCalled();
  });

  it('submits when adapter confirms', async () => {
    const db = makeDb();
    const adapter = baseAdapter();
    const handler = createApplyHandler({
      db,
      logger: logger(),
      resolveAdapter: () => adapter as any,
      storageDir: '/tmp/opencode/storage',
      now: () => new Date('2026-01-01T00:00:00Z'),
    });
    const res = await handler({ applicationId: 'app-1' }, { taskRunId: 'tr-1' });
    expect(res.status).toBe('submitted');
    expect(adapter.start).toHaveBeenCalled();
    expect(adapter.submit).toHaveBeenCalled();
    expect(adapter.stop).toHaveBeenCalled();
    const statuses = db._updates.map((u: any) => u.data.status);
    expect(statuses).toContain('in_progress');
    expect(statuses).toContain('submitted');
  });

  it('pauses when login is required', async () => {
    const db = makeDb();
    const adapter = baseAdapter({ detectState: vi.fn(async () => 'login') });
    const handler = createApplyHandler({
      db,
      logger: logger(),
      resolveAdapter: () => adapter as any,
      storageDir: '/tmp/opencode/storage',
    });
    const res = await handler({ applicationId: 'app-1' });
    expect(res.status).toBe('paused');
    expect(adapter.fill).not.toHaveBeenCalled();
    expect(adapter.stop).toHaveBeenCalled();
  });

  it('pauses on assisted manual block', async () => {
    const db = makeDb();
    const err: any = new Error('ASSISTED_MANUAL_REQUIRED: ação manual');
    err.code = 'ASSISTED_MANUAL_REQUIRED';
    const adapter = baseAdapter({
      fill: vi.fn(async () => {
        throw err;
      }),
    });
    const handler = createApplyHandler({
      db,
      logger: logger(),
      resolveAdapter: () => adapter as any,
      storageDir: '/tmp/opencode/storage',
    });
    const res = await handler({ applicationId: 'app-1' });
    expect(res.status).toBe('paused');
    expect(adapter.stop).toHaveBeenCalled();
  });

  it('skips without starting adapter when transition to in_progress is invalid', async () => {
    const db = makeDb();
    db.application.findUnique = vi.fn(async () => ({
      id: 'app-1',
      profileId: 'p1',
      status: 'draft', // draft -> in_progress inválido
      job: {
        id: 'job-1',
        platform: 'test-local',
        urlCanonical: 'file:///tmp/form.html',
        title: 'Dev',
        company: 'ACME',
        externalId: 'ext-1',
      },
      tailoredResume: { docxPath: 'resumes/tailored/r1.docx', planHash: 'h1', format: 'docx' },
    }));
    const adapter = baseAdapter();
    const handler = createApplyHandler({
      db,
      logger: logger(),
      resolveAdapter: () => adapter as any,
      storageDir: '/tmp/opencode/storage',
    });
    const res = await handler({ applicationId: 'app-1' });
    expect(res.status).toBe('skipped');
    expect(res.reason).toContain('Transição inválida');
    expect(adapter.start).not.toHaveBeenCalled();
  });

  it('skips terminal applications', async () => {
    const db = makeDb();
    db.application.findUnique = vi.fn(async () => ({
      id: 'app-1',
      profileId: 'p1',
      status: 'submitted',
      job: {
        id: 'job-1',
        platform: 'test-local',
        urlCanonical: 'file:///tmp/form.html',
        title: 'Dev',
        company: 'ACME',
        externalId: 'ext-1',
      },
      tailoredResume: { docxPath: 'resumes/tailored/r1.docx', planHash: 'h1', format: 'docx' },
    }));
    const adapter = baseAdapter();
    const handler = createApplyHandler({
      db,
      logger: logger(),
      resolveAdapter: () => adapter as any,
      storageDir: '/tmp/opencode/storage',
    });
    const res = await handler({ applicationId: 'app-1' });
    expect(res.status).toBe('skipped');
    expect(adapter.start).not.toHaveBeenCalled();
  });
});
