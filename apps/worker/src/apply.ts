/**
 * Handler da fila `apply` (T-0054 ponta-a-ponta MVP).
 * Orquestra candidatura assistida/automática com adapter Playwright, respeitando
 * kill-switch/pause e registrando evidência/estado no DB.
 *
 * Sem IA/LLM. Sem retry automático (ADR-0003).
 */
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import {
  AppError,
  ApplicationStatus,
  ErrorCode,
  canTransitionApplicationStatus,
  type ApplyState,
  type ConfirmationResult,
  type Evidence,
} from '@autojob/shared';
import {
  createGenericAssistedApplyAdapter,
  createGupyAssistedApplyAdapter,
  createTestLocalApplyAdapter,
  type ApplyAdapter,
  type ApplyAnswer,
  type ApplyContext,
  type ApplyProfile,
} from '@autojob/automation';
import { isApplyKillSwitchEnabled, isQueuePaused } from './control.js';
import { APPLY_QUEUE_NAME } from './queues.js';

export type ApplyJobPayload = {
  applicationId: string;
  /** Opcional: força adapter (ex.: 'test-local'). Default: inferido pela plataforma/URL. */
  adapterId?: string;
  /** Marcador explícito para confirmação assistida (generic/gupy). */
  confirmationMarker?: string;
  /** Respostas determinísticas pré-configuradas. */
  answers?: ApplyAnswer[];
};

export type ApplyHandlerLogger = {
  debug: (obj: unknown, msg?: string) => void;
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
};

export type ApplyHandlerDeps = {
  db: any;
  logger: ApplyHandlerLogger;
  /** Diretório base de storage (default: AUTOJOB_STORAGE_DIR ou ./storage). */
  storageDir?: string;
  /** Resolve adapter; default usa factory interna. */
  resolveAdapter?: (args: {
    adapterId?: string;
    jobUrl: string;
    confirmationMarker?: string;
  }) => ApplyAdapter;
  now?: () => Date;
};

export type ApplyRunResult = {
  applicationId: string;
  status: 'submitted' | 'paused' | 'failed' | 'skipped';
  reason?: string;
  confirmation?: ConfirmationResult | null;
  evidence: Evidence[];
  adapterId: string;
};

function asString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function isTerminal(status: string): boolean {
  return (
    status === ApplicationStatus.SUBMITTED ||
    status === ApplicationStatus.FAILED ||
    status === ApplicationStatus.CANCELLED
  );
}

function resolveAdapterDefault(args: {
  adapterId?: string;
  jobUrl: string;
  confirmationMarker?: string;
}): ApplyAdapter {
  const forced = (args.adapterId ?? '').trim().toLowerCase();
  if (forced === 'test-local') return createTestLocalApplyAdapter();
  if (forced === 'generic-assisted')
    return createGenericAssistedApplyAdapter({
      confirmationMarker: args.confirmationMarker,
      headless: true,
    });
  if (forced === 'gupy-assisted' || forced === 'gupy')
    return createGupyAssistedApplyAdapter({
      confirmationMarker: args.confirmationMarker,
      headless: true,
    });

  // inferência conservadora por URL
  const test = createTestLocalApplyAdapter();
  if (test.canHandle(args.jobUrl)) return test;
  const gupy = createGupyAssistedApplyAdapter({
    confirmationMarker: args.confirmationMarker,
    headless: true,
  });
  if (gupy.canHandle(args.jobUrl)) return gupy;
  return createGenericAssistedApplyAdapter({
    confirmationMarker: args.confirmationMarker,
    headless: true,
  });
}

function normalizeEvidence(evidence: Evidence[] | undefined | null): Evidence[] {
  if (!Array.isArray(evidence)) return [];
  return evidence.filter((e) => e && typeof e === 'object');
}

async function appendEvent(
  db: any,
  args: {
    applicationId: string;
    type: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    actor: 'system' | 'user';
    payload?: Record<string, unknown> | null;
    taskRunId?: string | null;
    createdAt: Date;
  },
) {
  try {
    await db.applicationEvent.create({
      data: {
        applicationId: args.applicationId,
        taskRunId: args.taskRunId ?? null,
        type: args.type,
        fromStatus: args.fromStatus ?? null,
        toStatus: args.toStatus ?? null,
        actor: args.actor,
        payload: (args.payload ?? null) as any,
        createdAt: args.createdAt,
      },
    });
  } catch {
    // não bloqueia fluxo principal por falha de log de evento
  }
}

