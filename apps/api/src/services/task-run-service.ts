import type { PrismaClient } from '@autojob/db';
import {
  AppError,
  ErrorCode,
  UuidSchema,
  type QueueName as QueueNameType,
  type TaskRunStatus as TaskRunStatusType,
  type TaskRunDto,
  type TaskRunErrorDto,
} from '@autojob/shared';
import { z } from 'zod';

export type Db = PrismaClient;

export interface TaskRunServiceDeps {
  db: Db;
  clock: () => Date;
}

export const TaskRunListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    status: z
      .enum(['queued', 'running', 'succeeded', 'failed', 'paused', 'cancelled'])
      .optional(),
    queue: z
      .enum(['discover', 'analyze', 'tailor', 'apply', 'maintenance'])
      .optional(),
  })
  .strict();

export type TaskRunListQuery = z.infer<typeof TaskRunListQuerySchema>;

function validationError(issues: Array<{ path: string; code: string; message: string }>): AppError {
  return new AppError({
    code: ErrorCode.VALIDATION_ERROR,
    message: 'Dados inválidos',
    statusCode: 400,
    retryable: false,
    details: { issues },
  });
}

function notFound(reason: string, details: Record<string, unknown> = {}): AppError {
  return new AppError({
    code: ErrorCode.NOT_FOUND,
    message: 'Recurso não encontrado',
    statusCode: 404,
    retryable: false,
    details: { reason, ...details },
  });
}

function toIso(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

function toTaskRunErrorDto(value: unknown): TaskRunErrorDto | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.code !== 'string' || typeof v.message !== 'string' || typeof v.retryable !== 'boolean') {
    return undefined;
  }
  return { code: v.code, message: v.message, retryable: v.retryable };
}

function taskRunDto(row: any): TaskRunDto {
  const dto: TaskRunDto = {
    id: String(row.id),
    queue: row.queue as QueueNameType,
    status: row.status as TaskRunStatusType,
    attemptSeq: Number(row.attemptSeq),
    attempts: Number(row.attempts),
    idempotencyKey: String(row.idempotencyKey),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
  };

  if (row.progress !== null && row.progress !== undefined) dto.progress = Number(row.progress);
  if (row.jobId) dto.jobId = String(row.jobId);
  if (row.applicationId) dto.applicationId = String(row.applicationId);
  if (row.jobSourceId) dto.jobSourceId = String(row.jobSourceId);

  const err = toTaskRunErrorDto(row.error);
  if (err) dto.error = err;

  const startedAt = toIso(row.startedAt);
  if (startedAt) dto.startedAt = startedAt;
  const finishedAt = toIso(row.finishedAt);
  if (finishedAt) dto.finishedAt = finishedAt;
  const lastHeartbeatAt = toIso(row.lastHeartbeatAt);
  if (lastHeartbeatAt) dto.lastHeartbeatAt = lastHeartbeatAt;

  return dto;
}

export function createTaskRunService({ db }: TaskRunServiceDeps) {
  async function listTaskRuns(query: unknown) {
    const parsed = TaskRunListQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }

    const { page, pageSize, status, queue } = parsed.data;
    const where: any = {};
    if (status) where.status = status;
    if (queue) where.queue = queue;

    const [total, rows] = await Promise.all([
      db.taskRun.count({ where }),
      db.taskRun.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      data: rows.map(taskRunDto),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async function getTaskRunById(id: string) {
    const idParsed = UuidSchema.safeParse(id);
    if (!idParsed.success) {
      throw validationError(
        idParsed.error.issues.map((i) => ({ path: 'id', code: i.code, message: i.message })),
      );
    }

    const row = await db.taskRun.findUnique({ where: { id } });
    if (!row) throw notFound('TASK_RUN_NOT_FOUND', { id });

    return { data: taskRunDto(row) };
  }

  return {
    listTaskRuns,
    getTaskRunById,
  };
}
