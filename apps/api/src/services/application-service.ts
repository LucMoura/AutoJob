import type { PrismaClient } from '@autojob/db';
import {
  AppError,
  ApplicationMode,
  ApplicationStatus,
  ErrorCode,
  UuidSchema,
  canTransitionApplicationStatus,
  type ApplicationDto,
  type ApplicationEventDto,
  type ConfirmationMethod,
  type ConfirmationResult,
} from '@autojob/shared';
import { z } from 'zod';
import { resolveSingleProfile } from './profile.js';
import type { EventsHub } from './events-service.js';

export type Db = PrismaClient;

export interface ApplicationServiceDeps {
  db: Db;
  clock: () => Date;
  events: EventsHub;
  enqueueApply?: (args: { applicationId: string }) => Promise<{ jobId: string; queue: string }>;
}

const ConfirmationMethodSchema = z.enum([
  'success_marker',
  'success_url',
  'email_receipt',
  'application_listed',
  'none',
]);

export const CreateApplicationRequestSchema = z
  .object({
    jobId: z.string().uuid(),
    tailoredResumeId: z.string().uuid(),
    mode: z.enum([ApplicationMode.MANUAL, ApplicationMode.APPROVED, ApplicationMode.AUTO]),
  })
  .strict();

export type CreateApplicationRequest = z.infer<typeof CreateApplicationRequestSchema>;

export const ConfirmApplicationRequestSchema = z
  .object({
    confirmation: z
      .object({
        method: ConfirmationMethodSchema,
        evidenceUrl: z.string().url().optional(),
        note: z.string().trim().min(1).max(2000).optional(),
      })
      .strict(),
  })
  .strict();

export type ConfirmApplicationRequest = z.infer<typeof ConfirmApplicationRequestSchema>;

export const FailApplicationRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();

export type FailApplicationRequest = z.infer<typeof FailApplicationRequestSchema>;

export const ApplicationListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    status: z
      .enum([
        ApplicationStatus.DRAFT,
        ApplicationStatus.PENDING_APPROVAL,
        ApplicationStatus.APPROVED,
        ApplicationStatus.IN_PROGRESS,
        ApplicationStatus.PAUSED,
        ApplicationStatus.SUBMITTED,
        ApplicationStatus.FAILED,
        ApplicationStatus.CANCELLED,
      ])
      .optional(),
    jobId: z.string().uuid().optional(),
  })
  .strict();

export type ApplicationListQuery = z.infer<typeof ApplicationListQuerySchema>;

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