async function updateApplication(db: any, id: string, data: Record<string, unknown>) {
  return db.application.update({ where: { id }, data });
}

function mapPausedReason(state: ApplyState): string {
  switch (state) {
    case 'login':
      return 'Login necessário (assistido).';
    case 'captcha':
      return 'CAPTCHA detectado (assistido).';
    case 'mfa':
      return 'MFA detectado (assistido).';
    case 'unknown':
      return 'Estado desconhecido (assistido).';
    case 'closed':
      return 'Vaga fechada/indisponível.';
    default:
      return `Pausado no estado: ${state}`;
  }
}

export function createApplyHandler(deps: ApplyHandlerDeps) {
  const now = deps.now ?? (() => new Date());
  const logger = deps.logger;
  const storageDir =
    deps.storageDir ?? process.env.AUTOJOB_STORAGE_DIR ?? path.resolve(process.cwd(), 'storage');
  const resolveAdapter = deps.resolveAdapter ?? resolveAdapterDefault;

  return async function handleApply(
    payload: ApplyJobPayload,
    opts?: { taskRunId?: string; signal?: AbortSignal },
  ): Promise<ApplyRunResult> {
    const applicationId = asString(payload?.applicationId).trim();
    if (!applicationId) throw new Error('apply payload.applicationId is required');

    const appRow = await deps.db.application.findUnique({
      where: { id: applicationId },
      include: {
        job: { include: { jobSource: true } },
        tailoredResume: true,
      },
    });
    if (!appRow) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Candidatura não encontrada',
        statusCode: 404,
        retryable: false,
        details: { reason: 'APPLICATION_NOT_FOUND', applicationId },
      });
    }

    const job = appRow.job;
    const tailored = appRow.tailoredResume;
    if (!job) throw new Error('Application sem job associado');
    if (!tailored) throw new Error('Application sem tailoredResume associado');

    const adapter = resolveAdapter({
      adapterId: payload.adapterId,
      jobUrl: asString(job.urlCanonical),
      confirmationMarker: payload.confirmationMarker,
    });
    const adapterId = adapter.id;

    // kill-switch / pause
    const kill = await isApplyKillSwitchEnabled(deps.db).catch(() => false);
    const paused = await isQueuePaused(deps.db, APPLY_QUEUE_NAME).catch(() => false);
    if (kill || paused) {
      const reason = kill ? 'Kill switch ativo.' : 'Fila apply pausada.';
      const current = asString(appRow.status);
      if (!isTerminal(current) && current !== ApplicationStatus.PAUSED) {
        if (canTransitionApplicationStatus(current as any, ApplicationStatus.PAUSED as any)) {
          await updateApplication(deps.db, applicationId, {
            status: ApplicationStatus.PAUSED,
            pausedReason: reason,
            updatedAt: now(),
          });
          await appendEvent(deps.db, {
            applicationId,
            type: 'application.paused',
            fromStatus: current,
            toStatus: ApplicationStatus.PAUSED,
            actor: 'system',
            payload: { reason, killSwitch: kill, queuePaused: paused },
            taskRunId: opts?.taskRunId ?? null,
            createdAt: now(),
          });
        }
      }
      logger.warn({ applicationId, adapterId, kill, paused }, 'apply:skipped_paused');
      return {
        applicationId,
        status: 'skipped',
        reason,
        confirmation: null,
        evidence: [],
        adapterId,
      };
    }

    if (isTerminal(asString(appRow.status))) {
      return {
        applicationId,
        status: 'skipped',
        reason: `Application já terminal (${asString(appRow.status)})`,
        confirmation: null,
        evidence: [],
        adapterId,
      };
    }

    // marca in_progress (só se transição válida; caso contrário não executa adapter)
    const fromStatus = asString(appRow.status);
    if (!canTransitionApplicationStatus(fromStatus as any, ApplicationStatus.IN_PROGRESS as any)) {
      logger.warn(
        { applicationId, fromStatus, adapterId },
        'apply:invalid_transition_to_in_progress',
      );
      return {
        applicationId,
        status: 'skipped',
        reason: `Transição inválida: ${fromStatus} -> in_progress`,
        confirmation: null,
        evidence: [],
        adapterId,
      };
    }
    await updateApplication(deps.db, applicationId, {
      status: ApplicationStatus.IN_PROGRESS,
      pausedReason: null,
      failReason: null,
      updatedAt: now(),
    });
    await appendEvent(deps.db, {
      applicationId,
      type: 'application.in_progress',
      fromStatus,
      toStatus: ApplicationStatus.IN_PROGRESS,
      actor: 'system',
      payload: { adapterId },
      taskRunId: opts?.taskRunId ?? null,
      createdAt: now(),
    });

    // evidencia dir
    const evidenceDir = path.resolve(storageDir, 'evidence', applicationId);
    await mkdir(evidenceDir, { recursive: true });

    // profile (single-user)
    const profileRow = await deps.db.profile
      .findUnique({ where: { id: appRow.profileId } })
      .catch(() => null);
    const profile: ApplyProfile = {
      fullName: asString(profileRow?.fullName) || 'Candidato',
      email: asString(profileRow?.email) || 'candidato@example.invalid',
      ...(profileRow?.phone ? { phone: asString(profileRow.phone) } : {}),
      ...(profileRow?.location ? { location: asString(profileRow.location) } : {}),
    };

    const tailoredPath =
      asString((tailored as any).docxPath) ||
      asString((tailored as any).pdfPath) ||
      asString((tailored as any).filePath);
    const resumeFilePath = path.isAbsolute(tailoredPath)
      ? tailoredPath
      : path.resolve(storageDir, tailoredPath);

    const ctx: ApplyContext = {
      taskRunId: opts?.taskRunId ?? `apply-${applicationId}`,
      applicationId,
      jobId: asString(job.id),
      job: {
        urlCanonical: asString(job.urlCanonical),
        title: asString(job.title) || 'Vaga',
        company: asString(job.company) || 'Empresa',
        externalId: asString(job.externalId) || asString(job.id),
      },
      tailoredResume: {
        filePath: resumeFilePath,
        fileHash:
          asString((tailored as any).fileHash) || asString((tailored as any).planHash) || '',
        format: ((tailored as any).format as any) || 'docx',
      },
      platformSessionId: asString(job.platform) || adapterId,
      evidenceDir,
      answers: Array.isArray(payload.answers) ? payload.answers : [],
      timeouts: { navMs: 30_000, actionMs: 10_000, confirmMs: 15_000 },
      logger: logger as any,
      signal: opts?.signal ?? new AbortController().signal,
    };

    let collectedEvidence: Evidence[] = [];
    try {
      await adapter.start(ctx);
      const state = await adapter.detectState();
      await appendEvent(deps.db, {
        applicationId,
        type: 'application.state_detected',
        fromStatus: ApplicationStatus.IN_PROGRESS,
        toStatus: ApplicationStatus.IN_PROGRESS,
        actor: 'system',
        payload: { state, adapterId },
        taskRunId: opts?.taskRunId ?? null,
        createdAt: now(),
      });

      if (state === 'login' || state === 'captcha' || state === 'mfa' || state === 'unknown') {
        const ev = await adapter.captureEvidence('paused-' + state).catch(() => [] as Evidence[]);
        collectedEvidence = collectedEvidence.concat(normalizeEvidence(ev));
        await updateApplication(deps.db, applicationId, {
          status: ApplicationStatus.PAUSED,
          pausedReason: mapPausedReason(state),
          confirmation: {
            confirmed: false,
            method: 'none',
            evidence: collectedEvidence,
            message: mapPausedReason(state),
          } as any,
          updatedAt: now(),
        });
        await appendEvent(deps.db, {
          applicationId,
          type: 'application.paused',
          fromStatus: ApplicationStatus.IN_PROGRESS,
          toStatus: ApplicationStatus.PAUSED,
          actor: 'system',
          payload: { state, adapterId, evidenceCount: collectedEvidence.length },
          taskRunId: opts?.taskRunId ?? null,
          createdAt: now(),
        });
        return {
          applicationId,
          status: 'paused',
          reason: mapPausedReason(state),
          confirmation: null,
          evidence: collectedEvidence,
          adapterId,
        };
      }

      if (state === 'closed') {
        const reason = 'Vaga fechada/indisponível.';
        const ev = await adapter.captureEvidence('terminal-closed').catch(() => [] as Evidence[]);
        collectedEvidence = collectedEvidence.concat(normalizeEvidence(ev));
        await updateApplication(deps.db, applicationId, {
          status: ApplicationStatus.FAILED,
          failReason: reason,
          updatedAt: now(),
        });
        await appendEvent(deps.db, {
          applicationId,
          type: 'application.failed',
          fromStatus: ApplicationStatus.IN_PROGRESS,
          toStatus: ApplicationStatus.FAILED,
          actor: 'system',
          payload: { state, reason },
          taskRunId: opts?.taskRunId ?? null,
          createdAt: now(),
        });
        return {
          applicationId,
          status: 'failed',
          reason,
          confirmation: null,
          evidence: collectedEvidence,
          adapterId,
        };
      }

      // fill/attach/validate/submit (pode lançar ASSISTED_MANUAL_REQUIRED para adapters assistidos)
      await adapter.fill(profile, ctx.answers);
      await adapter.attachResume(ctx.tailoredResume.filePath);
      const validation = await adapter.validate();
      if (!validation.ok) {
        const msg =
          validation.issues.map((i) => `${i.field}: ${i.message}`).join('; ') || 'Validação falhou';
        // se for assistido, pausar em vez de falhar
        const assisted = (validation.issues || []).some((i) =>
          String(i.message).includes('ASSISTED_MANUAL_REQUIRED'),
        );
        const ev = await adapter
          .captureEvidence(assisted ? 'paused-validation' : 'validation-failed')
          .catch(() => [] as Evidence[]);
        collectedEvidence = collectedEvidence.concat(normalizeEvidence(ev));
        if (assisted) {
          await updateApplication(deps.db, applicationId, {
            status: ApplicationStatus.PAUSED,
            pausedReason: msg,
            confirmation: {
              confirmed: false,
              method: 'none',
              evidence: collectedEvidence,
              message: msg,
            } as any,
            updatedAt: now(),
          });
          await appendEvent(deps.db, {
            applicationId,
            type: 'application.paused',
            fromStatus: ApplicationStatus.IN_PROGRESS,
            toStatus: ApplicationStatus.PAUSED,
            actor: 'system',
            payload: { reason: msg, assisted: true },
            taskRunId: opts?.taskRunId ?? null,
            createdAt: now(),
          });
          return {
            applicationId,
            status: 'paused',
            reason: msg,
            confirmation: null,
            evidence: collectedEvidence,
            adapterId,
          };
        }
        await updateApplication(deps.db, applicationId, {
          status: ApplicationStatus.FAILED,
          failReason: msg,
          updatedAt: now(),
        });
        await appendEvent(deps.db, {
          applicationId,
          type: 'application.failed',
          fromStatus: ApplicationStatus.IN_PROGRESS,
          toStatus: ApplicationStatus.FAILED,
          actor: 'system',
          payload: { reason: msg },
          taskRunId: opts?.taskRunId ?? null,
          createdAt: now(),
        });
        return {
          applicationId,
          status: 'failed',
          reason: msg,
          confirmation: null,
          evidence: collectedEvidence,
          adapterId,
        };
      }

      await adapter.submit();
      const confirmation = await adapter.confirm();
      collectedEvidence = collectedEvidence.concat(normalizeEvidence(confirmation.evidence));

      if (confirmation.confirmed) {
        const confirmedAt = confirmation.confirmedAt ? new Date(confirmation.confirmedAt) : now();
        await updateApplication(deps.db, applicationId, {
          status: ApplicationStatus.SUBMITTED,
          submittedAt: now(),
          confirmedAt,
          confirmation: { ...confirmation, evidence: collectedEvidence } as any,
          failReason: null,
          pausedReason: null,
          updatedAt: now(),
        });
        await appendEvent(deps.db, {
          applicationId,
          type: 'application.submitted',
          fromStatus: ApplicationStatus.IN_PROGRESS,
          toStatus: ApplicationStatus.SUBMITTED,
          actor: 'system',
          payload: {
            adapterId,
            method: confirmation.method,
            evidenceCount: collectedEvidence.length,
          },
          taskRunId: opts?.taskRunId ?? null,
          createdAt: now(),
        });
        return {
          applicationId,
          status: 'submitted',
          confirmation: { ...confirmation, evidence: collectedEvidence },
          evidence: collectedEvidence,
          adapterId,
        };
      }

      // Não confirmou (assistido/manual) => pausa aguardando confirmação manual
      const reason =
        confirmation.message || 'Confirmação não detectada; aguardando ação/confirmação manual.';
      await updateApplication(deps.db, applicationId, {
        status: ApplicationStatus.PAUSED,
        pausedReason: reason,
        confirmation: { ...confirmation, evidence: collectedEvidence } as any,
        updatedAt: now(),
      });
      await appendEvent(deps.db, {
        applicationId,
        type: 'application.paused',
        fromStatus: ApplicationStatus.IN_PROGRESS,
        toStatus: ApplicationStatus.PAUSED,
        actor: 'system',
        payload: { reason, adapterId, confirmed: false },
        taskRunId: opts?.taskRunId ?? null,
        createdAt: now(),
      });
      return {
        applicationId,
        status: 'paused',
        reason,
        confirmation: { ...confirmation, evidence: collectedEvidence },
        evidence: collectedEvidence,
        adapterId,
      };
    } catch (err: any) {
      // Erros assistidos (fill/submit bloqueados) => pausa, não falha catastrófica
      const msg = String(err?.message ?? err ?? 'Erro desconhecido');
      const assistedBlock =
        String(err?.code ?? '').includes('ASSISTED_MANUAL_REQUIRED') ||
        msg.includes('ASSISTED_MANUAL_REQUIRED');
      const ev = await adapter
        .captureEvidence(assistedBlock ? 'paused-assisted' : 'error')
        .catch(() => [] as Evidence[]);
      collectedEvidence = collectedEvidence.concat(normalizeEvidence(ev));
      if (assistedBlock) {
        const reason = 'Ação manual necessária (adaptador assistido).';
        await updateApplication(deps.db, applicationId, {
          status: ApplicationStatus.PAUSED,
          pausedReason: reason,
          confirmation: {
            confirmed: false,
            method: 'none',
            evidence: collectedEvidence,
            message: msg,
          } as any,
          updatedAt: now(),
        }).catch(() => null);
        await appendEvent(deps.db, {
          applicationId,
          type: 'application.paused',
          fromStatus: ApplicationStatus.IN_PROGRESS,
          toStatus: ApplicationStatus.PAUSED,
          actor: 'system',
          payload: { reason, assisted: true, error: msg },
          taskRunId: opts?.taskRunId ?? null,
          createdAt: now(),
        });
        return {
          applicationId,
          status: 'paused',
          reason,
          confirmation: null,
          evidence: collectedEvidence,
          adapterId,
        };
      }
      await updateApplication(deps.db, applicationId, {
        status: ApplicationStatus.FAILED,
        failReason: msg.slice(0, 500),
        updatedAt: now(),
      }).catch(() => null);
      await appendEvent(deps.db, {
        applicationId,
        type: 'application.failed',
        fromStatus: ApplicationStatus.IN_PROGRESS,
        toStatus: ApplicationStatus.FAILED,
        actor: 'system',
        payload: { error: msg.slice(0, 500) },
        taskRunId: opts?.taskRunId ?? null,
        createdAt: now(),
      });
      return {
        applicationId,
        status: 'failed',
        reason: msg,
        confirmation: null,
        evidence: collectedEvidence,
        adapterId,
      };
    } finally {
      await adapter.stop().catch(() => undefined);
    }
  };
}
