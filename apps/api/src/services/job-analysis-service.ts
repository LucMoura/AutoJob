import type { Prisma, PrismaClient } from '@autojob/db';
import {
  AppError,
  ErrorCode,
  ResumeOriginalStatus,
  UuidSchema,
  type JobAnalysisDto,
} from '@autojob/shared';
import {
  buildMatchResult,
  extractRequirements,
  validateMatchingConfig,
  type MatchingConfig,
  type MatchingProfile,
} from '@autojob/core';
import { resolveSingleProfile } from './profile.js';
import { parseDraftData } from './resume-service.js';
import { buildCanonicalProfileSnapshotFromDraft } from './tailored-resume-service.js';
import type { createSettingsService } from './settings-service.js';

type Db = PrismaClient;

export interface JobAnalysisServiceDeps {
  db: Db;
  clock: () => Date;
  settings: Pick<ReturnType<typeof createSettingsService>, 'get'>;
}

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

function conflict(
  code: ErrorCode,
  message: string,
  details: Record<string, unknown> = {},
): AppError {
  // Use CONFLICT semantics by default; specific codes (like MATCHING_PROFILE_NOT_CONFIRMED) carry their own status in the catalog.
  const statusCode = code === ErrorCode.MATCHING_PROFILE_NOT_CONFIRMED ? 409 : 409;
  return new AppError({
    code,
    message,
    statusCode,
    retryable: false,
    details,
  });
}

function isUuid(value: string): boolean {
  return UuidSchema.safeParse(value).success;
}

function asIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toJobAnalysisDto(row: any): JobAnalysisDto & {
  profileId: string;
  requirements: unknown;
  matches: unknown;
  profileSnapshotHash: string;
  taxonomyVersion: string;
  warnings: unknown;
  createdAt: string;
} {
  return {
    id: String(row.id),
    jobId: String(row.jobId),
    profileId: String(row.profileId),
    score: Number(row.score),
    eligibility: row.eligibility,
    breakdown: row.breakdown as any,
    matched: Array.isArray(row.matched) ? row.matched : extractIds(row, 'matched'),
    partial: Array.isArray(row.partial) ? row.partial : extractIds(row, 'partial'),
    missing: Array.isArray(row.missing) ? row.missing : extractIds(row, 'missing'),
    blockers: (row.blockers ?? []) as any,
    explanation: String(row.explanation ?? ''),
    matcherVersion: String(row.matcherVersion),
    taxonomyVersion: String(row.taxonomyVersion),
    profileSnapshotHash: String(row.profileSnapshotHash),
    requirements: row.requirements ?? [],
    matches: row.matches ?? [],
    warnings: row.warnings ?? [],
    computedAt: asIso(row.createdAt),
    createdAt: asIso(row.createdAt),
  };
}

// Fallback for older/manual rows that might not store matched/partial/missing separately.
function extractIds(row: any, key: 'matched' | 'partial' | 'missing'): string[] {
  const matches = Array.isArray(row.matches) ? row.matches : [];
  const state = key === 'matched' ? 'matched' : key === 'partial' ? 'partial' : 'missing';
  return matches
    .filter((m: any) => m && m.state === state && typeof m.requirementId === 'string')
    .map((m: any) => m.requirementId);
}

function mapSettingsToMatchingConfig(settings: {
  weights: MatchingConfig['weights'];
  eligibleThreshold: number;
  reviewThreshold: number;
}): MatchingConfig {
  const config: MatchingConfig = {
    weights: {
      required_skills: settings.weights.required_skills,
      preferred_skills: settings.weights.preferred_skills,
      experience_years: settings.weights.experience_years,
      education: settings.weights.education,
      languages: settings.weights.languages,
      location_workmode: settings.weights.location_workmode,
      certifications: settings.weights.certifications,
    },
    eligibleThreshold: settings.eligibleThreshold,
    reviewThreshold: settings.reviewThreshold,
  };
  // Throws MATCHING_CONFIG_INVALID when invalid.
  return validateMatchingConfig(config);
}

async function loadConfirmedProfileSnapshot(db: Db): Promise<{
  profile: any;
  resume: any;
  snapshot: MatchingProfile;
}> {
  const profile = await resolveSingleProfile(db);

  // "Perfil confirmado": resume original confirmado com draft parseado.
  const resume = await db.resumeOriginal.findFirst({
    where: {
      profileId: profile.id,
      status: ResumeOriginalStatus.CONFIRMED,
      parsedData: { not: null } as any,
    },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  });

  if (!resume) {
    throw conflict(ErrorCode.MATCHING_PROFILE_NOT_CONFIRMED, 'Perfil sem revisão confirmada', {
      profileId: String(profile.id),
      reason: 'NO_CONFIRMED_RESUME',
    });
  }

  let draft;
  try {
    draft = parseDraftData(resume.parsedData, String(resume.id));
  } catch {
    throw conflict(ErrorCode.MATCHING_PROFILE_NOT_CONFIRMED, 'Perfil sem revisão confirmada', {
      profileId: String(profile.id),
      resumeOriginalId: String(resume.id),
      reason: 'DRAFT_INVALID',
    });
  }

  const base = buildCanonicalProfileSnapshotFromDraft({
    profileId: String(profile.id),
    resumeOriginalId: String(resume.id),
    draft,
  });

  const snapshot: MatchingProfile = {
    ...base,
    ...(typeof profile.location === 'string' && profile.location.trim()
      ? { location: profile.location.trim() }
      : {}),
    ...(typeof profile.authorizationStatus === 'string' && profile.authorizationStatus.trim()
      ? { workAuthorization: mapAuthorization(profile.authorizationStatus) }
      : {}),
  };

  return { profile, resume, snapshot };
}