function conflict(reason: string, details: Record<string, unknown> = {}): AppError {
  return new AppError({
    code: ErrorCode.CONFLICT,
    message: 'Conflito',
    statusCode: 409,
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

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function normalizeConfirmation(
  value: unknown,
): (ConfirmationResult & { evidenceUrl?: string; note?: string }) | undefined {
  const obj = asObject(value);
  if (!obj) return undefined;
  const method =
    typeof obj['method'] === 'string' ? (obj['method'] as ConfirmationMethod) : undefined;
  if (!method) return undefined;
  const confirmed = obj['confirmed'] === true;
  const evidenceRaw = Array.isArray(obj['evidence']) ? obj['evidence'] : [];
  const evidence = evidenceRaw
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && !Array.isArray(e))
    .map((e) => ({
      type: (typeof e['type'] === 'string' ? e['type'] : 'url') as any,
      ...(typeof e['path'] === 'string' ? { path: e['path'] } : {}),
      ...(typeof e['value'] === 'string' ? { value: e['value'] } : {}),
      hash: typeof e['hash'] === 'string' ? e['hash'] : '',
      capturedAt: typeof e['capturedAt'] === 'string' ? e['capturedAt'] : '',
      label: typeof e['label'] === 'string' ? e['label'] : '',
    }))
    .filter((e) => e.hash && e.capturedAt && e.label);

  const result: ConfirmationResult & { evidenceUrl?: string; note?: string } = {
    confirmed,
    method,
    evidence,
  };
  if (typeof obj['confirmedAt'] === 'string') result.confirmedAt = obj['confirmedAt'];
  if (typeof obj['marker'] === 'string') result.marker = obj['marker'];
  if (typeof obj['message'] === 'string') result.message = obj['message'];
  if (typeof obj['evidenceUrl'] === 'string') result.evidenceUrl = obj['evidenceUrl'];
  if (typeof obj['note'] === 'string') result.note = obj['note'];
  return result;
}

function eventDto(row: any): ApplicationEventDto {
  return {
    id: String(row.id),
    type: String(row.type),
    ...(row.fromStatus ? { fromStatus: row.fromStatus } : {}),
    ...(row.toStatus ? { toStatus: row.toStatus } : {}),
    actor: row.actor,
    ...(row.payload && typeof row.payload === 'object'
      ? { payload: row.payload as Record<string, unknown> }
      : {}),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
  };
}

function applicationDto(row: any, lastEvents: any[] = []): ApplicationDto {
  const confirmation = normalizeConfirmation(row.confirmation);
  return {
    id: String(row.id),
    jobId: String(row.jobId),
    tailoredResumeId: String(row.tailoredResumeId),
    status: row.status,
    mode: row.mode,
    ...(row.pausedReason ? { pausedReason: String(row.pausedReason) } : {}),
    ...(row.failReason
      ? {
          failReason:
            typeof row.failReason === 'string' ? row.failReason : JSON.stringify(row.failReason),
        }
      : {}),
    ...(row.submittedAt ? { submittedAt: toIso(row.submittedAt) } : {}),
    ...(row.confirmedAt ? { confirmedAt: toIso(row.confirmedAt) } : {}),
    ...(confirmation ? { confirmation } : {}),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    lastEvents: lastEvents.map(eventDto),
  };
}

function initialStatusForMode(mode: ApplicationMode): ApplicationStatus {
  // Manual flow starts as draft; assisted/auto start as pending_approval for explicit review gate.
  if (mode === ApplicationMode.MANUAL) return ApplicationStatus.DRAFT;
  return ApplicationStatus.PENDING_APPROVAL;
}

function parseIdOrThrow(id: string): string {
  const parsed = UuidSchema.safeParse(id);
  if (!parsed.success) {
    throw validationError(
      parsed.error.issues.map((i) => ({ path: 'id', code: i.code, message: i.message })),
    );
  }
  return id;
}

function buildTransitionPath(
  from: ApplicationStatus,
  to: ApplicationStatus,
): ApplicationStatus[] | null {
  if (from === to) return [];
  // BFS over allowed transitions graph
  const queue: Array<{ status: ApplicationStatus; path: ApplicationStatus[] }> = [
    { status: from, path: [] },
  ];
  const visited = new Set<ApplicationStatus>([from]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const nexts = ((): ApplicationStatus[] => {
      // use canTransitionApplicationStatus by probing known statuses
      const all: ApplicationStatus[] = [
        ApplicationStatus.DRAFT,
        ApplicationStatus.PENDING_APPROVAL,
        ApplicationStatus.APPROVED,
        ApplicationStatus.IN_PROGRESS,
        ApplicationStatus.PAUSED,
        ApplicationStatus.SUBMITTED,
        ApplicationStatus.FAILED,
        ApplicationStatus.CANCELLED,
      ];
      return all.filter((n) => canTransitionApplicationStatus(cur.status, n));
    })();
    for (const next of nexts) {
      if (visited.has(next)) continue;
      const nextPath = [...cur.path, next];
      if (next === to) return nextPath;
      visited.add(next);
      queue.push({ status: next, path: nextPath });
    }
  }
  return null;
}

export function createApplicationService({
  db,
  clock,
  events,
  enqueueApply,
}: ApplicationServiceDeps) {
  async function getOwnedJobOrThrow(jobId: string) {
    const job = await db.job.findUnique({ where: { id: jobId } });
    if (!job) throw notFound('JOB_NOT_FOUND', { jobId });
    return job;
  }

  async function getOwnedTailoredResumeOrThrow(
    tailoredResumeId: string,
    profileId: string,
    jobId: string,
  ) {
    const row = await db.tailoredResume.findUnique({ where: { id: tailoredResumeId } });
    if (!row) throw notFound('TAILORED_RESUME_NOT_FOUND', { tailoredResumeId });
    if (String(row.profileId) !== String(profileId)) {
      throw notFound('TAILORED_RESUME_NOT_FOUND', { tailoredResumeId });
    }
    if (String(row.jobId) !== String(jobId)) {
      throw conflict('TAILORED_RESUME_JOB_MISMATCH', {
        tailoredResumeId,
        jobId,
        tailoredResumeJobId: String(row.jobId),
      });
    }
    return row;
  }

  async function createApplication(body: unknown) {
    const parsed = CreateApplicationRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }

    const profile = await resolveSingleProfile(db);
    if (!profile) {
      throw conflict('PROFILE_REQUIRED', {
        message: 'Crie/defina um perfil antes de registrar candidaturas',
      });
    }

    const job = await getOwnedJobOrThrow(parsed.data.jobId);
    await getOwnedTailoredResumeOrThrow(
      parsed.data.tailoredResumeId,
      String(profile.id),
      String(job.id),
    );

    const now = clock();
    const status = initialStatusForMode(parsed.data.mode);

    try {
      const created = await db.$transaction(async (tx) => {
        const appRow = await (tx as any).application.create({
          data: {
            profileId: profile.id,
            jobId: job.id,
            tailoredResumeId: parsed.data.tailoredResumeId,
            status,
            mode: parsed.data.mode,
            createdAt: now,
            updatedAt: now,
          },
        });

        const ev = await (tx as any).applicationEvent.create({
          data: {
            applicationId: appRow.id,
            type: 'application.created',
            fromStatus: null,
            toStatus: status,
            actor: 'user',
            payload: {
              mode: parsed.data.mode,
              jobId: String(job.id),
              tailoredResumeId: parsed.data.tailoredResumeId,
            },
            createdAt: now,
          },
        });

        return { appRow, ev };
      });

      events.publish({
        type: 'application.created',
        actor: 'user',
        refs: { applicationId: String(created.appRow.id), jobId: String(job.id) },
        payload: { status, mode: parsed.data.mode },
      });

      return { data: applicationDto(created.appRow, [created.ev]) };
    } catch (err: any) {
      if (err && typeof err === 'object' && err.code === 'P2002') {
        throw conflict('APPLICATION_ALREADY_EXISTS', {
          jobId: parsed.data.jobId,
          profileId: String(profile.id),
        });
      }
      throw err;
    }
  }

  async function listApplications(query: unknown) {
    const parsed = ApplicationListQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }
    const { page, pageSize, status, jobId } = parsed.data;
    const where: any = {};
    if (status) where.status = status;
    if (jobId) where.jobId = jobId;

    const [total, rows] = await Promise.all([
      (db as any).application.count({ where }),
      (db as any).application.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          events: {
            orderBy: { id: 'desc' },
            take: 5,
          },
        },
      }),
    ]);

    return {
      data: rows.map((row: any) => applicationDto(row, row.events ?? [])),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async function getApplicationById(id: string) {
    const appId = parseIdOrThrow(id);
    const row = await (db as any).application.findUnique({
      where: { id: appId },
      include: {
        events: {
          orderBy: { id: 'desc' },
          take: 10,
        },
      },
    });
    if (!row) throw notFound('APPLICATION_NOT_FOUND', { id: appId });
    return { data: applicationDto(row, row.events ?? []) };
  }

  async function confirmApplication(id: string, body: unknown) {
    const appId = parseIdOrThrow(id);
    const parsed = ConfirmApplicationRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }

    const existing = await (db as any).application.findUnique({
      where: { id: appId },
      include: { events: { orderBy: { id: 'desc' }, take: 10 } },
    });
    if (!existing) throw notFound('APPLICATION_NOT_FOUND', { id: appId });

    const from = existing.status as ApplicationStatus;
    if (from === ApplicationStatus.SUBMITTED) {
      throw conflict('APPLICATION_ALREADY_SUBMITTED', { id: appId });
    }

    const path = buildTransitionPath(from, ApplicationStatus.SUBMITTED);
    if (!path || path.length === 0) {
      throw conflict('APPLICATION_INVALID_TRANSITION', {
        id: appId,
        from,
        to: ApplicationStatus.SUBMITTED,
      });
    }

    const now = clock();
    const nowIso = now.toISOString();
    const evidence: ConfirmationResult['evidence'] = [];
    if (parsed.data.confirmation.evidenceUrl) {
      evidence.push({
        type: 'url',
        value: parsed.data.confirmation.evidenceUrl,
        hash: 'manual',
        capturedAt: nowIso,
        label: 'evidence_url',
      });
    }
    if (parsed.data.confirmation.note) {
      evidence.push({
        type: 'text',
        value: parsed.data.confirmation.note,
        hash: 'manual',
        capturedAt: nowIso,
        label: 'confirmation_note',
      });
    }
    if (evidence.length === 0) {
      throw validationError([
        {
          path: 'confirmation',
          code: 'custom',
          message: 'Confirmação exige evidência (evidenceUrl ou note)',
        },
      ]);
    }

    const confirmation: ConfirmationResult & { note?: string; evidenceUrl?: string } = {
      confirmed: true,
      confirmedAt: nowIso,
      method: parsed.data.confirmation.method,
      evidence,
      ...(parsed.data.confirmation.note ? { message: parsed.data.confirmation.note } : {}),
      ...(parsed.data.confirmation.note ? { note: parsed.data.confirmation.note } : {}),
      ...(parsed.data.confirmation.evidenceUrl
        ? { evidenceUrl: parsed.data.confirmation.evidenceUrl }
        : {}),
    };

    const updated = await db.$transaction(async (tx) => {
      let currentStatus: ApplicationStatus = from;
      let lastRow: any = existing;
      const createdEvents: any[] = [];

      for (const nextStatus of path) {
        if (!canTransitionApplicationStatus(currentStatus, nextStatus)) {
          throw conflict('APPLICATION_INVALID_TRANSITION', {
            id: appId,
            from: currentStatus,
            to: nextStatus,
          });
        }

        const isFinal = nextStatus === ApplicationStatus.SUBMITTED;
        const data: any = {
          status: nextStatus,
          updatedAt: now,
        };
        // clear paused reason when leaving paused
        if (
          currentStatus === ApplicationStatus.PAUSED &&
          nextStatus === ApplicationStatus.IN_PROGRESS
        ) {
          data.pausedReason = null;
        }
        if (isFinal) {
          data.submittedAt = now;
          data.confirmedAt = now;
          data.confirmation = confirmation as any;
          data.failReason = null;
          data.pausedReason = null;
        }

        lastRow = await (tx as any).application.update({
          where: { id: appId },
          data,
        });

        const ev = await (tx as any).applicationEvent.create({
          data: {
            applicationId: appId,
            type: isFinal ? 'application.submitted' : 'application.status_changed',
            fromStatus: currentStatus,
            toStatus: nextStatus,
            actor: 'user',
            payload: isFinal
              ? {
                  confirmation: {
                    method: confirmation.method,
                    ...(parsed.data.confirmation.evidenceUrl
                      ? { evidenceUrl: parsed.data.confirmation.evidenceUrl }
                      : {}),
                    ...(parsed.data.confirmation.note
                      ? { note: parsed.data.confirmation.note }
                      : {}),
                  },
                }
              : { reason: 'manual_confirm_flow' },
            createdAt: now,
          },
        });
        createdEvents.push(ev);
        currentStatus = nextStatus;
      }

      // return with recent events
      const recent = await (tx as any).applicationEvent.findMany({
        where: { applicationId: appId },
        orderBy: { id: 'desc' },
        take: 10,
      });
      return { row: lastRow, events: recent, createdEvents };
    });

    events.publish({
      type: 'application.submitted',
      actor: 'user',
      refs: { applicationId: appId, jobId: String(existing.jobId) },
      payload: { method: confirmation.method, manual: true },
    });

    return { data: applicationDto(updated.row, updated.events) };
  }

  async function failApplication(id: string, body: unknown) {
    const appId = parseIdOrThrow(id);
    const parsed = FailApplicationRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw validationError(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      );
    }

    const existing = await (db as any).application.findUnique({
      where: { id: appId },
      include: { events: { orderBy: { id: 'desc' }, take: 10 } },
    });
    if (!existing) throw notFound('APPLICATION_NOT_FOUND', { id: appId });

    const from = existing.status as ApplicationStatus;
    const to = ApplicationStatus.FAILED;
    if (from === to) {
      throw conflict('APPLICATION_ALREADY_FAILED', { id: appId });
    }
    if (!canTransitionApplicationStatus(from, to)) {
      throw conflict('APPLICATION_INVALID_TRANSITION', { id: appId, from, to });
    }

    const now = clock();
    const reason = parsed.data.reason;
    const failReason = reason ? { reason } : { reason: 'manual_fail' };

    const updated = await db.$transaction(async (tx) => {
      const row = await (tx as any).application.update({
        where: { id: appId },
        data: {
          status: to,
          failReason,
          pausedReason: null,
          updatedAt: now,
        },
      });
      await (tx as any).applicationEvent.create({
        data: {
          applicationId: appId,
          type: 'application.failed',
          fromStatus: from,
          toStatus: to,
          actor: 'user',
          payload: failReason,
          createdAt: now,
        },
      });
      const recent = await (tx as any).applicationEvent.findMany({
        where: { applicationId: appId },
        orderBy: { id: 'desc' },
        take: 10,
      });
      return { row, events: recent };
    });

    events.publish({
      type: 'application.status_changed',
      actor: 'user',
      refs: { applicationId: appId, jobId: String(existing.jobId) },
      payload: { from, to, reason: failReason.reason },
    });

    return { data: applicationDto(updated.row, updated.events) };
  }

  async function approveApplication(id: string) {
    const appId = parseIdOrThrow(id);
    const existing = await (db as any).application.findUnique({
      where: { id: appId },
      include: { events: { orderBy: { id: 'desc' }, take: 10 } },
    });
    if (!existing) throw notFound('APPLICATION_NOT_FOUND', { id: appId });

    const from = existing.status as ApplicationStatus;
    const to = ApplicationStatus.APPROVED;
    if (from === to) return { data: applicationDto(existing, existing.events ?? []) };
    if (!canTransitionApplicationStatus(from, to)) {
      throw conflict('APPLICATION_INVALID_TRANSITION', { id: appId, from, to });
    }

    const now = clock();
    const updated = await db.$transaction(async (tx) => {
      const row = await (tx as any).application.update({
        where: { id: appId },
        data: { status: to, failReason: null, pausedReason: null, updatedAt: now },
      });
      await (tx as any).applicationEvent.create({
        data: {
          applicationId: appId,
          type: 'application.status_changed',
          fromStatus: from,
          toStatus: to,
          actor: 'user',
          payload: { action: 'approve' },
          createdAt: now,
        },
      });
      const recent = await (tx as any).applicationEvent.findMany({
        where: { applicationId: appId },
        orderBy: { id: 'desc' },
        take: 10,
      });
      return { row, events: recent };
    });

    events.publish({
      type: 'application.status_changed',
      actor: 'user',
      refs: { applicationId: appId, jobId: String(existing.jobId) },
      payload: { from, to, action: 'approve' },
    });

    return { data: applicationDto(updated.row, updated.events) };
  }

  async function runApplication(id: string) {
    const appId = parseIdOrThrow(id);
    const existing = await (db as any).application.findUnique({ where: { id: appId } });
    if (!existing) throw notFound('APPLICATION_NOT_FOUND', { id: appId });

    const status = existing.status as ApplicationStatus;
    if (!canTransitionApplicationStatus(status, ApplicationStatus.IN_PROGRESS)) {
      throw conflict('APPLICATION_INVALID_TRANSITION', {
        id: appId,
        from: status,
        to: ApplicationStatus.IN_PROGRESS,
        cause:
          status === ApplicationStatus.IN_PROGRESS ? 'already_in_progress' : 'not_eligible_for_run',
      });
    }
    if (!enqueueApply) {
      throw new AppError({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'Fila de aplicação não configurada (REDIS_URL ausente)',
        statusCode: 503,
        retryable: true,
        details: { reason: 'APPLY_QUEUE_NOT_CONFIGURED' },
      });
    }

    const enqueued = await enqueueApply({ applicationId: appId });
    const now = clock();
    // registra evento de enfileiramento (não muda status para in_progress; worker faz isso)
    await (db as any).applicationEvent
      .create({
        data: {
          applicationId: appId,
          type: 'application.enqueue_requested',
          fromStatus: status,
          toStatus: status,
          actor: 'user',
          payload: { queue: enqueued.queue, jobId: enqueued.jobId },
          createdAt: now,
        },
      })
      .catch(() => null);

    return {
      data: { applicationId: appId, queued: true, queue: enqueued.queue, jobId: enqueued.jobId },
    };
  }

  return {
    createApplication,
    listApplications,
    getApplicationById,
    confirmApplication,
    failApplication,
    approveApplication,
    runApplication,
  };
}
