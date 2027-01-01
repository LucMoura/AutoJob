import { beforeEach, describe, expect, it, vi } from 'vitest';

const { QueueMock } = vi.hoisted(() => ({
  QueueMock: vi.fn(),
}));

vi.mock('bullmq', () => ({
  Queue: QueueMock,
}));

import {
  createDiscoverQueue,
  enqueueDiscoveryOnce,
  scheduleDiscovery,
  DISCOVER_ONCE_JOB_NAME,
  DISCOVER_REPEAT_JOB_NAME,
} from './scheduler.js';
import { DISCOVER_DEFAULT_JOB_OPTIONS, DISCOVER_QUEUE_NAME } from './queues.js';

describe('worker/scheduler (T-0034)', () => {
  beforeEach(() => {
    QueueMock.mockReset();
  });

  it('createDiscoverQueue cria Queue discover com defaultJobOptions', () => {
    const connection = { kind: 'redis-conn' } as any;
    const fakeQueue = { add: vi.fn() };
    QueueMock.mockImplementation(() => fakeQueue);

    const q = createDiscoverQueue(connection);

    expect(q).toBe(fakeQueue);
    expect(QueueMock).toHaveBeenCalledTimes(1);
    expect(QueueMock).toHaveBeenCalledWith(DISCOVER_QUEUE_NAME, {
      connection,
      defaultJobOptions: DISCOVER_DEFAULT_JOB_OPTIONS,
    });
  });

  it('scheduleDiscovery agenda repeatable com jobId determinístico e repeat.every', async () => {
    const add = vi.fn(async () => ({ id: 'job-1' }));
    const queue = { add } as any;

    await scheduleDiscovery(queue, {
      adapterId: 'gupy',
      criteria: { keywords: ['node', 'react'], locations: ['SP'] },
      intervalMs: 30 * 60 * 1000,
    });

    expect(add).toHaveBeenCalledTimes(1);
    const [name, data, opts] = add.mock.calls[0];
    expect(name).toBe(DISCOVER_REPEAT_JOB_NAME);
    expect(data).toEqual({
      adapterId: 'gupy',
      criteria: { keywords: ['node', 'react'], locations: ['SP'] },
      idempotencyKey: 'discover:gupy:repeat',
    });
    expect(opts).toEqual({
      jobId: 'discover:gupy:repeat',
      repeat: { every: 1_800_000 },
    });
  });

  it('scheduleDiscovery é determinístico para o mesmo adapter (mesmo jobId)', async () => {
    const add = vi.fn(async () => ({ id: 'job-1' }));
    const queue = { add } as any;

    await scheduleDiscovery(queue, {
      adapterId: 'gupy',
      criteria: { keywords: ['a'] },
      intervalMs: 1000,
    });
    await scheduleDiscovery(queue, {
      adapterId: 'gupy',
      criteria: { keywords: ['b'] },
      intervalMs: 2000,
    });

    const firstOpts = add.mock.calls[0][2];
    const secondOpts = add.mock.calls[1][2];
    expect(firstOpts.jobId).toBe('discover:gupy:repeat');
    expect(secondOpts.jobId).toBe('discover:gupy:repeat');
    expect(firstOpts.repeat).toEqual({ every: 1000 });
    expect(secondOpts.repeat).toEqual({ every: 2000 });
  });

  it('enqueueDiscoveryOnce enfileira manual com jobId determinístico (sem repeat)', async () => {
    const add = vi.fn(async () => ({ id: 'job-2' }));
    const queue = { add } as any;

    await enqueueDiscoveryOnce(queue, {
      adapterId: 'gupy',
      criteria: { keywords: ['junior'] },
    });

    expect(add).toHaveBeenCalledTimes(1);
    const [name, data, opts] = add.mock.calls[0];
    expect(name).toBe(DISCOVER_ONCE_JOB_NAME);
    expect(data).toEqual({
      adapterId: 'gupy',
      criteria: { keywords: ['junior'] },
      idempotencyKey: 'discover:gupy:once',
    });
    expect(opts).toEqual({ jobId: 'discover:gupy:once' });
    expect(opts.repeat).toBeUndefined();
  });

  it('enqueueDiscoveryOnce aceita slot customizado determinístico', async () => {
    const add = vi.fn(async () => ({ id: 'job-3' }));
    const queue = { add } as any;

    await enqueueDiscoveryOnce(queue, {
      adapterId: 'gupy',
      criteria: { keywords: ['x'] },
      slot: 'manual-2026-03-29',
    });

    expect(add.mock.calls[0][2]).toEqual({ jobId: 'discover:gupy:manual-2026-03-29' });
    expect(add.mock.calls[0][1].idempotencyKey).toBe('discover:gupy:manual-2026-03-29');
  });

  it('valida adapterId e intervalMs', async () => {
    const queue = { add: vi.fn() } as any;
    await expect(
      scheduleDiscovery(queue, {
        adapterId: '  ',
        criteria: { keywords: ['x'] },
        intervalMs: 1000,
      }),
    ).rejects.toThrow(/adapterId/);
    await expect(
      scheduleDiscovery(queue, { adapterId: 'gupy', criteria: { keywords: ['x'] }, intervalMs: 0 }),
    ).rejects.toThrow(/intervalMs/);
    await expect(
      enqueueDiscoveryOnce(queue, { adapterId: '', criteria: { keywords: ['x'] } }),
    ).rejects.toThrow(/adapterId/);
    expect(queue.add).not.toHaveBeenCalled();
  });
});
