import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Prisma, PrismaClient } from '@autojob/db';
import {
  AppError,
  ConfigError,
  ErrorCode,
  MAX_DOCX_COMPRESSION_RATIO,
  MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES,
  MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES,
  MAX_DOCX_ENTRIES,
  MAX_RESUME_FILE_BYTES,
  MAX_RESUME_PDF_PAGES,
  RESUME_DRAFT_SCHEMA_VERSION,
  ParsedResumeSchema,
  ResumeDraftDataSchema,
  ResumeReviewPatchRequestSchema,
  ConfirmResumeRequestSchema,
  SECTION_ITEM_DATA_SCHEMAS,
  SECTION_ITEM_INPUT_SCHEMAS,
  SECTION_ITEM_PATCH_SCHEMAS,
  UuidSchema,
  type ParsedResume,
  type PartialDate,
  type ResumeDraftData,
  type ResumeReviewDto,
  type ResumeReviewState,
  type ReviewItem,
  type ReviewOperation,
  type ReviewProfile,
  type SourceRef,
  type ResumeOriginalDto,
  assertSupportedParsedResumeSchemaVersion,
  isAppError,
  tryNormalizeProfileLinkUrl,
} from '@autojob/shared';
import {
  comparisonNormalize,
  extractDocxText,
  extractPdfText,
  normalizeExtractedText,
  parseResume,
} from '@autojob/core';
import { normalizeN5 } from '../lib/text.js';
import { comparePartialDates, toUtcInstant } from '../lib/dates.js';
import {
  basenamePosix,
  canonicalResumeOriginalPath,
  canonicalResumeRawPath,
  resolveStoredPath,
  writeFileAtomic,
  removeFileIfExists,
} from '../config/storage.js';
import { resolveSingleProfile } from './profile.js';
import type { EventsHub } from './events-service.js';
import type { Logger } from 'pino';

export type Db = PrismaClient;

export interface ResumeServiceDeps {
  db: Db;
  storageRoot: string;
  logger: Logger;
  clock: () => Date;
  idFactory: () => string;
  events: EventsHub;
}

export interface UploadFileInput {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function toIso(dt: Date | null | undefined): string | undefined {
  return dt ? dt.toISOString() : undefined;
}

function toResumeOriginalDto(row: any): ResumeOriginalDto {
  return {
    id: row.id,
    status: row.status,
    fileName: basenamePosix(row.filePath),
    mimeType: row.mimeType,
    ...(row.parsedAt ? { parsedAt: row.parsedAt.toISOString() } : {}),
    warningsCount: Array.isArray(row.warnings) ? row.warnings.length : 0,
    createdAt: row.createdAt.toISOString(),
  };
}

export function parseDraftData(raw: unknown, resumeOriginalId: string): ResumeDraftData {
  const parsed = ResumeDraftDataSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'Rascunho de currículo inválido',
      statusCode: 500,
      retryable: false,
      details: { reason: 'DRAFT_INVALID', resumeOriginalId },
    });
  }
  const draft = parsed.data as ResumeDraftData;
  const major = draft.schemaVersion.split('.')[0];
  if (major !== '1') {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'Versão de rascunho não suportada',
      statusCode: 500,
      retryable: false,
      details: { reason: 'DRAFT_SCHEMA_UNSUPPORTED', resumeOriginalId },
    });
  }
  const embeddedMajor = draft.parsedResume.schemaVersion.split('.')[0];
  if (embeddedMajor !== '1') {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'Versão de rascunho não suportada',
      statusCode: 500,
      retryable: false,
      details: { reason: 'DRAFT_SCHEMA_UNSUPPORTED', resumeOriginalId },
    });
  }
  return draft;
}

function toResumeReviewDto(row: any): ResumeReviewDto {
  const dto: ResumeReviewDto = {
    resume: toResumeOriginalDto(row),
    sizeBytes: row.sizeBytes,
    ...(row.parserVersion ? { parserVersion: row.parserVersion } : {}),
    reviewRevision: row.reviewRevision ?? 0,
  };
  if (row.parsedData !== null && row.parsedData !== undefined) {
    const draft = parseDraftData(row.parsedData, row.id);
    dto.parsedResume = draft.parsedResume;
    dto.review = draft.review;
  }
  if (
    row.error &&
    isRecord(row.error) &&
    typeof row.error.code === 'string' &&
    typeof row.error.message === 'string'
  ) {
    dto.error = { code: row.error.code, message: row.error.message };
  }
  return dto;
}

function makeIssue(path: string, message: string) {
  return { path, code: 'custom', message };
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

function conflict(reason: string, details: Record<string, unknown> = {}): AppError {
  return new AppError({
    code: ErrorCode.CONFLICT,
    message: 'Conflito',
    statusCode: 409,
    retryable: false,
    details: { reason, ...details },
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

function detectExtFromName(name: string): 'pdf' | 'docx' | null {
  const lower = name.toLowerCase().trim();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  return null;
}

function hasPdfMagic(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString('utf8') === '%PDF-';
}

function hasZipMagic(buf: Buffer): boolean {
  return (
    buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
  );
}

function readUInt16LE(buf: Buffer, off: number): number {
  if (off + 2 > buf.length) throw new Error('zip oob');
  return buf.readUInt16LE(off);
}
function readUInt32LE(buf: Buffer, off: number): number {
  if (off + 4 > buf.length) throw new Error('zip oob');
  return buf.readUInt32LE(off);
}

function inspectDocxZip(
  buf: Buffer,
): { ok: true } | { ok: false; reason: 'DOCX_INVALID' | 'DOCX_LIMIT_EXCEEDED' } {
  try {
    return inspectDocxZipUnsafe(buf);
  } catch {
    return { ok: false, reason: 'DOCX_INVALID' };
  }
}

function inspectDocxZipUnsafe(
  buf: Buffer,
): { ok: true } | { ok: false; reason: 'DOCX_INVALID' | 'DOCX_LIMIT_EXCEEDED' } {
  // Must be ZIP and contain word/document.xml. Inspect central directory only.
  if (!hasZipMagic(buf)) return { ok: false, reason: 'DOCX_INVALID' };
  // Find End of Central Directory record (EOCD) by scanning backwards (max comment 65535)
  const maxScan = Math.max(0, buf.length - 65557);
  let eocdOff = -1;
  for (let i = buf.length - 22; i >= maxScan; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) {
      // basic EOCD signature
      const commentLen = readUInt16LE(buf, i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOff = i;
        break;
      }
      // accept even if comment length doesn't match perfectly; keep last plausible
      if (eocdOff === -1) eocdOff = i;
    }
  }
  if (eocdOff === -1) return { ok: false, reason: 'DOCX_INVALID' };

  const diskNo = readUInt16LE(buf, eocdOff + 4);
  const diskCd = readUInt16LE(buf, eocdOff + 6);
  const entriesThisDisk = readUInt16LE(buf, eocdOff + 8);
  const totalEntries = readUInt16LE(buf, eocdOff + 10);
  const cdSize = readUInt32LE(buf, eocdOff + 12);
  const cdOffset = readUInt32LE(buf, eocdOff + 16);

  // ZIP64 markers
  if (
    diskNo === 0xffff ||
    diskCd === 0xffff ||
    entriesThisDisk === 0xffff ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
  }
  // Look for ZIP64 EOCD locator
  for (let i = eocdOff - 20; i >= Math.max(0, eocdOff - 200); i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x06 && buf[i + 3] === 0x07) {
      return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
    }
  }

  if (totalEntries > MAX_DOCX_ENTRIES) {
    return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
  }
  if (cdOffset + cdSize > buf.length) {
    // Some malformed zips; try to be conservative
    // but allow if within buffer
  }

  let offset = cdOffset;
  let seen = 0;
  let totalUncompressed = 0;
  let hasDocumentXml = false;

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > buf.length) return { ok: false, reason: 'DOCX_INVALID' };
    const sig = readUInt32LE(buf, offset);
    if (sig !== 0x02014b50) return { ok: false, reason: 'DOCX_INVALID' };
    const compression = readUInt16LE(buf, offset + 10);
    const compressedSize = readUInt32LE(buf, offset + 20);
    const uncompressedSize = readUInt32LE(buf, offset + 24);
    const nameLen = readUInt16LE(buf, offset + 28);
    const extraLen = readUInt16LE(buf, offset + 30);
    const commentLen = readUInt16LE(buf, offset + 32);
    const localHeaderOff = readUInt32LE(buf, offset + 42);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.length) return { ok: false, reason: 'DOCX_INVALID' };
    const name = buf.subarray(nameStart, nameEnd).toString('utf8');
    if (name === 'word/document.xml') hasDocumentXml = true;

    // ZIP64 extra field detection / sentinel values
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOff === 0xffffffff
    ) {
      return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
    }
    // scan extra for zip64 tag 0x0001
    const extraStart = nameEnd;
    const extraEnd = extraStart + extraLen;
    if (extraEnd > buf.length) return { ok: false, reason: 'DOCX_INVALID' };
    let p = extraStart;
    while (p + 4 <= extraEnd) {
      const headerId = readUInt16LE(buf, p);
      const dataSize = readUInt16LE(buf, p + 2);
      if (headerId === 0x0001) {
        return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
      }
      p += 4 + dataSize;
    }

    if (compressedSize === 0 && uncompressedSize > 0) {
      return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
    }
    if (uncompressedSize > MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES) {
      return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES) {
      return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
    }
    if (compressedSize > 0 && uncompressedSize > compressedSize * MAX_DOCX_COMPRESSION_RATIO) {
      return { ok: false, reason: 'DOCX_LIMIT_EXCEEDED' };
    }
    // suspicious compression method? allow deflate(8)/stored(0)
    if (compression !== 0 && compression !== 8) {
      // not strictly forbidden by spec, but keep safe; allow other common methods? no, reject as invalid
      // actually spec doesn't list this; better allow.
    }

    seen++;
    offset = extraEnd + commentLen;
  }

  if (seen !== totalEntries) return { ok: false, reason: 'DOCX_INVALID' };
  if (!hasDocumentXml) return { ok: false, reason: 'DOCX_INVALID' };
  return { ok: true };
}

