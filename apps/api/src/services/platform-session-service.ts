import type { PrismaClient } from '@autojob/db';
import { AppError, ErrorCode } from '@autojob/shared';
import { z } from 'zod';

export type Db = PrismaClient;

export interface PlatformSessionServiceDeps {
  db: Db;
  clock: () => Date;
}

export const PlatformSessionStatusSchema = z.enum([
  'unknown',
  'valid',
  'expired',
  'locked',
  'error',
]);

export const PlatformSessionUpsertSchema = z
  .object({
    status: PlatformSessionStatusSchema.optional(),
    userDataDir: z.string().trim().min(1).max(500).optional(),
    notes: z.string().max(2000).nullable().optional(),
  })
  .strict();

export type PlatformSessionUpsertInput = z.infer<typeof PlatformSessionUpsertSchema>;

export const AdapterIdParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'adapterId inválido');

function validationError(issues: Array<{ path: string; code: string; message: string }>): AppError {
  return new AppError({
    code: ErrorCode.VALIDATION_ERROR,
    message: 'Dados inválidos',
    statusCode: 400,
    retryable: false,
    details: { issues },
  });
}

function toIso(value: Date | null | undefined): string | null {
  if (!value) return null;
  return value.toISOString();
}

function toDto(row: {
  id: string;
  adapterId: string;
  userDataDir: string;
  status: string;
  lastCheckedAt: Date | null;
  lockedAt: Date | null;
  lockedByTaskRunId: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    adapterId: row.adapterId,
    userDataDir: row.userDataDir,
    status: row.status,
    lastCheckedAt: toIso(row.lastCheckedAt),
    lockedAt: toIso(row.lockedAt),
    lockedByTaskRunId: row.lockedByTaskRunId,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createPlatformSessionService({ db, clock }: PlatformSessionServiceDeps) {
  async function list() {
    const rows = await db.platformSession.findMany({
      orderBy: { adapterId: 'asc' },
    });
    return { data: rows.map(toDto) };
  }

  async function upsert(adapterIdRaw: unknown, body: unknown) {
    const adapterIdParsed = AdapterIdParamSchema.safeParse(adapterIdRaw);
    if (!adapterIdParsed.success) {
      throw validationError(
        adapterIdParsed.error.issues.map((i) => ({
          path: 'adapterId',
          code: i.code,
          message: i.message,
        })),
      );
    }
    const adapterId = adapterIdParsed.data;

    const parsed = PlatformSessionUpsertSchema.safeParse(body);
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }

    const input = parsed.data;
    const now = clock();

    const existing = await db.platformSession.findUnique({ where: { adapterId } });

    if (!existing) {
      const created = await db.platformSession.create({
        data: {
          adapterId,
          userDataDir: input.userDataDir ?? `platform-sessions/${adapterId}`,
          status: input.status ?? 'unknown',
          notes: input.notes === undefined ? null : input.notes,
          lastCheckedAt: input.status ? now : null,
        },
      });
      return { data: toDto(created), created: true };
    }

    const data: Record<string, unknown> = {};
    if (input.status !== undefined) {
      data['status'] = input.status;
      data['lastCheckedAt'] = now;
    }
    if (input.userDataDir !== undefined) {
      data['userDataDir'] = input.userDataDir;
    }
    if (input.notes !== undefined) {
      data['notes'] = input.notes;
    }

    // No-op update is fine; keeps semantics simple.
    const updated = await db.platformSession.update({
      where: { adapterId },
      data,
    });

    return { data: toDto(updated), created: false };
  }

  async function getByAdapterId(adapterId: string) {
    const parsed = AdapterIdParamSchema.safeParse(adapterId);
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: 'adapterId',
          code: i.code,
          message: i.message,
        })),
      );
    }
    const row = await db.platformSession.findUnique({ where: { adapterId: parsed.data } });
    if (!row) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Recurso não encontrado',
        statusCode: 404,
        retryable: false,
        details: { reason: 'PLATFORM_SESSION_NOT_FOUND', adapterId: parsed.data },
      });
    }
    return { data: toDto(row) };
  }

  return { list, upsert, getByAdapterId };
}
