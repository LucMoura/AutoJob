import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Prisma, PrismaClient } from '@autojob/db';
import {
  AppError,
  ConfigError,
  DEFAULT_TAILORING_CONFIG,
  ErrorCode,
  ResumeOriginalStatus,
  TailoredResumeStatus,
  TailoringConfigSchema,
  TailoringMatchInputSchema,
  type CreateTailoredResumeRequest,
  type TailoredResumeDetailDto,
  type TailoredResumeDto,
  type TailoringMatchInput,
  type TailoringConfig,
  UuidSchema,
  isAppError,
} from '@autojob/shared';
import {
  buildTailoringPlan,
  canonicalJson,
  checkIntegrity,
  convertDocxToPdf,
  defaultSofficeRunner,
  getTemplateDescriptor,
  renderTailoredDocx,
  sha256Hex,
  type CanonicalProfileSnapshot,
  type SofficeRunner,
} from '@autojob/core';
import { resolveSingleProfile } from './profile.js';
import type { EventsHub } from './events-service.js';
import type { Logger } from 'pino';
import {
  basenamePosix,
  ensureStorageLayout,
  removeFileIfExists,
  resolveStoredPath,
  writeFileAtomic,
} from '../config/storage.js';
import { parseDraftData } from './resume-service.js';

export type Db = PrismaClient;

export interface TailoredResumeServiceDeps {
  db: Db;
  storageRoot: string;
  logger: Logger;
  clock: () => Date;
  idFactory: () => string;
  events: EventsHub;
  pdfRunner?: SofficeRunner;
}

type TailoredFormatRequest = 'docx' | 'pdf' | 'both';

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

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function normalizePathForDto(filePath: string | null | undefined): string | undefined {
  if (!filePath) return undefined;
  return filePath;
}