function mapExtractionError(err: unknown, kind: 'pdf' | 'docx'): AppError {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (kind === 'pdf') {
    if (name === 'PasswordException' || /senha|password|encrypted/i.test(msg)) {
      return new AppError({
        code: ErrorCode.RESUME_PARSE_FAILED,
        message: 'Falha ao processar o currículo',
        statusCode: 422,
        retryable: false,
        details: { reason: 'PDF_ENCRYPTED' },
      });
    }
    if (/limite de páginas|page limit|excede/i.test(msg) && /página|page/i.test(msg)) {
      return new AppError({
        code: ErrorCode.RESUME_PARSE_FAILED,
        message: 'Falha ao processar o currículo',
        statusCode: 422,
        retryable: false,
        details: { reason: 'PDF_TOO_MANY_PAGES' },
      });
    }
    if (/inválid|invalid|corromp|malform|não é um pdf|abrir pdf/i.test(msg)) {
      return new AppError({
        code: ErrorCode.RESUME_PARSE_FAILED,
        message: 'Falha ao processar o currículo',
        statusCode: 422,
        retryable: false,
        details: { reason: 'PDF_INVALID' },
      });
    }
    return new AppError({
      code: ErrorCode.RESUME_PARSE_FAILED,
      message: 'Falha ao processar o currículo',
      statusCode: 422,
      retryable: false,
      details: { reason: 'PDF_INVALID' },
    });
  }
  // docx
  if (/corromp|inválid|invalid|zip|abrir docx|falha ao abrir docx/i.test(msg)) {
    return new AppError({
      code: ErrorCode.RESUME_PARSE_FAILED,
      message: 'Falha ao processar o currículo',
      statusCode: 422,
      retryable: false,
      details: { reason: 'DOCX_INVALID' },
    });
  }
  return new AppError({
    code: ErrorCode.RESUME_PARSE_FAILED,
    message: 'Falha ao processar o currículo',
    statusCode: 422,
    retryable: false,
    details: { reason: 'DOCX_INVALID' },
  });
}

function asStringOrEmpty(v: unknown): string {
  return typeof v === 'string' ? normalizeN5(v) : '';
}
function asOptionalString(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const n = normalizeN5(v);
  return n ? n : undefined;
}

function buildInitialDraft(parsed: ParsedResume, idFactory: () => string): ResumeDraftData {
  const contact = parsed.contact;
  const fullName = asStringOrEmpty(contact.fullName);
  const email = asStringOrEmpty(contact.email);
  const phone = asOptionalString(contact.phone);
  const location = asOptionalString(contact.location);

  const links: { label?: string; url: string }[] = [];
  for (const l of contact.links ?? []) {
    const normalized = tryNormalizeProfileLinkUrl(l.url);
    if (normalized) {
      const label = l.label ? normalizeN5(l.label) : undefined;
      links.push({ ...(label ? { label } : {}), url: normalized });
    }
  }

  const contactWarnings = (parsed.warnings ?? []).some((w) => w.section === 'contact');
  const contactLowConfidence = (contact.refs ?? []).some((r) => r.confidence === 'low');
  const profileNeedsReview =
    contactLowConfidence || contactWarnings || fullName === '' || email === '';

  const profile: ReviewProfile = {
    fullName,
    email,
    ...(phone ? { phone } : {}),
    ...(location ? { location } : {}),
    links,
    editedByUser: false,
    needsReview: profileNeedsReview,
    decision: profileNeedsReview ? 'pending' : 'accepted',
  };

  const mkItem = <T extends Record<string, unknown>>(
    data: T,
    sourceRefs: SourceRef[],
    needsReviewFlag: boolean | undefined,
  ): ReviewItem<any> => {
    const needsReview =
      needsReviewFlag === true || (sourceRefs ?? []).some((r) => r.confidence === 'low');
    return {
      id: idFactory(),
      data,
      sourceRefs: Array.isArray(sourceRefs) ? sourceRefs : [],
      origin: 'parsed',
      editedByUser: false,
      needsReview,
      decision: needsReview ? 'pending' : 'accepted',
    };
  };

  const summary = parsed.summary
    ? mkItem(
        { text: normalizeN5(parsed.summary.text) },
        [parsed.summary.ref],
        parsed.summary.ref?.confidence === 'low',
      )
    : undefined;

  const skills = (parsed.skills ?? []).map((s) => {
    const { refs, needsReview: nr, ...rest } = s as any;
    const data: any = { ...rest, name: normalizeN5(String(s.name ?? '')) };
    if (data.nameNormalized) data.nameNormalized = normalizeN5(String(data.nameNormalized));
    if (data.canonicalName) data.canonicalName = normalizeN5(String(data.canonicalName));
    return mkItem(data, refs ?? [], nr);
  });

  const experiences = (parsed.experiences ?? []).map((e) => {
    const { refs, needsReview: nr, ...rest } = e as any;
    const data: any = { ...rest };
    data.company = normalizeN5(String(e.company ?? ''));
    data.role = normalizeN5(String(e.role ?? ''));
    if (typeof data.location === 'string') data.location = normalizeN5(data.location);
    if (Array.isArray(data.bullets))
      data.bullets = data.bullets.map((b: any) => normalizeN5(String(b))).filter(Boolean);
    else data.bullets = [];
    if (Array.isArray(data.skillsMentioned))
      data.skillsMentioned = data.skillsMentioned
        .map((s: any) => normalizeN5(String(s)))
        .filter(Boolean);
    else data.skillsMentioned = [];
    data.isCurrent = !!data.isCurrent;
    return mkItem(data, refs ?? [], nr);
  });

  const educations = (parsed.educations ?? []).map((e) => {
    const { refs, needsReview: nr, ...rest } = e as any;
    const data: any = { ...rest };
    data.institution = normalizeN5(String(e.institution ?? ''));
    if (typeof data.degree === 'string') data.degree = normalizeN5(data.degree);
    if (typeof data.fieldOfStudy === 'string') data.fieldOfStudy = normalizeN5(data.fieldOfStudy);
    // never include location (B4)
    delete data.location;
    return mkItem(data, refs ?? [], nr);
  });

  const certifications = (parsed.certifications ?? []).map((c) => {
    const { refs, needsReview: nr, ...rest } = c as any;
    const data: any = { ...rest };
    data.name = normalizeN5(String(c.name ?? ''));
    if (typeof data.issuer === 'string') data.issuer = normalizeN5(data.issuer);
    if (typeof data.credentialId === 'string') data.credentialId = normalizeN5(data.credentialId);
    return mkItem(data, refs ?? [], nr);
  });

  const languages = (parsed.languages ?? []).map((l) => {
    const { refs, needsReview: nr, ...rest } = l as any;
    const data: any = { ...rest };
    data.language = normalizeN5(String(l.language ?? ''));
    if (data.languageNormalized)
      data.languageNormalized = normalizeN5(String(data.languageNormalized));
    return mkItem(data, refs ?? [], nr);
  });

  const projects = (parsed.projects ?? []).map((p) => {
    const { refs, needsReview: nr, ...rest } = p as any;
    const data: any = { ...rest };
    data.name = normalizeN5(String(p.name ?? ''));
    if (typeof data.description === 'string') data.description = normalizeN5(data.description);
    if (typeof data.url === 'string') data.url = normalizeN5(data.url);
    if (Array.isArray(data.skillsMentioned))
      data.skillsMentioned = data.skillsMentioned
        .map((s: any) => normalizeN5(String(s)))
        .filter(Boolean);
    else data.skillsMentioned = [];
    return mkItem(data, refs ?? [], nr);
  });

  const review: ResumeReviewState = {
    profile,
    ...(summary ? { summary } : {}),
    skills,
    experiences,
    educations,
    certifications,
    languages,
    projects,
    warningsAcknowledged: false,
  };

  return {
    schemaVersion: RESUME_DRAFT_SCHEMA_VERSION,
    parsedResume: parsed,
    review,
  };
}

