import { describe, expect, it } from 'vitest';
import {
  STALE_TASK_RUN_MS,
  buildWorkerRestartError,
  finishDiscoverTaskRun,
  heartbeatDiscoverTaskRun,
  recoverStuckTaskRuns,
  startDiscoverTaskRun,
  toTaskRunError,
  type TaskRunDb,
  type TaskRunRow,
} from './task-runs.js';

function makeFakeTaskRunDb(initial: TaskRunRow[] = []) {
  const rows: TaskRunRow[] = [...initial];
  let seq = 0;
  const nextId = () => `tr-${++seq}`;

  const db: TaskRunDb = {
    taskRun: {
      findMany: async ({ where }: any) => {
        let out = [...rows];
        if (where?.status) out = out.filter((r) => r.status === where.status);
        if (Array.isArray(where?.OR)) {
          // Suporta apenas o shape usado pelo recovery.
          const cutoffHb = where.OR.find((c: any) => c.lastHeartbeatAt?.lt)?.lastHeartbeatAt?.lt as
            Date | undefined;
          const cutoffUpd = where.OR.find((c: any) => c.lastHeartbeatAt === null && c.updatedAt?.lt)
            ?.updatedAt?.lt as Date | undefined;
          out = out.filter((r) => {
            const hb = r.lastHeartbeatAt ? new Date(r.lastHeartbeatAt) : null;
            const upd = r.updatedAt ? new Date(r.updatedAt) : null;
            const byHb = !!(hb && cutoffHb && hb < cutoffHb);
            const byUpd = !hb && !!(upd && cutoffUpd && upd < cutoffUpd);
            return byHb || byUpd;
          });
        }
        return out.map((r) => ({ ...r }));
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < rows.length; i += 1) {
          const r = rows[i]!;
          if (where?.id?.in && !where.id.in.includes(r.id)) continue;
          if (where?.status && r.status !== where.status) continue;
          rows[i] = { ...r, ...(data as any) };
          count += 1;
        }
        return { count };
      },
      findUnique: async ({ where }: any) => {
        if (where?.id) return rows.find((r) => r.id === where.id) ?? null;
        const k = where?.queue_idempotencyKey_attemptSeq;
        if (k) {
          return (
            rows.find(
              (r) =>
                r.queue === k.queue &&
                r.idempotencyKey === k.idempotencyKey &&
                r.attemptSeq === k.attemptSeq,
            ) ?? null
          );
        }
        return null;
      },
      create: async ({ data }: any) => {
        const row: TaskRunRow = {
          id: nextId(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        rows.push(row);
        return { ...row };
      },
      update: async ({ where, data }: any) => {
        const idx = rows.findIndex((r) => r.id === where.id);
        if (idx < 0) throw new Error('not found');
        rows[idx] = {
          ...rows[idx]!,
          ...(data as any),
          updatedAt: (data as any).updatedAt ?? new Date(),
        };
        return { ...rows[idx]! };
      },
    },
  };

  return { db, rows };
}

describe('worker/task-runs (T-0061 slice 2)', () => {
  it('recoverStuckTaskRuns marca running vencido como failed com WORKER_RESTART', async () => {
    const now = new Date('2026-01-01T00:10:00.000Z');
    const stale = new Date(now.getTime() - STALE_TASK_RUN_MS - 1_000);
    const fresh = new Date(now.getTime() - 30_000);

    const { db, rows } = makeFakeTaskRunDb([
      {
        id: 'tr-stale-hb',
        queue: 'discover',
        idempotencyKey: 'discover:gupy:repeat',
        attemptSeq: 1,
        status: 'running',
        lastHeartbeatAt: stale,
        updatedAt: stale,
        startedAt: stale,
      },
      {
        id: 'tr-stale-no-hb',
        queue: 'discover',
        idempotencyKey: 'discover:gupy:once',
        attemptSeq: 1,
        status: 'running',
        lastHeartbeatAt: null,
        updatedAt: stale,
        startedAt: stale,
      },
      {
        id: 'tr-fresh',
        queue: 'discover',
        idempotencyKey: 'discover:iel-df:repeat',
        attemptSeq: 1,
        status: 'running',
        lastHeartbeatAt: fresh,
        updatedAt: fresh,
        startedAt: fresh,
      },
      {
        id: 'tr-succeeded',
        queue: 'discover',
        idempotencyKey: 'discover:old:repeat',
        attemptSeq: 1,
        status: 'succeeded',
        lastHeartbeatAt: stale,
        updatedAt: stale,
      },
    ]);

    const result = await recoverStuckTaskRuns(db, { now });

    expect(result.recovered).toBe(2);
    expect(result.cutoff).toBe(new Date(now.getTime() - STALE_TASK_RUN_MS).toISOString());

    const staleHb = rows.find((r) => r.id === 'tr-stale-hb')!;
    expect(staleHb.status).toBe('failed');
    expect(staleHb.error).toEqual(buildWorkerRestartError());
    expect(staleHb.finishedAt?.toISOString()).toBe(now.toISOString());

    const staleNoHb = rows.find((r) => r.id === 'tr-stale-no-hb')!;
    expect(staleNoHb.status).toBe('failed');
    expect(staleNoHb.error).toEqual({
      code: 'WORKER_RESTART',
      message: 'Worker restarted',
      retryable: true,
    });

    // não mexe em fresh/succeeded
    expect(rows.find((r) => r.id === 'tr-fresh')!.status).toBe('running');
    expect(rows.find((r) => r.id === 'tr-succeeded')!.status).toBe('succeeded');
  });

  it('recoverStuckTaskRuns é no-op quando não há stuck', async () => {
    const now = new Date('2026-01-01T00:10:00.000Z');
    const { db } = makeFakeTaskRunDb([
      {
        id: 'tr-fresh',
        queue: 'discover',
        idempotencyKey: 'discover:gupy:repeat',
        attemptSeq: 1,
        status: 'running',
        lastHeartbeatAt: new Date('2026-01-01T00:09:30.000Z'),
        updatedAt: new Date('2026-01-01T00:09:30.000Z'),
      },
    ]);

    const result = await recoverStuckTaskRuns(db, { now, staleMs: 60_000 });
    expect(result).toEqual({ recovered: 0, cutoff: '2026-01-01T00:09:00.000Z' });
  });

  it('startDiscoverTaskRun cria task_run running (idempotencyKey=jobId)', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const { db, rows } = makeFakeTaskRunDb();

    const row = await startDiscoverTaskRun(db, {
      jobId: 'discover:gupy:repeat',
      attemptSeq: 1,
      jobSourceId: 'src-1',
      now,
    });

    expect(row.queue).toBe('discover');
    expect(row.status).toBe('running');
    expect(row.idempotencyKey).toBe('discover:gupy:repeat');
    expect(row.attemptSeq).toBe(1);
    expect(row.attempts).toBe(1);
    expect(row.progress).toBe(0);
    expect(row.bullmqJobId).toBe('discover:gupy:repeat');
    expect(row.jobSourceId).toBe('src-1');
    expect(row.startedAt?.toISOString()).toBe(now.toISOString());
    expect(row.lastHeartbeatAt?.toISOString()).toBe(now.toISOString());
    expect(rows).toHaveLength(1);
  });

  it('startDiscoverTaskRun atualiza registro existente (idempotente)', async () => {
    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const t1 = new Date('2026-01-01T00:05:00.000Z');
    const { db, rows } = makeFakeTaskRunDb([
      {
        id: 'tr-existing',
        queue: 'discover',
        idempotencyKey: 'discover:gupy:repeat',
        attemptSeq: 1,
        status: 'queued',
        attempts: 0,
        startedAt: null,
        lastHeartbeatAt: null,
        queuedAt: t0,
      },
    ]);

    const row = await startDiscoverTaskRun(db, {
      jobId: 'discover:gupy:repeat',
      attemptSeq: 1,
      now: t1,
    });

    expect(row.id).toBe('tr-existing');
    expect(row.status).toBe('running');
    expect(row.attempts).toBe(1);
    expect(row.startedAt?.toISOString()).toBe(t1.toISOString());
    expect(row.lastHeartbeatAt?.toISOString()).toBe(t1.toISOString());
    expect(row.error).toBeNull();
    expect(rows).toHaveLength(1);
  });

  it('heartbeatDiscoverTaskRun atualiza lastHeartbeatAt e progress', async () => {
    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const t1 = new Date('2026-01-01T00:01:00.000Z');
    const { db, rows } = makeFakeTaskRunDb([
      {
        id: 'tr-1',
        queue: 'discover',
        idempotencyKey: 'k1',
        attemptSeq: 1,
        status: 'running',
        lastHeartbeatAt: t0,
        progress: 0,
      },
    ]);

    await heartbeatDiscoverTaskRun(db, { taskRunId: 'tr-1', now: t1, progress: 50 });

    expect(rows[0]!.lastHeartbeatAt?.toISOString()).toBe(t1.toISOString());
    expect(rows[0]!.progress).toBe(50);
  });

  it('finishDiscoverTaskRun marca succeeded', async () => {
    const now = new Date('2026-01-01T00:02:00.000Z');
    const { db, rows } = makeFakeTaskRunDb([
      {
        id: 'tr-1',
        queue: 'discover',
        idempotencyKey: 'k1',
        attemptSeq: 1,
        status: 'running',
      },
    ]);

    await finishDiscoverTaskRun(db, { taskRunId: 'tr-1', status: 'succeeded', progress: 100, now });

    expect(rows[0]!.status).toBe('succeeded');
    expect(rows[0]!.finishedAt?.toISOString()).toBe(now.toISOString());
    expect(rows[0]!.lastHeartbeatAt?.toISOString()).toBe(now.toISOString());
    expect(rows[0]!.progress).toBe(100);
    expect(rows[0]!.error).toBeNull();
  });

  it('finishDiscoverTaskRun marca failed com erro normalizado', async () => {
    const now = new Date('2026-01-01T00:02:00.000Z');
    const { db, rows } = makeFakeTaskRunDb([
      {
        id: 'tr-1',
        queue: 'discover',
        idempotencyKey: 'k1',
        attemptSeq: 1,
        status: 'running',
      },
    ]);

    await finishDiscoverTaskRun(db, {
      taskRunId: 'tr-1',
      status: 'failed',
      error: toTaskRunError(new Error('boom')),
      now,
    });

    expect(rows[0]!.status).toBe('failed');
    expect(rows[0]!.error).toMatchObject({ code: 'Error', message: 'boom', retryable: true });
    expect(rows[0]!.finishedAt?.toISOString()).toBe(now.toISOString());
  });

  it('toTaskRunError preserva code/retryable quando presentes', () => {
    expect(toTaskRunError({ code: 'X', message: 'm', retryable: false })).toEqual({
      code: 'X',
      message: 'm',
      retryable: false,
    });
    expect(toTaskRunError('oops')).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Unexpected error',
      retryable: true,
    });
  });
});