function toTailoredResumeDto(row: any): TailoredResumeDto {
  const id = String(row.id);
  return {
    id,
    jobId: String(row.jobId),
    resumeOriginalId: String(row.resumeOriginalId),
    status: row.status,
    format: row.format ?? 'docx',
    templateId: String(row.templateId),
    templateVersion: String(row.templateVersion),
    planHash: String(row.planHash),
    integrityOk: extractIntegrityOk(row.integrityCheck),
    downloadUrl: `/api/v1/tailored-resumes/${id}/download`,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

function toTailoredResumeDetailDto(row: any): TailoredResumeDetailDto {
  const base = toTailoredResumeDto(row);
  return {
    ...base,
    jobAnalysisId: String(row.jobAnalysisId),
    profileId: String(row.profileId),
    inputsHash: String(row.inputsHash),
    plan: row.plan ?? null,
    integrityCheck: row.integrityCheck ?? null,
    ...(row.filePath ? { fileName: basenamePosix(String(row.filePath)) } : {}),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

function extractIntegrityOk(integrityCheck: unknown): boolean {
  const obj = asObject(integrityCheck);
  if (!obj) return false;
  return obj['ok'] === true;
}

function isAccepted(item: any): boolean {
  return item && item.decision === 'accepted';
}

function mapContact(profile: any, resumeId: string) {
  // Contact is required in review profile; include when accepted (confirmed resume implies accepted).
  if (!profile || profile.decision !== 'accepted') return null;
  const fullName = typeof profile.fullName === 'string' ? profile.fullName.trim() : '';
  const email = typeof profile.email === 'string' ? profile.email.trim() : '';
  const phone =
    typeof profile.phone === 'string' && profile.phone.trim() ? profile.phone.trim() : undefined;
  const location =
    typeof profile.location === 'string' && profile.location.trim()
      ? profile.location.trim()
      : undefined;
  const links = Array.isArray(profile.links)
    ? profile.links
        .filter((l: any) => l && typeof l.url === 'string' && l.url.trim())
        .map((l: any) => ({
          ...(typeof l.label === 'string' && l.label.trim() ? { label: l.label.trim() } : {}),
          url: String(l.url),
        }))
    : [];
  if (!fullName && !email && !phone && !location && links.length === 0) return null;
  return {
    id: `${resumeId}:contact`,
    ...(fullName ? { fullName } : {}),
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(location ? { location } : {}),
    ...(links.length > 0 ? { links } : {}),
  };
}

function mapPartialDate(value: unknown): any {
  const obj = asObject(value);
  if (!obj) return undefined;
  const year = obj['year'];
  const precision = obj['precision'];
  const raw = obj['raw'];
  if (typeof year !== 'number' || typeof precision !== 'string' || typeof raw !== 'string')
    return undefined;
  const out: any = { year, precision, raw };
  if (typeof obj['month'] === 'number') out.month = obj['month'];
  if (typeof obj['day'] === 'number') out.day = obj['day'];
  return out;
}

function mapSummaryVariants(review: any): Array<{ id: string; text: string; isPrimary?: boolean }> {
  const summary = review?.summary;
  if (!summary || !isAccepted(summary)) return [];
  const text = typeof summary.data?.text === 'string' ? summary.data.text.trim() : '';
  if (!text) return [];
  return [{ id: String(summary.id), text, isPrimary: true }];
}

function mapSkills(review: any): Array<{
  id: string;
  name: string;
  nameNormalized?: string;
  canonicalName?: string;
  level?: string;
}> {
  const items = Array.isArray(review?.skills) ? review.skills : [];
  const out: any[] = [];
  for (const item of items) {
    if (!isAccepted(item)) continue;
    const data = item.data ?? {};
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    if (!name) continue;
    const row: any = { id: String(item.id), name };
    if (typeof data.nameNormalized === 'string' && data.nameNormalized.trim())
      row.nameNormalized = data.nameNormalized.trim();
    if (typeof data.canonicalName === 'string' && data.canonicalName.trim())
      row.canonicalName = data.canonicalName.trim();
    if (typeof data.level === 'string' && data.level.trim()) row.level = data.level.trim();
    out.push(row);
  }
  return out;
}

function mapExperiences(review: any): Array<any> {
  const items = Array.isArray(review?.experiences) ? review.experiences : [];
  const out: any[] = [];
  for (const item of items) {
    if (!isAccepted(item)) continue;
    const data = item.data ?? {};
    const company = typeof data.company === 'string' ? data.company.trim() : '';
    const role = typeof data.role === 'string' ? data.role.trim() : '';
    if (!company || !role) continue;
    const row: any = {
      id: String(item.id),
      company,
      role,
      isCurrent: data.isCurrent === true,
      bullets: Array.isArray(data.bullets)
        ? data.bullets
            .filter((b: any) => typeof b === 'string' && b.trim().length > 0)
            .map((b: any) => String(b))
        : [],
      skillsMentioned: Array.isArray(data.skillsMentioned)
        ? data.skillsMentioned
            .filter((s: any) => typeof s === 'string' && s.trim().length > 0)
            .map((s: any) => String(s))
        : [],
    };
    if (typeof data.location === 'string' && data.location.trim())
      row.location = data.location.trim();
    const startDate = mapPartialDate(data.startDate);
    const endDate = mapPartialDate(data.endDate);
    if (startDate) row.startDate = startDate;
    if (endDate) row.endDate = endDate;
    out.push(row);
  }
  return out;
}

function mapEducations(review: any): Array<any> {
  const items = Array.isArray(review?.educations) ? review.educations : [];
  const out: any[] = [];
  for (const item of items) {
    if (!isAccepted(item)) continue;
    const data = item.data ?? {};
    const institution = typeof data.institution === 'string' ? data.institution.trim() : '';
    if (!institution) continue;
    const row: any = { id: String(item.id), institution };
    if (typeof data.degree === 'string' && data.degree.trim()) row.degree = data.degree.trim();
    if (typeof data.fieldOfStudy === 'string' && data.fieldOfStudy.trim())
      row.fieldOfStudy = data.fieldOfStudy.trim();
    const startDate = mapPartialDate(data.startDate);
    const endDate = mapPartialDate(data.endDate);
    if (startDate) row.startDate = startDate;
    if (endDate) row.endDate = endDate;
    out.push(row);
  }
  return out;
}

function mapCertifications(review: any): Array<any> {
  const items = Array.isArray(review?.certifications) ? review.certifications : [];
  const out: any[] = [];
  for (const item of items) {
    if (!isAccepted(item)) continue;
    const data = item.data ?? {};
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    if (!name) continue;
    const row: any = { id: String(item.id), name };
    if (typeof data.issuer === 'string' && data.issuer.trim()) row.issuer = data.issuer.trim();
    if (typeof data.credentialId === 'string' && data.credentialId.trim())
      row.credentialId = data.credentialId.trim();
    const issuedAt = mapPartialDate(data.issuedAt);
    const expiresAt = mapPartialDate(data.expiresAt);
    if (issuedAt) row.issuedAt = issuedAt;
    if (expiresAt) row.expiresAt = expiresAt;
    out.push(row);
  }
  return out;
}

function mapLanguages(review: any): Array<any> {
  const items = Array.isArray(review?.languages) ? review.languages : [];
  const out: any[] = [];
  for (const item of items) {
    if (!isAccepted(item)) continue;
    const data = item.data ?? {};
    const language = typeof data.language === 'string' ? data.language.trim() : '';
    if (!language) continue;
    const row: any = { id: String(item.id), language };
    if (typeof data.languageNormalized === 'string' && data.languageNormalized.trim())
      row.languageNormalized = data.languageNormalized.trim();
    if (typeof data.proficiency === 'string' && data.proficiency.trim())
      row.proficiency = data.proficiency.trim();
    out.push(row);
  }
  return out;
}

function mapProjects(review: any): Array<any> {
  const items = Array.isArray(review?.projects) ? review.projects : [];
  const out: any[] = [];
  for (const item of items) {
    if (!isAccepted(item)) continue;
    const data = item.data ?? {};
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    if (!name) continue;
    const row: any = {
      id: String(item.id),
      name,
      skillsMentioned: Array.isArray(data.skillsMentioned)
        ? data.skillsMentioned
            .filter((s: any) => typeof s === 'string' && s.trim().length > 0)
            .map((s: any) => String(s))
        : [],
    };
    if (typeof data.description === 'string' && data.description.trim())
      row.description = data.description.trim();
    if (typeof data.url === 'string' && data.url.trim()) row.url = data.url.trim();
    const startDate = mapPartialDate(data.startDate);
    const endDate = mapPartialDate(data.endDate);
    if (startDate) row.startDate = startDate;
    if (endDate) row.endDate = endDate;
    out.push(row);
  }
  return out;
}

export function buildCanonicalProfileSnapshotFromDraft(args: {
  profileId: string;
  resumeOriginalId: string;
  draft: ReturnType<typeof parseDraftData>;
}): CanonicalProfileSnapshot {
  const review = args.draft.review as any;
  const contact = mapContact(review.profile, args.resumeOriginalId);
  return {
    profileId: args.profileId,
    resumeOriginalId: args.resumeOriginalId,
    contact,
    summaryVariants: mapSummaryVariants(review),
    skills: mapSkills(review),
    experiences: mapExperiences(review),
    educations: mapEducations(review),
    certifications: mapCertifications(review),
    languages: mapLanguages(review),
    projects: mapProjects(review),
  };
}

function validateMatchJob(match: TailoringMatchInput, jobId: string): void {
  if (match.jobId !== jobId) {
    throw validationError([
      {
        path: 'match.jobId',
        code: 'custom',
        message: 'match.jobId deve ser igual a jobId',
      },
    ]);
  }
}

function normalizeConfig(input: unknown): TailoringConfig {
  const merged = { ...DEFAULT_TAILORING_CONFIG, ...(asObject(input) ?? {}) };
  const parsed = TailoringConfigSchema.safeParse(merged);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({
      path: ['config', ...i.path.map(String)].join('.'),
      code: i.code,
      message: i.message,
    }));
    throw validationError(issues);
  }
  return parsed.data;
}

function buildManualJobAnalysisData(args: {
  jobId: string;
  profileId: string;
  match: TailoringMatchInput;
  snapshot: CanonicalProfileSnapshot;
}) {
  const profileSnapshotHash = sha256Hex(canonicalJson(args.snapshot));
  return {
    jobId: args.jobId,
    profileId: args.profileId,
    score: 0,
    eligibility: 'review' as const,
    breakdown: { total: 0, dimensions: [] } as unknown as Prisma.InputJsonValue,
    requirements: (args.match.requirements ?? []) as unknown as Prisma.InputJsonValue,
    matches: (args.match.matches ?? []) as unknown as Prisma.InputJsonValue,
    blockers: [] as unknown as Prisma.InputJsonValue,
    explanation: 'Manual tailoring match (no matching engine)',
    matcherVersion: 'manual@1.0.0',
    taxonomyVersion: 'manual@1.0.0',
    profileSnapshotHash,
    warnings: ['MANUAL_MATCH_NO_SCORING'] as unknown as Prisma.InputJsonValue,
  };
}

async function ensureManualJobAnalysis(
  db: Db,
  args: {
    jobId: string;
    profileId: string;
    match: TailoringMatchInput;
    snapshot: CanonicalProfileSnapshot;
  },
) {
  const data = buildManualJobAnalysisData(args);
  // Reuse by unique (job_id, matcher_version, profile_snapshot_hash)
  const existing = await db.jobAnalysis.findFirst({
    where: {
      jobId: data.jobId,
      matcherVersion: data.matcherVersion,
      profileSnapshotHash: data.profileSnapshotHash,
    },
  });
  if (existing) return existing;

  try {
    return await db.jobAnalysis.create({ data });
  } catch (err) {
    // Race-safe reuse on unique conflict
    if (err && typeof err === 'object' && (err as { code?: string }).code === 'P2002') {
      const again = await db.jobAnalysis.findFirst({
        where: {
          jobId: data.jobId,
          matcherVersion: data.matcherVersion,
          profileSnapshotHash: data.profileSnapshotHash,
        },
      });
      if (again) return again;
    }
    throw err;
  }
}

function mapTemplateRenderError(err: unknown): AppError {
  if (isAppError(err)) {
    // Preserve already-mapped app errors except generic internal.
    if (
      err.code === ErrorCode.TEMPLATE_NOT_FOUND ||
      err.code === ErrorCode.TAILORING_PLAN_INVALID
    ) {
      return err;
    }
    // Keep core-mapped TEMPLATE_RENDER_FAILED as-is (retryable per spec/defaults).
    if (err.code === ErrorCode.TEMPLATE_RENDER_FAILED) return err;
  }
  return new AppError({
    code: ErrorCode.TEMPLATE_RENDER_FAILED,
    message: 'Falha ao renderizar currículo personalizado',
    statusCode: 500,
    retryable: true,
    details: { reason: 'TEMPLATE_RENDER_FAILED' },
  });
}

function canonicalTailoredDocxPath(id: string): string {
  return path.posix.join('resumes', 'tailored', id, 'resume.docx');
}
function canonicalTailoredPdfPath(id: string): string {
  return path.posix.join('resumes', 'tailored', id, 'resume.pdf');
}

export function createTailoredResumeService(deps: TailoredResumeServiceDeps) {
  const { db, storageRoot, logger, clock, idFactory, events } = deps;
  const pdfRunner = deps.pdfRunner ?? defaultSofficeRunner;

  async function create(
    body: unknown,
  ): Promise<{ dto: TailoredResumeDetailDto; created: boolean }> {
    const parsed = ((): CreateTailoredResumeRequest => {
      // Route should validate, but service is defensive.
      const p = body && typeof body === 'object' ? (body as any) : null;
      if (!p) {
        throw validationError([{ path: '', code: 'custom', message: 'Body inválido' }]);
      }
      // Minimal structural checks; route does full zod.
      return p as CreateTailoredResumeRequest;
    })();

    const resumeOriginalId = String(parsed.resumeOriginalId);
    const jobId = String(parsed.jobId);
    const requestedJobAnalysisId = parsed.jobAnalysisId ? String(parsed.jobAnalysisId) : undefined;
    const match = parsed.match as TailoringMatchInput;
    const template = parsed.template ?? { id: 'classic', version: '1.0.0' };
    const formatRequest: TailoredFormatRequest = (parsed.format ?? 'both') as TailoredFormatRequest;
    const config = normalizeConfig(parsed.config);

    validateMatchJob(match, jobId);

    // Validate template exists early (404 TEMPLATE_NOT_FOUND)
    const templateDescriptor = getTemplateDescriptor(template.id, template.version);

    const profile = await resolveSingleProfile(db);

    const resume = await db.resumeOriginal.findFirst({
      where: { id: resumeOriginalId, profileId: profile.id },
    });
    if (!resume) throw notFound('RESUME_NOT_FOUND', { id: resumeOriginalId });
    if (resume.status !== ResumeOriginalStatus.CONFIRMED) {
      throw conflict('RESUME_NOT_CONFIRMED', { resumeOriginalId, status: resume.status });
    }
    if (resume.parsedData === null || resume.parsedData === undefined) {
      throw conflict('RESUME_NOT_CONFIRMED', { resumeOriginalId, reason: 'DRAFT_MISSING' });
    }

    const job = await db.job.findUnique({ where: { id: jobId } });
    if (!job) throw notFound('JOB_NOT_FOUND', { id: jobId });

    const draft = parseDraftData(resume.parsedData, resumeOriginalId);
    const snapshot = buildCanonicalProfileSnapshotFromDraft({
      profileId: profile.id,
      resumeOriginalId,
      draft,
    });

    let jobAnalysis: any;
    if (requestedJobAnalysisId) {
      jobAnalysis = await db.jobAnalysis.findUnique({ where: { id: requestedJobAnalysisId } });
      if (!jobAnalysis) throw notFound('JOB_ANALYSIS_NOT_FOUND', { id: requestedJobAnalysisId });
      if (String(jobAnalysis.jobId) !== jobId) {
        throw validationError([
          {
            path: 'jobAnalysisId',
            code: 'custom',
            message: 'jobAnalysisId não pertence ao jobId informado',
          },
        ]);
      }
    } else {
      jobAnalysis = await ensureManualJobAnalysis(db, {
        jobId,
        profileId: profile.id,
        match,
        snapshot,
      });
    }

    const planId = idFactory();
    const createdAt = clock().toISOString();

    let plan;
    try {
      plan = buildTailoringPlan({
        planId,
        createdAt,
        profile: snapshot,
        match,
        jobAnalysisId: String(jobAnalysis.id),
        config,
        template,
        jobId,
      });
    } catch (err) {
      if (isAppError(err)) throw err;
      throw mapTemplateRenderError(err);
    }

    let docxBuffer: Buffer;
    try {
      const rendered = await renderTailoredDocx({ plan, profile: snapshot, template });
      docxBuffer = Buffer.from(rendered.buffer);
    } catch (err) {
      if (isAppError(err)) {
        // Preserve known codes; map others
        if (
          err.code === ErrorCode.TEMPLATE_NOT_FOUND ||
          err.code === ErrorCode.TAILORING_PLAN_INVALID
        ) {
          throw err;
        }
      }
      throw mapTemplateRenderError(err);
    }

    const tailoredResumeId = idFactory();
    const integrity = await checkIntegrity({
      tailoredResumeId,
      plan,
      profile: snapshot,
      rendered: { format: 'docx', buffer: docxBuffer },
      template: templateDescriptor,
      checkerVersion: 'integrity@1.0.0',
      checkedAt: clock().toISOString(),
    });

    const docxRelPath = canonicalTailoredDocxPath(tailoredResumeId);
    const pdfRelPath = canonicalTailoredPdfPath(tailoredResumeId);
    const docxAbsPath = resolveStoredPath(docxRelPath, storageRoot);
    const pdfAbsPath = resolveStoredPath(pdfRelPath, storageRoot);

    if (!integrity.ok) {
      // Persist failed (file_path null) - auditable
      try {
        const row = await db.tailoredResume.create({
          data: {
            id: tailoredResumeId,
            resumeOriginalId,
            profileId: profile.id,
            jobId,
            jobAnalysisId: String(jobAnalysis.id),
            templateId: template.id,
            templateVersion: template.version,
            plan: plan as unknown as Prisma.InputJsonValue,
            planHash: plan.planHash,
            inputsHash: plan.inputsHash,
            filePath: null,
            fileHash: null,
            format: 'docx',
            integrityCheck: integrity as unknown as Prisma.InputJsonValue,
            status: TailoredResumeStatus.FAILED,
          },
        });
        events.publish({
          type: 'resume.integrity_failed',
          actor: 'user',
          refs: { jobId, resumeOriginalId, tailoredResumeId },
          payload: { tailoredResumeId, jobId, resumeOriginalId, planHash: plan.planHash },
        });
        return { dto: toTailoredResumeDetailDto(row), created: true };
      } catch (err) {
        if (err && typeof err === 'object' && (err as { code?: string }).code === 'P2002') {
          const existing = await db.tailoredResume.findFirst({
            where: {
              resumeOriginalId,
              jobId,
              templateVersion: template.version,
              planHash: plan.planHash,
            },
          });
          if (existing) return { dto: toTailoredResumeDetailDto(existing), created: false };
        }
        throw err;
      }
    }

    // integrity ok => write DOCX, optionally PDF, then persist validated
    await ensureStorageLayout(storageRoot);
    await writeFileAtomic(docxAbsPath, docxBuffer, 0o600);

    let wrotePdf = false;
    if (formatRequest === 'pdf' || formatRequest === 'both') {
      try {
        await convertDocxToPdf({
          docxBuffer,
          outputDir: path.dirname(pdfAbsPath),
          baseName: 'resume',
          runner: pdfRunner,
        });
        wrotePdf = true;
      } catch (err) {
        await removeFileIfExists(docxAbsPath);
        if (wrotePdf) await removeFileIfExists(pdfAbsPath);
        // PDF conversion failure => TEMPLATE_RENDER_FAILED (never persist validated)
        if (isAppError(err) && err.code === ErrorCode.TEMPLATE_RENDER_FAILED) throw err;
        throw new AppError({
          code: ErrorCode.TEMPLATE_RENDER_FAILED,
          message: 'Falha ao renderizar currículo personalizado',
          statusCode: 500,
          retryable: true,
          details: { reason: 'TEMPLATE_RENDER_FAILED' },
          cause: err,
        });
      }
    }

    const fileHash = createHash('sha256').update(docxBuffer).digest('hex');
    try {
      const row = await db.tailoredResume.create({
        data: {
          id: tailoredResumeId,
          resumeOriginalId,
          profileId: profile.id,
          jobId,
          jobAnalysisId: String(jobAnalysis.id),
          templateId: template.id,
          templateVersion: template.version,
          plan: plan as unknown as Prisma.InputJsonValue,
          planHash: plan.planHash,
          inputsHash: plan.inputsHash,
          filePath: docxRelPath,
          fileHash,
          format: 'docx',
          integrityCheck: integrity as unknown as Prisma.InputJsonValue,
          status: TailoredResumeStatus.VALIDATED,
        },
      });

      events.publish({
        type: 'resume.tailored',
        actor: 'user',
        refs: { jobId, resumeOriginalId, tailoredResumeId },
        payload: {
          tailoredResumeId,
          jobId,
          resumeOriginalId,
          planHash: plan.planHash,
          status: row.status,
        },
      });

      return { dto: toTailoredResumeDetailDto(row), created: true };
    } catch (err) {
      await removeFileIfExists(docxAbsPath);
      if (wrotePdf) await removeFileIfExists(pdfAbsPath);
      if (err && typeof err === 'object' && (err as { code?: string }).code === 'P2002') {
        const existing = await db.tailoredResume.findFirst({
          where: {
            resumeOriginalId,
            jobId,
            templateVersion: template.version,
            planHash: plan.planHash,
          },
        });
        if (existing) return { dto: toTailoredResumeDetailDto(existing), created: false };
      }
      throw err;
    }
  }

  async function list(query: {
    page: number;
    pageSize: number;
    resumeOriginalId?: string;
    jobId?: string;
    status?: string;
  }): Promise<{
    data: TailoredResumeDto[];
    meta: { page: number; pageSize: number; total: number };
  }> {
    const profile = await resolveSingleProfile(db);
    const where: Prisma.TailoredResumeWhereInput = { profileId: profile.id };
    if (query.resumeOriginalId) where.resumeOriginalId = query.resumeOriginalId;
    if (query.jobId) where.jobId = query.jobId;
    if (query.status) where.status = query.status as any;

    const page = query.page;
    const pageSize = query.pageSize;
    const skip = (page - 1) * pageSize;

    const [total, rows] = await Promise.all([
      db.tailoredResume.count({ where }),
      db.tailoredResume.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
      }),
    ]);

    return {
      data: rows.map(toTailoredResumeDto),
      meta: { page, pageSize, total },
    };
  }

  async function getById(id: string): Promise<TailoredResumeDetailDto> {
    const profile = await resolveSingleProfile(db);
    const row = await db.tailoredResume.findFirst({ where: { id, profileId: profile.id } });
    if (!row) throw notFound('TAILORED_RESUME_NOT_FOUND', { id });
    return toTailoredResumeDetailDto(row);
  }

  async function download(
    id: string,
    format: 'docx' | 'pdf',
  ): Promise<{ absPath: string; fileName: string; mimeType: string }> {
    const profile = await resolveSingleProfile(db);
    const row = await db.tailoredResume.findFirst({ where: { id, profileId: profile.id } });
    if (!row) throw notFound('TAILORED_RESUME_NOT_FOUND', { id });

    if (row.status !== TailoredResumeStatus.VALIDATED || !row.filePath) {
      throw conflict('TAILORED_RESUME_NOT_READY', { id, status: row.status });
    }

    const relPath = format === 'pdf' ? canonicalTailoredPdfPath(id) : String(row.filePath);
    const absPath = resolveStoredPath(relPath, storageRoot);

    // Ensure file exists
    try {
      const fs = await import('node:fs/promises');
      await fs.access(absPath);
    } catch {
      throw notFound('TAILORED_RESUME_FILE_NOT_FOUND', { id, format });
    }

    const fileName = `tailored-resume-${id}.${format}`;
    const mimeType =
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    return { absPath, fileName, mimeType };
  }

  return { create, list, getById, download };
}

export type TailoredResumeService = ReturnType<typeof createTailoredResumeService>;