function normalizePathForDto(p: string): string {
  return p.replace(/\\/g, '/');
}

function ensureSupportedMimeAndExt(file: UploadFileInput): {
  ext: 'pdf' | 'docx';
  mime:
    'application/pdf' | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
} {
  const ext = detectExtFromName(file.originalname ?? '');
  if (!ext) {
    throw new AppError({
      code: ErrorCode.RESUME_UNSUPPORTED_FORMAT,
      message: 'Formato de currículo não suportado',
      statusCode: 415,
      retryable: false,
      details: { reason: 'EXTENSION' },
    });
  }
  const expectedMime =
    ext === 'pdf'
      ? ('application/pdf' as const)
      : ('application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const);
  if (file.mimetype !== expectedMime) {
    throw new AppError({
      code: ErrorCode.RESUME_UNSUPPORTED_FORMAT,
      message: 'Formato de currículo não suportado',
      statusCode: 415,
      retryable: false,
      details: { reason: 'MIME' },
    });
  }
  return { ext, mime: expectedMime };
}

function ensureMagicBytes(buf: Buffer, ext: 'pdf' | 'docx'): void {
  if (ext === 'pdf') {
    if (!hasPdfMagic(buf)) {
      throw new AppError({
        code: ErrorCode.RESUME_UNSUPPORTED_FORMAT,
        message: 'Formato de currículo não suportado',
        statusCode: 415,
        retryable: false,
        details: { reason: 'MAGIC_BYTES' },
      });
    }
    return;
  }
  const zipCheck = inspectDocxZip(buf);
  if (!zipCheck.ok) {
    if (zipCheck.reason === 'DOCX_INVALID') {
      throw new AppError({
        code: ErrorCode.RESUME_UNSUPPORTED_FORMAT,
        message: 'Formato de currículo não suportado',
        statusCode: 415,
        retryable: false,
        details: { reason: 'MAGIC_BYTES' },
      });
    }
    // limit exceeded during magic/structure inspection => parse failed per spec §4.4
    throw new AppError({
      code: ErrorCode.RESUME_PARSE_FAILED,
      message: 'Falha ao processar o currículo',
      statusCode: 422,
      retryable: false,
      details: { reason: 'DOCX_LIMIT_EXCEEDED' },
    });
  }
}

export function createResumeService(deps: ResumeServiceDeps) {
  const { db, storageRoot, logger, clock, idFactory, events } = deps;

  async function getRowByIdForProfile(resumeId: string, profileId: string) {
    return db.resumeOriginal.findFirst({ where: { id: resumeId, profileId } });
  }

  async function list(page: number, pageSize: number) {
    const profile = await resolveSingleProfile(db);
    const [total, rows] = await Promise.all([
      db.resumeOriginal.count({ where: { profileId: profile.id } }),
      db.resumeOriginal.findMany({
        where: { profileId: profile.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      data: rows.map((r) => toResumeOriginalDto(r)),
      meta: { page, pageSize, total },
    };
  }

  async function getCurrent(): Promise<ResumeReviewDto> {
    const profile = await resolveSingleProfile(db);
    const row = await db.resumeOriginal.findFirst({
      where: { profileId: profile.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (!row) throw notFound('NO_RESUME');
    return toResumeReviewDto(row);
  }

  async function getById(id: string): Promise<ResumeReviewDto> {
    const parsedId = UuidSchema.safeParse(id);
    if (!parsedId.success) {
      throw zodValidationErrorLike('id', 'Invalid uuid');
    }
    const profile = await resolveSingleProfile(db);
    const row = await getRowByIdForProfile(id, profile.id);
    if (!row) throw notFound('RESUME_NOT_FOUND', { id });
    return toResumeReviewDto(row);
  }

  function zodValidationErrorLike(pathStr: string, message: string): AppError {
    return new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Dados inválidos',
      statusCode: 400,
      retryable: false,
      details: { issues: [{ path: pathStr, code: 'invalid_string', message }] },
    });
  }

  async function upload(
    file: UploadFileInput,
  ): Promise<{ dto: ResumeReviewDto; location: string }> {
    if (!file) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Arquivo é obrigatório',
        statusCode: 400,
        retryable: false,
        details: { reason: 'FILE_REQUIRED' },
      });
    }
    if (!file.buffer || file.size === 0 || file.buffer.length === 0) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Arquivo vazio',
        statusCode: 400,
        retryable: false,
        details: { reason: 'EMPTY_FILE' },
      });
    }
    if (file.buffer.length > MAX_RESUME_FILE_BYTES) {
      throw new AppError({
        code: ErrorCode.RESUME_FILE_TOO_LARGE,
        message: 'Arquivo de currículo excede o tamanho máximo',
        statusCode: 413,
        retryable: false,
        details: { maxBytes: MAX_RESUME_FILE_BYTES },
      });
    }

    const { ext, mime } = ensureSupportedMimeAndExt(file);
    ensureMagicBytes(file.buffer, ext);

    const hash = sha256Hex(file.buffer);

    const profile = await resolveSingleProfile(db);
    const existing = await db.resumeOriginal.findUnique({ where: { fileHash: hash } });
    if (existing) {
      throw conflict('RESUME_DUPLICATE', { existingResumeOriginalId: existing.id });
    }

    const resumeId = idFactory();
    const filePath = canonicalResumeOriginalPath(resumeId, ext);
    const rawPath = canonicalResumeRawPath(resumeId);

    // Extraction/parse (synchronous). No files written yet.
    let extractedText: string;
    let pageCount: number | undefined;
    try {
      if (ext === 'pdf') {
        const pdf = await extractPdfText(new Uint8Array(file.buffer), {
          maxPdfPages: MAX_RESUME_PDF_PAGES,
        });
        extractedText = pdf.text;
        pageCount = pdf.pageCount;
      } else {
        // guard was already checked (inspectDocxZip)
        const docx = await extractDocxText(new Uint8Array(file.buffer));
        extractedText = docx.text;
      }
    } catch (err) {
      const mapped = isAppErrorSafe(err) ? (err as AppError) : mapExtractionError(err, ext);
      // normalize to expected code
      const failure =
        mapped.code === ErrorCode.RESUME_PARSE_FAILED ? mapped : mapExtractionError(err, ext);
      // emit parse failed event (no persisted row)
      events.publish({
        type: 'resume.parse_failed',
        actor: 'user',
        refs: {},
        payload: {
          code: failure.code === ErrorCode.RESUME_EMPTY ? 'RESUME_EMPTY' : 'RESUME_PARSE_FAILED',
        },
      });
      throw failure;
    }

    const normalizedText = normalizeExtractedText(extractedText ?? '');
    if (!normalizedText || normalizedText.trim().length === 0) {
      events.publish({
        type: 'resume.parse_failed',
        actor: 'user',
        refs: {},
        payload: { code: 'RESUME_EMPTY' },
      });
      throw new AppError({
        code: ErrorCode.RESUME_EMPTY,
        message: 'Nenhum conteúdo extraído do currículo',
        statusCode: 422,
        retryable: false,
        details: { reason: 'NO_TEXT' },
      });
    }

    let parsed: ParsedResume;
    try {
      parsed = parseResume(
        {
          text: normalizedText,
          sourceFile: {
            path: filePath,
            hash,
            mimeType: mime,
            sizeBytes: file.buffer.byteLength,
          },
          resumeOriginalId: resumeId,
          ...(pageCount !== undefined ? { pageCount } : {}),
        },
        { normalizeInput: false },
      );
    } catch (err) {
      const appErr = isAppErrorSafe(err) ? (err as AppError) : null;
      if (appErr && appErr.code === ErrorCode.RESUME_EMPTY) {
        events.publish({
          type: 'resume.parse_failed',
          actor: 'user',
          refs: {},
          payload: { code: 'RESUME_EMPTY' },
        });
        throw new AppError({
          code: ErrorCode.RESUME_EMPTY,
          message: 'Nenhum conteúdo extraído do currículo',
          statusCode: 422,
          retryable: false,
          details: { reason: 'NO_TEXT' },
        });
      }
      events.publish({
        type: 'resume.parse_failed',
        actor: 'user',
        refs: {},
        payload: { code: 'RESUME_PARSE_FAILED' },
      });
      throw new AppError({
        code: ErrorCode.RESUME_PARSE_FAILED,
        message: 'Falha ao processar o currículo',
        statusCode: 422,
        retryable: false,
        details: { reason: 'PARSER_FAILED' },
      });
    }

    // Validate schema version contract (value in memory => VALIDATION_ERROR on unsupported major)
    assertSupportedParsedResumeSchemaVersion(parsed.schemaVersion);

    // Validate parsed resume shape (spec §4.4): fail closed without logging content.
    const parsedShape = ParsedResumeSchema.safeParse(parsed);
    if (!parsedShape.success) {
      logger.error(
        {
          resumeOriginalId: resumeId,
          code: 'PARSED_RESUME_SHAPE_INVALID',
          issueCount: parsedShape.error.issues.length,
          issueCodes: Array.from(new Set(parsedShape.error.issues.map((i) => i.code))).slice(0, 10),
        },
        'Invalid parsed resume shape',
      );
      throw new AppError({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'Erro interno',
        statusCode: 500,
        retryable: false,
        details: { reason: 'PARSED_RESUME_SHAPE_INVALID' },
      });
    }

    const draft = buildInitialDraft(parsed, idFactory);

    // Persist files
    const originalAbs = resolveStoredPath(filePath, storageRoot);
    const rawAbs = resolveStoredPath(rawPath, storageRoot);
    await writeFileAtomic(originalAbs, new Uint8Array(file.buffer), 0o600);
    try {
      await writeFileAtomic(rawAbs, normalizedText, 0o600);
    } catch (err) {
      await removeFileIfExists(originalAbs);
      throw err;
    }

    const status = parsed.needsReview ? 'needs_review' : 'parsed';
    let row;
    try {
      row = await db.resumeOriginal.create({
        data: {
          id: resumeId,
          profileId: profile.id,
          filePath,
          fileHash: hash,
          mimeType: mime,
          sizeBytes: file.buffer.byteLength,
          parserVersion: parsed.parserVersion,
          parsedAt: new Date(parsed.parsedAt),
          rawTextPath: rawPath,
          status: status as any,
          warnings: parsed.warnings as any,
          error: null as any,
          parsedData: draft as any,
          reviewRevision: 0,
        },
      });
    } catch (err) {
      await removeFileIfExists(originalAbs);
      await removeFileIfExists(rawAbs);
      if (isPrismaUniqueError(err, 'file_hash') || isPrismaUniqueError(err)) {
        const existingRow = await db.resumeOriginal.findUnique({ where: { fileHash: hash } });
        if (existingRow) {
          throw conflict('RESUME_DUPLICATE', { existingResumeOriginalId: existingRow.id });
        }
      }
      throw err;
    }

    const dto = toResumeReviewDto(row);
    // SSE resume.imported
    events.publish({
      type: 'resume.imported',
      actor: 'user',
      refs: { resumeOriginalId: row.id },
      payload: { fileName: basenamePosix(filePath), status },
    });

    return { dto, location: `/api/v1/resumes/${row.id}` };
  }

  function isAppErrorSafe(err: unknown): err is AppError {
    return isAppError(err);
  }

  function isPrismaUniqueError(err: unknown, field?: string): boolean {
    if (!err || typeof err !== 'object') return false;
    const anyErr = err as { code?: string; meta?: { target?: unknown } };
    if (anyErr.code !== 'P2002') return false;
    if (!field) return true;
    const target = anyErr.meta?.target;
    if (Array.isArray(target)) return target.includes(field);
    if (typeof target === 'string') return target.includes(field);
    return false;
  }

  function deepClone<T>(v: T): T {
    return JSON.parse(JSON.stringify(v)) as T;
  }

  function deepEqual(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function normalizePartialDateForStorage(v: any): any {
    // if it's a PartialDate-like object, ensure raw present (normalizePartialDate handles)
    if (v === null || v === undefined) return v;
    if (typeof v !== 'object') return v;
    const out = { ...v };
    if (typeof out.raw !== 'string' || !out.raw.trim()) {
      const precision = out.precision;
      const y = out.year;
      const m = out.month;
      const d = out.day;
      if (precision === 'day' && y && m && d)
        out.raw = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      else if (precision === 'month' && y && m)
        out.raw = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
      else if (precision === 'year' && y) out.raw = `${String(y).padStart(4, '0')}`;
    } else {
      out.raw = String(out.raw).trim();
    }
    return out;
  }

  function normalizeDateFieldsInData(data: any, fields: string[]): void {
    for (const f of fields) {
      if (data[f] && typeof data[f] === 'object') {
        data[f] = normalizePartialDateForStorage(data[f]);
      }
    }
  }

  function validateDateCoherence(section: string, data: any, pathPrefix: string): void {
    // isCurrent/endDate rule for experiences
    if (section === 'experiences') {
      if (data.isCurrent === true && data.endDate != null) {
        throw validationError([
          makeIssue(`${pathPrefix}.endDate`, 'isCurrent=true não pode ter endDate'),
        ]);
      }
      if (data.startDate && data.endDate) {
        if (comparePartialDates(data.endDate as PartialDate, data.startDate as PartialDate) < 0) {
          throw validationError([
            makeIssue(`${pathPrefix}.endDate`, 'endDate deve ser >= startDate'),
          ]);
        }
      }
    }
    if (section === 'educations' || section === 'projects') {
      if (data.startDate && data.endDate) {
        if (comparePartialDates(data.endDate as PartialDate, data.startDate as PartialDate) < 0) {
          throw validationError([
            makeIssue(`${pathPrefix}.endDate`, 'endDate deve ser >= startDate'),
          ]);
        }
      }
    }
    if (section === 'certifications') {
      if (data.issuedAt && data.expiresAt) {
        if (comparePartialDates(data.expiresAt as PartialDate, data.issuedAt as PartialDate) < 0) {
          throw validationError([
            makeIssue(`${pathPrefix}.expiresAt`, 'expiresAt deve ser >= issuedAt'),
          ]);
        }
      }
    }
  }

  function dateFieldsForSection(section: string): string[] {
    switch (section) {
      case 'experiences':
        return ['startDate', 'endDate'];
      case 'educations':
        return ['startDate', 'endDate'];
      case 'certifications':
        return ['issuedAt', 'expiresAt'];
      case 'projects':
        return ['startDate', 'endDate'];
      default:
        return [];
    }
  }

  function recalcDerived(section: string, data: any): void {
    if (section === 'skills' && typeof data.name === 'string') {
      data.nameNormalized = comparisonNormalize(normalizeN5(data.name));
    }
    if (section === 'languages' && typeof data.language === 'string') {
      data.languageNormalized = comparisonNormalize(normalizeN5(data.language));
    }
  }

  function getSectionArray(review: ResumeReviewState, section: string): any[] | null {
    switch (section) {
      case 'skills':
        return review.skills as any;
      case 'experiences':
        return review.experiences as any;
      case 'educations':
        return review.educations as any;
      case 'certifications':
        return review.certifications as any;
      case 'languages':
        return review.languages as any;
      case 'projects':
        return review.projects as any;
      default:
        return null;
    }
  }

  function getSectionItemDataSchema(section: string) {
    return (SECTION_ITEM_DATA_SCHEMAS as any)[section];
  }
  function getSectionPatchSchema(section: string) {
    return (SECTION_ITEM_PATCH_SCHEMAS as any)[section];
  }
  function getSectionInputSchema(section: string) {
    return (SECTION_ITEM_INPUT_SCHEMAS as any)[section];
  }

  function applyProfilePatch(profile: ReviewProfile, patch: any): void {
    const before = deepClone(profile);
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'links') {
        if (value === null) {
          profile.links = [];
        } else if (Array.isArray(value)) {
          // value already normalized by schema transform
          profile.links = value.map((l: any) => {
            const out: any = { url: String(l.url) };
            if (typeof l.label === 'string' && l.label.trim()) out.label = l.label.trim();
            return out;
          });
        }
        continue;
      }
      if (key === 'fullName' || key === 'email') {
        (profile as any)[key] = typeof value === 'string' ? value.trim() : value;
        continue;
      }
      // optional strings: null or '' => remove
      if (value === null || (typeof value === 'string' && value.trim() === '')) {
        delete (profile as any)[key];
      } else if (typeof value === 'string') {
        (profile as any)[key] = value.trim();
      } else {
        (profile as any)[key] = value;
      }
    }
    // normalize required fields
    profile.fullName = typeof profile.fullName === 'string' ? profile.fullName.trim() : '';
    profile.email = typeof profile.email === 'string' ? profile.email.trim() : '';

    if (!deepEqual(before, profile)) {
      profile.editedByUser = true;
    }
  }

  function sanitizePatchForMerge(patch: any): any {
    const out: any = {};
    for (const [k, v] of Object.entries(patch ?? {})) {
      out[k] = v;
    }
    return out;
  }

  function applyItemPatch(
    section: string,
    item: ReviewItem<any>,
    patch: any,
    opIndex: number,
  ): void {
    const beforeData = deepClone(item.data);
    const p = sanitizePatchForMerge(patch);
    for (const [key, value] of Object.entries(p)) {
      // dates are atomic: null removes, object replaces
      if (dateFieldsForSection(section).includes(key)) {
        if (value === null) {
          delete item.data[key];
        } else {
          item.data[key] = normalizePartialDateForStorage(value);
        }
        continue;
      }
      if (key === 'skillsMentioned' || key === 'bullets') {
        if (value === null) {
          item.data[key] = [];
        } else if (Array.isArray(value)) {
          item.data[key] = value.map((x: any) => (typeof x === 'string' ? normalizeN5(x) : x));
        } else {
          item.data[key] = value;
        }
        continue;
      }
      // optional string fields
      if (value === null || (typeof value === 'string' && value.trim() === '')) {
        // for required strings (company/role/institution/name/language/text) empty string should have been rejected by schema,
        // but schema enforces min(1) so '' won't pass; null also not allowed for required. So only optional get here.
        delete item.data[key];
      } else if (typeof value === 'string') {
        item.data[key] = normalizeN5(value);
      } else {
        item.data[key] = value;
      }
    }

    recalcDerived(section, item.data);

    // validate resulting data
    const dataSchema = getSectionItemDataSchema(section);
    const parsed = dataSchema.safeParse(item.data);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i: any) => ({
        path: `operations[${opIndex}].patch.${i.path.join('.')}`,
        code: i.code,
        message: i.message,
      }));
      throw validationError(issues);
    }
    item.data = parsed.data;

    validateDateCoherence(section, item.data, `operations[${opIndex}].patch`);

    if (!deepEqual(beforeData, item.data)) {
      item.editedByUser = true;
    }
  }

  function applyOperation(
    review: ResumeReviewState,
    op: any,
    opIndex: number,
    idFactory: () => string,
  ): void {
    switch (op.op) {
      case 'update-profile': {
        // patch already validated by ReviewOperationSchema; apply
        applyProfilePatch(review.profile, op.patch ?? {});
        return;
      }
      case 'decide-profile': {
        review.profile.decision = 'accepted';
        return;
      }
      case 'acknowledge-warnings': {
        review.warningsAcknowledged = true;
        return;
      }
      case 'update-item': {
        const section = op.section as string;
        const itemId = op.itemId as string;
        const patchSchema = getSectionPatchSchema(section);
        if (!patchSchema)
          throw validationError([makeIssue(`operations[${opIndex}].section`, 'Seção inválida')]);
        const patchParsed = patchSchema.safeParse(op.patch ?? {});
        if (!patchParsed.success) {
          const issues = patchParsed.error.issues.map((i: any) => ({
            path: `operations[${opIndex}].patch${i.path.length ? '.' + i.path.join('.') : ''}`,
            code: i.code,
            message: i.message,
          }));
          throw validationError(issues);
        }
        if (section === 'summary') {
          if (!review.summary || review.summary.id !== itemId) {
            throw notFound('REVIEW_ITEM_NOT_FOUND', { section, itemId });
          }
          applyItemPatch(section, review.summary, patchParsed.data, opIndex);
          return;
        }
        const arr = getSectionArray(review, section);
        if (!arr)
          throw validationError([makeIssue(`operations[${opIndex}].section`, 'Seção inválida')]);
        const item = arr.find((it: any) => it.id === itemId);
        if (!item) throw notFound('REVIEW_ITEM_NOT_FOUND', { section, itemId });
        applyItemPatch(section, item, patchParsed.data, opIndex);
        return;
      }
      case 'decide-item': {
        const section = op.section as string;
        const itemId = op.itemId as string;
        const decision = op.decision as 'accepted' | 'rejected';
        if (section === 'summary') {
          if (!review.summary || review.summary.id !== itemId)
            throw notFound('REVIEW_ITEM_NOT_FOUND', { section, itemId });
          review.summary.decision = decision;
          return;
        }
        const arr = getSectionArray(review, section);
        if (!arr)
          throw validationError([makeIssue(`operations[${opIndex}].section`, 'Seção inválida')]);
        const item = arr.find((it: any) => it.id === itemId);
        if (!item) throw notFound('REVIEW_ITEM_NOT_FOUND', { section, itemId });
        item.decision = decision;
        return;
      }
      case 'add-item': {
        const section = op.section as string;
        const inputSchema = getSectionInputSchema(section);
        if (!inputSchema)
          throw validationError([makeIssue(`operations[${opIndex}].section`, 'Seção inválida')]);
        const valueParsed = inputSchema.safeParse(op.value ?? {});
        if (!valueParsed.success) {
          const issues = valueParsed.error.issues.map((i: any) => ({
            path: `operations[${opIndex}].value${i.path.length ? '.' + i.path.join('.') : ''}`,
            code: i.code,
            message: i.message,
          }));
          throw validationError(issues);
        }
        const data: any = deepClone(valueParsed.data);
        normalizeDateFieldsInData(data, dateFieldsForSection(section));
        recalcDerived(section, data);
        // validate/coerce via data schema too
        const dataSchema = getSectionItemDataSchema(section);
        const dataParsed = dataSchema.safeParse(data);
        if (!dataParsed.success) {
          const issues = dataParsed.error.issues.map((i: any) => ({
            path: `operations[${opIndex}].value${i.path.length ? '.' + i.path.join('.') : ''}`,
            code: i.code,
            message: i.message,
          }));
          throw validationError(issues);
        }
        const finalData = dataParsed.data;
        validateDateCoherence(section, finalData, `operations[${opIndex}].value`);

        const newItem: ReviewItem<any> = {
          id: idFactory(),
          data: finalData,
          sourceRefs: [],
          origin: 'user_provided',
          editedByUser: true,
          needsReview: false,
          decision: 'accepted',
        };

        if (section === 'summary') {
          if (review.summary) {
            throw conflict('SUMMARY_EXISTS', { itemId: review.summary.id });
          }
          review.summary = newItem;
          return;
        }
        const arr = getSectionArray(review, section);
        if (!arr)
          throw validationError([makeIssue(`operations[${opIndex}].section`, 'Seção inválida')]);
        arr.push(newItem);
        return;
      }
      case 'remove-item': {
        const section = op.section as string;
        const itemId = op.itemId as string;
        if (section === 'summary') {
          if (!review.summary || review.summary.id !== itemId)
            throw notFound('REVIEW_ITEM_NOT_FOUND', { section, itemId });
          delete (review as any).summary;
          return;
        }
        const arr = getSectionArray(review, section);
        if (!arr)
          throw validationError([makeIssue(`operations[${opIndex}].section`, 'Seção inválida')]);
        const idx = arr.findIndex((it: any) => it.id === itemId);
        if (idx < 0) throw notFound('REVIEW_ITEM_NOT_FOUND', { section, itemId });
        arr.splice(idx, 1);
        return;
      }
      default:
        throw validationError([makeIssue(`operations[${opIndex}].op`, 'Operação inválida')]);
    }
  }

  async function patchReview(resumeId: string, body: unknown): Promise<ResumeReviewDto> {
    const idParsed = UuidSchema.safeParse(resumeId);
    if (!idParsed.success) throw zodValidationErrorLike('id', 'Invalid uuid');

    const bodyParsed = ResumeReviewPatchRequestSchema.safeParse(body);
    if (!bodyParsed.success) {
      const issues = bodyParsed.error.issues.map((i: any) => ({
        path: i.path.map(String).join('.'),
        code: i.code,
        message: i.message,
      }));
      throw validationError(issues);
    }
    const req = bodyParsed.data as { expectedRevision: number; operations: ReviewOperation[] };

    const profile = await resolveSingleProfile(db);
    const row = await getRowByIdForProfile(resumeId, profile.id);
    if (!row) throw notFound('RESUME_NOT_FOUND', { id: resumeId });

    if (row.status === 'confirmed') {
      throw conflict('RESUME_ALREADY_CONFIRMED');
    }
    if (row.status !== 'parsed' && row.status !== 'needs_review') {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: 'Estado do currículo inválido',
        statusCode: 409,
        retryable: false,
        details: { reason: 'RESUME_STATE_INVALID', status: row.status },
      });
    }
    if (row.parsedData === null || row.parsedData === undefined) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: 'Estado do currículo inválido',
        statusCode: 409,
        retryable: false,
        details: { reason: 'DRAFT_MISSING', status: row.status },
      });
    }

    if ((row.reviewRevision ?? 0) !== req.expectedRevision) {
      throw conflict('REVIEW_REVISION_CONFLICT', { currentRevision: row.reviewRevision ?? 0 });
    }

    const draft = parseDraftData(row.parsedData, row.id);
    const review = deepClone(draft.review);

    // apply operations in order
    for (let i = 0; i < req.operations.length; i++) {
      const op = req.operations[i] as any;
      try {
        applyOperation(review, op, i, idFactory);
      } catch (err) {
        if (isAppErrorSafe(err)) throw err;
        throw err;
      }
    }

    const updatedDraft: ResumeDraftData = {
      ...draft,
      review,
    };

    const updated = await db.resumeOriginal.updateMany({
      where: {
        id: row.id,
        reviewRevision: req.expectedRevision,
        status: { in: ['parsed', 'needs_review'] as any },
      },
      data: { parsedData: updatedDraft as any, reviewRevision: req.expectedRevision + 1 },
    });

    if (updated.count === 0) {
      const fresh = await db.resumeOriginal.findUnique({ where: { id: row.id } });
      if (fresh?.status === 'confirmed') throw conflict('RESUME_ALREADY_CONFIRMED');
      throw conflict('REVIEW_REVISION_CONFLICT', { currentRevision: fresh?.reviewRevision ?? 0 });
    }

    const freshRow = await db.resumeOriginal.findUnique({ where: { id: row.id } });
    if (!freshRow) throw notFound('RESUME_NOT_FOUND', { id: resumeId });
    return toResumeReviewDto(freshRow);
  }

  function collectCompletenessIssues(draft: ResumeDraftData): { blocks: any; hasAny: boolean } {
    const review = draft.review;
    const blocks: any = {};

    if (review.profile.decision === 'pending') {
      blocks.profilePending = true;
    }

    const pendingItems: Array<{ section: string; itemId: string }> = [];
    const sectionsOrder: Array<{
      name: string;
      items: ReviewItem<any>[] | undefined;
      single?: ReviewItem<any> | undefined;
    }> = [
      { name: 'summary', items: undefined, single: review.summary },
      { name: 'skills', items: review.skills },
      { name: 'experiences', items: review.experiences },
      { name: 'educations', items: review.educations },
      { name: 'certifications', items: review.certifications },
      { name: 'languages', items: review.languages },
      { name: 'projects', items: review.projects },
    ];
    for (const s of sectionsOrder) {
      if (s.name === 'summary') {
        if (s.single && s.single.decision === 'pending')
          pendingItems.push({ section: 'summary', itemId: s.single.id });
      } else {
        for (const it of s.items ?? []) {
          if (it.decision === 'pending') pendingItems.push({ section: s.name, itemId: it.id });
        }
      }
    }
    if (pendingItems.length > 0) blocks.pendingItems = pendingItems;

    if ((draft.parsedResume.warnings?.length ?? 0) > 0 && !review.warningsAcknowledged) {
      blocks.warningsUnacknowledged = true;
    }

    const issues: Array<{ path: string; code: string; message: string }> = [];
    // profile validation final
    const profile = review.profile;
    if (!profile.fullName || !profile.fullName.trim()) {
      issues.push({
        path: 'profile.fullName',
        code: 'custom',
        message: 'Nome completo é obrigatório',
      });
    }
    const email = (profile.email ?? '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      issues.push({ path: 'profile.email', code: 'custom', message: 'E-mail inválido' });
    }
    // links validity
    (profile.links ?? []).forEach((l, idx) => {
      const norm = tryNormalizeProfileLinkUrl(l.url);
      if (!norm)
        issues.push({
          path: `profile.links.${idx}.url`,
          code: 'custom',
          message: 'URL de link inválida',
        });
    });

    // accepted items validation
    const checkItems = (section: string, items: ReviewItem<any>[]) => {
      const schema = getSectionItemDataSchema(section);
      items.forEach((item, idx) => {
        if (item.decision !== 'accepted') return;
        const parsed = schema.safeParse(item.data);
        if (!parsed.success) {
          for (const i of parsed.error.issues) {
            issues.push({
              path: `${section}[${idx}].${i.path.join('.')}`.replace(/\.$/, ''),
              code: i.code,
              message: i.message,
            });
          }
          return;
        }
        // date coherence
        try {
          validateDateCoherence(section, parsed.data, `${section}[${idx}]`);
        } catch (e) {
          if (isAppErrorSafe(e)) {
            const det = (e.details as any)?.issues;
            if (Array.isArray(det)) {
              for (const di of det)
                issues.push({
                  path: String(di.path).replace('operations[0].patch', `${section}[${idx}]`),
                  code: di.code,
                  message: di.message,
                });
            } else {
              issues.push({ path: `${section}[${idx}]`, code: 'custom', message: e.message });
            }
          }
        }
        // derived presence check (recalc if missing)
        if (section === 'skills') {
          const nn = comparisonNormalize(normalizeN5(String((parsed.data as any).name ?? '')));
          if (!nn)
            issues.push({
              path: `${section}[${idx}].name`,
              code: 'custom',
              message: 'Nome inválido',
            });
        }
        if (section === 'languages') {
          const nn = comparisonNormalize(normalizeN5(String((parsed.data as any).language ?? '')));
          if (!nn)
            issues.push({
              path: `${section}[${idx}].language`,
              code: 'custom',
              message: 'Idioma inválido',
            });
        }
      });
    };

    if (review.summary && review.summary.decision === 'accepted') {
      const parsed = getSectionItemDataSchema('summary').safeParse(review.summary.data);
      if (!parsed.success) {
        for (const i of parsed.error.issues)
          issues.push({
            path: `summary.${i.path.join('.')}`.replace(/\.$/, ''),
            code: i.code,
            message: i.message,
          });
      }
    }
    checkItems('skills', review.skills ?? []);
    checkItems('experiences', review.experiences ?? []);
    checkItems('educations', review.educations ?? []);
    checkItems('certifications', review.certifications ?? []);
    checkItems('languages', review.languages ?? []);
    checkItems('projects', review.projects ?? []);

    if (issues.length > 0) blocks.issues = issues;

    const hasAny = !!(
      blocks.profilePending ||
      blocks.pendingItems ||
      blocks.warningsUnacknowledged ||
      blocks.issues
    );
    return { blocks, hasAny };
  }

  function findCanonicalDuplicates(
    review: ResumeReviewState,
  ): { section: 'skills' | 'languages'; normalized: string; itemIds: string[] } | null {
    const check = (section: 'skills' | 'languages', items: ReviewItem<any>[], key: string) => {
      const seen = new Map<string, string[]>();
      for (const item of items) {
        if (item.decision !== 'accepted') continue;
        const raw = String(item.data?.[key] ?? '');
        const norm = comparisonNormalize(normalizeN5(raw));
        if (!norm) continue;
        const arr = seen.get(norm) ?? [];
        arr.push(item.id);
        seen.set(norm, arr);
      }
      for (const item of items) {
        if (item.decision !== 'accepted') continue;
        const raw = String(item.data?.[key] ?? '');
        const norm = comparisonNormalize(normalizeN5(raw));
        const arr = seen.get(norm);
        if (arr && arr.length > 1) return { section, normalized: norm, itemIds: arr };
      }
      return null;
    };
    return (
      check('skills', review.skills ?? [], 'name') ??
      check('languages', review.languages ?? [], 'language')
    );
  }

  function toDbDate(date: PartialDate | undefined | null): Date | null {
    if (!date) return null;
    return toUtcInstant(date);
  }

  async function confirm(resumeId: string, body: unknown): Promise<ResumeReviewDto> {
    const idParsed = UuidSchema.safeParse(resumeId);
    if (!idParsed.success) throw zodValidationErrorLike('id', 'Invalid uuid');
    const bodyParsed = ConfirmResumeRequestSchema.safeParse(body);
    if (!bodyParsed.success) {
      const issues = bodyParsed.error.issues.map((i: any) => ({
        path: i.path.map(String).join('.'),
        code: i.code,
        message: i.message,
      }));
      throw validationError(issues);
    }
    const expectedRevision = bodyParsed.data.expectedRevision;

    let resolvedProfileId: string | null = null;
    let resolvedEmail: string | null = null;
    let resolvedRowId: string | null = null;

    try {
      return await db.$transaction(async (tx) => {
        const profile = await resolveSingleProfile(tx);
        resolvedProfileId = profile.id;

        const row = await tx.resumeOriginal.findFirst({
          where: { id: resumeId, profileId: profile.id },
        });
        if (!row) throw notFound('RESUME_NOT_FOUND', { id: resumeId });
        resolvedRowId = row.id;

        if (row.status === 'confirmed') {
          if ((row.reviewRevision ?? 0) === expectedRevision) {
            return toResumeReviewDto(row); // idempotent no-op
          }
          throw conflict('REVIEW_REVISION_CONFLICT', { currentRevision: row.reviewRevision ?? 0 });
        }

        if (row.status !== 'parsed' && row.status !== 'needs_review') {
          if (row.parsedData === null || row.parsedData === undefined) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              message: 'Estado do currículo inválido',
              statusCode: 409,
              retryable: false,
              details: { reason: 'DRAFT_MISSING', status: row.status },
            });
          }
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: 'Estado do currículo inválido',
            statusCode: 409,
            retryable: false,
            details: { reason: 'RESUME_STATE_INVALID', status: row.status },
          });
        }
        if (row.parsedData === null || row.parsedData === undefined) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            message: 'Estado do currículo inválido',
            statusCode: 409,
            retryable: false,
            details: { reason: 'DRAFT_MISSING', status: row.status },
          });
        }

        if ((row.reviewRevision ?? 0) !== expectedRevision) {
          throw conflict('REVIEW_REVISION_CONFLICT', { currentRevision: row.reviewRevision ?? 0 });
        }

        const draft = parseDraftData(row.parsedData, row.id);
        resolvedEmail = draft.review.profile.email.trim();

        // completeness
        const completeness = collectCompletenessIssues(draft);
        if (completeness.hasAny) {
          throw conflict('REVIEW_INCOMPLETE', completeness.blocks);
        }

        // duplicates
        const dup = findCanonicalDuplicates(draft.review);
        if (dup) {
          throw conflict('DUPLICATE_CANONICAL_ITEM', dup);
        }

        // email conflict
        const conflicting = await tx.profile.findFirst({
          where: { email: draft.review.profile.email.trim(), NOT: { id: profile.id } },
        });
        if (conflicting) {
          throw conflict('PROFILE_EMAIL_CONFLICT', { conflictingProfileId: conflicting.id });
        }

        const guarded = await tx.resumeOriginal.updateMany({
          where: {
            id: row.id,
            reviewRevision: expectedRevision,
            status: { in: ['parsed', 'needs_review'] as any },
          },
          data: { status: 'confirmed' as any },
        });
        if (guarded.count === 0) {
          const fresh = await tx.resumeOriginal.findUnique({ where: { id: row.id } });
          if (fresh?.status === 'confirmed' && (fresh.reviewRevision ?? 0) === expectedRevision) {
            // idempotent race - signal via special error
            throw conflict('__CONFIRM_IDEMPOTENT_RACE__');
          }
          throw conflict('REVIEW_REVISION_CONFLICT', {
            currentRevision: fresh?.reviewRevision ?? 0,
          });
        }

        const review = draft.review;
        const summaryText =
          review.summary && review.summary.decision === 'accepted'
            ? String(review.summary.data.text ?? '')
            : null;

        // update profile
        try {
          await tx.profile.update({
            where: { id: profile.id },
            data: {
              fullName: review.profile.fullName.trim(),
              email: review.profile.email.trim(),
              phone: review.profile.phone ?? null,
              location: review.profile.location ?? null,
              headline: review.profile.headline ?? null,
              authorizationStatus: review.profile.authorizationStatus ?? null,
              links: (review.profile.links ?? []) as any,
              summaryText: summaryText,
            },
          });
        } catch (err) {
          if (isPrismaUniqueError(err, 'email') || isPrismaUniqueError(err)) {
            const other = await tx.profile.findFirst({
              where: { email: review.profile.email.trim(), NOT: { id: profile.id } },
            });
            if (other) throw conflict('PROFILE_EMAIL_CONFLICT', { conflictingProfileId: other.id });
          }
          throw err;
        }

        // replace canonical sets
        await tx.skill.deleteMany({ where: { profileId: profile.id } });
        await tx.experience.deleteMany({ where: { profileId: profile.id } });
        await tx.education.deleteMany({ where: { profileId: profile.id } });
        await tx.project.deleteMany({ where: { profileId: profile.id } });
        await tx.certification.deleteMany({ where: { profileId: profile.id } });
        await tx.language.deleteMany({ where: { profileId: profile.id } });
        await tx.summaryVariant.deleteMany({ where: { profileId: profile.id } });

        const accepted = <T>(items: ReviewItem<T>[]) =>
          (items ?? []).filter((i) => i.decision === 'accepted');

        // skills
        for (const item of accepted(review.skills)) {
          const d: any = item.data;
          await tx.skill.create({
            data: {
              profileId: profile.id,
              resumeOriginalId: item.origin === 'parsed' ? row.id : null,
              name: d.name,
              nameNormalized: comparisonNormalize(normalizeN5(String(d.name ?? ''))),
              canonicalName: d.canonicalName ?? null,
              level: d.level ?? null,
              editedByUser: item.origin === 'user_provided' ? true : !!item.editedByUser,
              sourceRefs: item.origin === 'parsed' ? (item.sourceRefs as any) : ([] as any),
            },
          });
        }

        // experiences
        for (const item of accepted(review.experiences)) {
          const d: any = item.data;
          await tx.experience.create({
            data: {
              profileId: profile.id,
              resumeOriginalId: item.origin === 'parsed' ? row.id : null,
              company: d.company,
              role: d.role,
              location: d.location ?? null,
              startDate: toDbDate(d.startDate),
              startPrecision: d.startDate?.precision ?? null,
              endDate: toDbDate(d.endDate),
              endPrecision: d.endDate?.precision ?? null,
              isCurrent: !!d.isCurrent,
              bullets: (d.bullets ?? []) as any,
              skillsMentioned: (d.skillsMentioned ?? []) as any,
              editedByUser: item.origin === 'user_provided' ? true : !!item.editedByUser,
              sourceRefs: item.origin === 'parsed' ? (item.sourceRefs as any) : ([] as any),
            },
          });
        }

        // educations
        for (const item of accepted(review.educations)) {
          const d: any = item.data;
          await tx.education.create({
            data: {
              profileId: profile.id,
              resumeOriginalId: item.origin === 'parsed' ? row.id : null,
              institution: d.institution,
              degree: d.degree ?? null,
              fieldOfStudy: d.fieldOfStudy ?? null,
              startDate: toDbDate(d.startDate),
              endDate: toDbDate(d.endDate),
              // location intentionally NOT written (B4)
              editedByUser: item.origin === 'user_provided' ? true : !!item.editedByUser,
              sourceRefs: item.origin === 'parsed' ? (item.sourceRefs as any) : ([] as any),
            },
          });
        }

        // certifications
        for (const item of accepted(review.certifications)) {
          const d: any = item.data;
          await tx.certification.create({
            data: {
              profileId: profile.id,
              resumeOriginalId: item.origin === 'parsed' ? row.id : null,
              name: d.name,
              issuer: d.issuer ?? null,
              issuedAt: toDbDate(d.issuedAt),
              expiresAt: toDbDate(d.expiresAt),
              credentialId: d.credentialId ?? null,
              editedByUser: item.origin === 'user_provided' ? true : !!item.editedByUser,
              sourceRefs: item.origin === 'parsed' ? (item.sourceRefs as any) : ([] as any),
            },
          });
        }

        // languages
        for (const item of accepted(review.languages)) {
          const d: any = item.data;
          await tx.language.create({
            data: {
              profileId: profile.id,
              resumeOriginalId: item.origin === 'parsed' ? row.id : null,
              language: d.language,
              languageNormalized: comparisonNormalize(normalizeN5(String(d.language ?? ''))),
              proficiency: d.proficiency ?? null,
              editedByUser: item.origin === 'user_provided' ? true : !!item.editedByUser,
              sourceRefs: item.origin === 'parsed' ? (item.sourceRefs as any) : ([] as any),
            },
          });
        }

        // projects
        for (const item of accepted(review.projects)) {
          const d: any = item.data;
          await tx.project.create({
            data: {
              profileId: profile.id,
              resumeOriginalId: item.origin === 'parsed' ? row.id : null,
              name: d.name,
              description: d.description ?? null,
              url: d.url ?? null,
              startDate: toDbDate(d.startDate),
              endDate: toDbDate(d.endDate),
              skillsMentioned: (d.skillsMentioned ?? []) as any,
              editedByUser: item.origin === 'user_provided' ? true : !!item.editedByUser,
              sourceRefs: item.origin === 'parsed' ? (item.sourceRefs as any) : ([] as any),
            },
          });
        }

        // summary
        if (review.summary && review.summary.decision === 'accepted') {
          const item = review.summary;
          await tx.summaryVariant.create({
            data: {
              profileId: profile.id,
              resumeOriginalId: item.origin === 'parsed' ? row.id : null,
              text: String((item.data as any).text ?? ''),
              isPrimary: true,
              editedByUser: item.origin === 'user_provided' ? true : !!item.editedByUser,
              sourceRefs: item.origin === 'parsed' ? (item.sourceRefs as any) : ([] as any),
            },
          });
        }

        const fresh = await tx.resumeOriginal.findUnique({ where: { id: row.id } });
        if (!fresh) throw notFound('RESUME_NOT_FOUND', { id: resumeId });
        return toResumeReviewDto(fresh);
      });
    } catch (err) {
      if (
        isAppErrorSafe(err) &&
        err.code === ErrorCode.CONFLICT &&
        (err.details as any)?.reason === '__CONFIRM_IDEMPOTENT_RACE__'
      ) {
        const lookupId = resolvedRowId ?? resumeId;
        const fresh = await db.resumeOriginal.findUnique({ where: { id: lookupId } });
        if (fresh) return toResumeReviewDto(fresh);
      }
      if (isPrismaUniqueError(err, 'email')) {
        const email = resolvedEmail;
        const pid = resolvedProfileId;
        if (email && pid) {
          const other = await db.profile.findFirst({ where: { email, NOT: { id: pid } } });
          if (other) throw conflict('PROFILE_EMAIL_CONFLICT', { conflictingProfileId: other.id });
        }
      }
      throw err;
    }
  }

  return {
    list,
    getCurrent,
    getById,
    upload,
    patchReview,
    confirm,
  };
}