function mapAuthorization(value: string): 'authorized' | 'not_authorized' | 'unknown' {
  const n = value.trim().toLowerCase();
  if (!n) return 'unknown';
  if (['authorized', 'authorised', 'yes', 'sim', 'autorizado'].includes(n)) return 'authorized';
  if (['not_authorized', 'not authorised', 'no', 'nao', 'não', 'negado'].includes(n))
    return 'not_authorized';
  return 'unknown';
}

export function createJobAnalysisService({ db, clock, settings }: JobAnalysisServiceDeps) {
  async function analyzeJob(jobId: string) {
    if (!isUuid(jobId)) {
      throw validationError([{ path: 'id', code: 'invalid_string', message: 'ID inválido' }]);
    }

    const job = await db.job.findUnique({ where: { id: jobId } });
    if (!job) throw notFound('JOB_NOT_FOUND', { id: jobId });

    const settingsDto = await settings.get();
    const config = mapSettingsToMatchingConfig(settingsDto.matching);

    const { profile, snapshot } = await loadConfirmedProfileSnapshot(db);

    const extraction = extractRequirements({
      id: String(job.id),
      title: String(job.title),
      descriptionText: String(job.descriptionText ?? ''),
      ...(job.requirementsText ? { requirementsText: String(job.requirementsText) } : {}),
      ...(job.location ? { location: String(job.location) } : {}),
      ...(job.workMode ? { workMode: String(job.workMode) } : {}),
      ...(job.seniorityLevel ? { seniorityLevel: String(job.seniorityLevel) } : {}),
    });

    const computedAt = clock().toISOString();
    const result = buildMatchResult({
      jobId: String(job.id),
      profile: snapshot,
      requirements: extraction.requirements,
      computedAt,
      config,
      profileConfirmed: true,
    });

    // Persist requirements/matches/blockers/warnings as JSON; keep top-level matched/partial/missing inside matches only (DTO derives).
    // The DB schema has no separate matched/partial/missing columns; they are derivable from matches.
    const data: Prisma.JobAnalysisUncheckedCreateInput = {
      jobId: String(job.id),
      profileId: String(profile.id),
      score: result.breakdown.total,
      eligibility: result.eligibility,
      breakdown: result.breakdown as unknown as Prisma.InputJsonValue,
      requirements: result.requirements as unknown as Prisma.InputJsonValue,
      matches: result.matches as unknown as Prisma.InputJsonValue,
      blockers: result.blockers as unknown as Prisma.InputJsonValue,
      explanation: result.explanation,
      matcherVersion: result.matcherVersion,
      taxonomyVersion: result.taxonomyVersion,
      profileSnapshotHash: result.profileSnapshotHash,
      warnings:
        result.warnings.length > 0
          ? (result.warnings as unknown as Prisma.InputJsonValue)
          : undefined,
    };

    const existing = await db.jobAnalysis.findFirst({
      where: {
        jobId: data.jobId,
        matcherVersion: data.matcherVersion,
        profileSnapshotHash: data.profileSnapshotHash,
      },
    });

    let row;
    if (existing) {
      row = await db.jobAnalysis.update({
        where: { id: existing.id },
        data: {
          score: data.score,
          eligibility: data.eligibility,
          breakdown: data.breakdown,
          requirements: data.requirements,
          matches: data.matches,
          blockers: data.blockers,
          explanation: data.explanation,
          taxonomyVersion: data.taxonomyVersion,
          warnings: (data.warnings ?? null) as any,
          // createdAt kept as original (represents first analysis time) is fine; but no updatedAt column exists.
        },
      });
    } else {
      try {
        row = await db.jobAnalysis.create({ data });
      } catch (err) {
        // Race-safe upsert on unique(jobId, matcherVersion, profileSnapshotHash)
        if (err && typeof err === 'object' && (err as { code?: string }).code === 'P2002') {
          const again = await db.jobAnalysis.findFirst({
            where: {
              jobId: data.jobId,
              matcherVersion: data.matcherVersion,
              profileSnapshotHash: data.profileSnapshotHash,
            },
          });
          if (!again) throw err;
          row = await db.jobAnalysis.update({
            where: { id: again.id },
            data: {
              score: data.score,
              eligibility: data.eligibility,
              breakdown: data.breakdown,
              requirements: data.requirements,
              matches: data.matches,
              blockers: data.blockers,
              explanation: data.explanation,
              taxonomyVersion: data.taxonomyVersion,
              warnings: (data.warnings ?? null) as any,
            },
          });
        } else {
          throw err;
        }
      }
    }

    // Also update job status to analyzed (best-effort semantic; don't fail analysis if status transition is awkward).
    // Only move from discovered -> analyzed.
    if ((job as any).status === 'discovered') {
      try {
        await db.job.update({ where: { id: jobId }, data: { status: 'analyzed' as any } });
      } catch {
        // ignore status update failure
      }
    }

    return { data: toJobAnalysisDto(row) };
  }

  async function getLatestAnalysis(jobId: string) {
    if (!isUuid(jobId)) {
      throw validationError([{ path: 'id', code: 'invalid_string', message: 'ID inválido' }]);
    }
    const job = await db.job.findUnique({ where: { id: jobId } });
    if (!job) throw notFound('JOB_NOT_FOUND', { id: jobId });

    const row = await db.jobAnalysis.findFirst({
      where: { jobId },
      orderBy: [{ createdAt: 'desc' }],
    });
    if (!row) throw notFound('JOB_ANALYSIS_NOT_FOUND', { jobId });
    return { data: toJobAnalysisDto(row) };
  }

  return {
    analyzeJob,
    getLatestAnalysis,
  };
}
