/**
 * Helpers de TaskRun para o worker (T-0061 slice 2).
 * - Recuperação de runs "stuck" no boot (WORKER_RESTART).
 * - Lifecycle mínimo de discover: running -> succeeded/failed + heartbeat/progress.
 *
 * Sem IA/LLM. Não loga payload sensível.
 */

export const STALE_TASK_RUN_MS = 3 * 60 * 1000; // 3 min

export type TaskRunQueue = 'discover' | 'analyze' | 'tailor' | 'apply' | 'maintenance';
export type TaskRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'paused' | 'cancelled';

export type TaskRunError = {
  code: string;
  message: string;
  retryable: boolean;
};

export type TaskRunRow = {
  id: string;
  queue: TaskRunQueue;
  idempotencyKey: string;
  attemptSeq: number;
  bullmqJobId?: string | null;
  status: TaskRunStatus;
  attempts?: number;
  progress?: number | null;
  jobSourceId?: string | null;
  applicationId?: string | null;
  error?: unknown;
  queuedAt?: Date;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  lastHeartbeatAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

// Tipo estrutural compatível com PrismaClient e mocks de teste.
export type TaskRunDb = {
  taskRun: {
    findMany(args: any): Promise<TaskRunRow[]>;
    updateMany(args: any): Promise<{ count: number }>;
    findUnique(args: any): Promise<TaskRunRow | null>;
    create(args: any): Promise<TaskRunRow>;
    update(args: any): Promise<TaskRunRow>;
  };
};

export function buildWorkerRestartError(): TaskRunError {
  return {
    code: 'WORKER_RESTART',
    message: 'Worker restarted',
    retryable: true,
  };
}

function staleCutoff(now: Date, staleMs: number): Date {
  return new Date(now.getTime() - staleMs);
}

/**
 * Marca task_runs running "stuck" como failed (WORKER_RESTART).
 * Critério: status=running e (lastHeartbeatAt < cutoff OU (lastHeartbeatAt null e updatedAt < cutoff)).
 * Não reenfileira nada (discover é coberto pelo scheduler; apply não deve ser reenfileirado).
 */
export async function recoverStuckTaskRuns(
  db: TaskRunDb,
  opts?: { now?: Date; staleMs?: number },
): Promise<{ recovered: number; cutoff: string }> {
  const now = opts?.now ?? new Date();
  const staleMs = opts?.staleMs ?? STALE_TASK_RUN_MS;
  const cutoff = staleCutoff(now, staleMs);

  const stale = await db.taskRun.findMany({
    where: {
      status: 'running',
      OR: [
        { lastHeartbeatAt: { lt: cutoff } },
        { lastHeartbeatAt: null, updatedAt: { lt: cutoff } },
      ],
    },
    select: { id: true },
  });

  if (stale.length === 0) {
    return { recovered: 0, cutoff: cutoff.toISOString() };
  }

  const ids = stale.map((r) => r.id);
  const result = await db.taskRun.updateMany({
    where: {
      id: { in: ids },
      status: 'running', // guarda contra race
    },
    data: {
      status: 'failed',
      finishedAt: now,
      error: buildWorkerRestartError(),
      lastHeartbeatAt: now,
    },
  });

  return { recovered: result.count, cutoff: cutoff.toISOString() };
}

export type StartDiscoverTaskRunArgs = {
  queue?: 'discover';
  jobId: string; // bullmq job id (idempotency key)
  attemptSeq?: number;
  jobSourceId?: string | null;
  now?: Date;
};

/**
 * Cria ou atualiza um task_run de discover como running.
 * Idempotência: (queue, idempotencyKey, attemptSeq).
 */
export async function startDiscoverTaskRun(
  db: TaskRunDb,
  args: StartDiscoverTaskRunArgs,
): Promise<TaskRunRow> {
  const now = args.now ?? new Date();
  const queue: TaskRunQueue = args.queue ?? 'discover';
  const idempotencyKey = args.jobId;
  const attemptSeq = args.attemptSeq && args.attemptSeq > 0 ? Math.floor(args.attemptSeq) : 1;

  const existing = await db.taskRun.findUnique({
    where: {
      queue_idempotencyKey_attemptSeq: {
        queue,
        idempotencyKey,
        attemptSeq,
      },
    },
  });

  if (existing) {
    return db.taskRun.update({
      where: { id: existing.id },
      data: {
        status: 'running',
        startedAt: existing.startedAt ?? now,
        finishedAt: null,
        lastHeartbeatAt: now,
        attempts: (existing.attempts ?? 0) + 1,
        progress: 0,
        bullmqJobId: idempotencyKey,
        ...(args.jobSourceId ? { jobSourceId: args.jobSourceId } : {}),
        error: null,
      },
    });
  }

  return db.taskRun.create({
    data: {
      queue,
      idempotencyKey,
      attemptSeq,
      bullmqJobId: idempotencyKey,
      status: 'running',
      attempts: 1,
      progress: 0,
      jobSourceId: args.jobSourceId ?? null,
      queuedAt: now,
      startedAt: now,
      finishedAt: null,
      lastHeartbeatAt: now,
      error: null,
    },
  });
}

export type HeartbeatDiscoverTaskRunArgs = {
  taskRunId: string;
  now?: Date;
  progress?: number | null;
};

export async function heartbeatDiscoverTaskRun(
  db: TaskRunDb,
  args: HeartbeatDiscoverTaskRunArgs,
): Promise<void> {
  const now = args.now ?? new Date();
  const data: Record<string, unknown> = { lastHeartbeatAt: now };
  if (args.progress !== undefined) data.progress = args.progress;
  await db.taskRun.update({
    where: { id: args.taskRunId },
    data,
  });
}

export type FinishDiscoverTaskRunArgs = {
  taskRunId: string;
  status: Extract<TaskRunStatus, 'succeeded' | 'failed'>;
  error?: TaskRunError | null;
  now?: Date;
  progress?: number | null;
};

export async function finishDiscoverTaskRun(
  db: TaskRunDb,
  args: FinishDiscoverTaskRunArgs,
): Promise<void> {
  const now = args.now ?? new Date();
  await db.taskRun.update({
    where: { id: args.taskRunId },
    data: {
      status: args.status,
      finishedAt: now,
      lastHeartbeatAt: now,
      error: args.error ?? null,
      ...(args.progress !== undefined ? { progress: args.progress } : {}),
    },
  });
}

export type StartTaskRunArgs = {
  queue: TaskRunQueue;
  idempotencyKey: string;
  attemptSeq?: number;
  bullmqJobId?: string | null;
  jobSourceId?: string | null;
  applicationId?: string | null;
  now?: Date;
};

/** Genérico (discover/apply). Idempotência: (queue, idempotencyKey, attemptSeq). */
export async function startTaskRun(db: TaskRunDb, args: StartTaskRunArgs): Promise<TaskRunRow> {
  const now = args.now ?? new Date();
  const attemptSeq = args.attemptSeq && args.attemptSeq > 0 ? Math.floor(args.attemptSeq) : 1;
  const bullmqJobId = args.bullmqJobId ?? args.idempotencyKey;
  const existing = await db.taskRun.findUnique({
    where: {
      queue_idempotencyKey_attemptSeq: {
        queue: args.queue,
        idempotencyKey: args.idempotencyKey,
        attemptSeq,
      },
    },
  });
  if (existing) {
    return db.taskRun.update({
      where: { id: existing.id },
      data: {
        status: 'running',
        startedAt: existing.startedAt ?? now,
        finishedAt: null,
        lastHeartbeatAt: now,
        attempts: (existing.attempts ?? 0) + 1,
        progress: 0,
        bullmqJobId,
        ...(args.jobSourceId ? { jobSourceId: args.jobSourceId } : {}),
        ...(args.applicationId ? { applicationId: args.applicationId } : {}),
        error: null,
      },
    });
  }
  return db.taskRun.create({
    data: {
      queue: args.queue,
      idempotencyKey: args.idempotencyKey,
      attemptSeq,
      bullmqJobId,
      status: 'running',
      attempts: 1,
      progress: 0,
      jobSourceId: args.jobSourceId ?? null,
      applicationId: args.applicationId ?? null,
      queuedAt: now,
      startedAt: now,
      finishedAt: null,
      lastHeartbeatAt: now,
      error: null,
    },
  });
}

export async function heartbeatTaskRun(
  db: TaskRunDb,
  args: { taskRunId: string; now?: Date; progress?: number | null },
): Promise<void> {
  const now = args.now ?? new Date();
  const data: Record<string, unknown> = { lastHeartbeatAt: now };
  if (args.progress !== undefined) data.progress = args.progress;
  await db.taskRun.update({ where: { id: args.taskRunId }, data });
}

export async function finishTaskRun(
  db: TaskRunDb,
  args: {
    taskRunId: string;
    status: Extract<TaskRunStatus, 'succeeded' | 'failed' | 'paused' | 'cancelled'>;
    error?: TaskRunError | null;
    now?: Date;
    progress?: number | null;
  },
): Promise<void> {
  const now = args.now ?? new Date();
  await db.taskRun.update({
    where: { id: args.taskRunId },
    data: {
      status: args.status,
      finishedAt: now,
      lastHeartbeatAt: now,
      error: args.error ?? null,
      ...(args.progress !== undefined ? { progress: args.progress } : {}),
    },
  });
}
export function toTaskRunError(err: unknown): TaskRunError {
  if (err && typeof err === 'object') {
    const anyErr = err as {
      code?: unknown;
      message?: unknown;
      retryable?: unknown;
      name?: unknown;
    };
    const code =
      typeof anyErr.code === 'string' && anyErr.code.trim()
        ? anyErr.code
        : typeof anyErr.name === 'string' && anyErr.name.trim()
          ? anyErr.name
          : 'INTERNAL_ERROR';
    const message =
      typeof anyErr.message === 'string' && anyErr.message.trim()
        ? anyErr.message
        : 'Unexpected error';
    const retryable = typeof anyErr.retryable === 'boolean' ? anyErr.retryable : true;
    return { code, message, retryable };
  }
  return { code: 'INTERNAL_ERROR', message: 'Unexpected error', retryable: true };
}
