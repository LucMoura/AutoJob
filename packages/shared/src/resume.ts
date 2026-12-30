import { z } from 'zod';
import {
  Confidence,
  DatePrecision,
  LanguageProficiency,
  ResumeSection,
  SkillLevel,
} from './enums.js';
import { AppError, ErrorCode } from './errors.js';

export type { Confidence, DatePrecision, LanguageProficiency, ResumeSection, SkillLevel };

export const RESUME_SCHEMA_SUPPORTED_MAJOR = 1 as const;

/** Data parcial normalizada (N-1). `precision` reflete o que o texto original afirmava. */
export interface PartialDate {
  year: number;
  month?: number;
  day?: number;
  precision: DatePrecision;
  /** Trecho original literal, ex.: "mar/2021", "2021". */
  raw: string;
}

/** Procedência de um dado extraído (rastreabilidade anti-invenção, SR-1). */
export interface SourceRef {
  resumeOriginalId: string;
  section: ResumeSection;
  /** Trecho literal do texto extraído (não vazio). */
  rawExcerpt: string;
  /** Offset no texto normalizado usado pelo parser (quando disponível). */
  charStart?: number;
  charEnd?: number;
  confidence: Confidence;
}

/** Códigos de warning definidos na SPEC-core-resume §2. */
export type SpecParseWarningCode =
  | 'SECTION_UNRECOGNIZED'
  | 'DATE_AMBIGUOUS'
  | 'FIELD_WITHOUT_SOURCE'
  | 'DUPLICATE_ENTRY_MERGED'
  | 'ENCODING_FALLBACK';

/** Códigos aditivos (bump minor). */
export type ExtendedParseWarningCode =
  'ITEM_WITHOUT_DATES' | 'FIELD_AMBIGUOUS' | 'INVALID_FIELD_DISCARDED';

export type ParseWarningCode = SpecParseWarningCode | ExtendedParseWarningCode;

export interface ParseWarning {
  code: ParseWarningCode;
  /** Mensagem em PT-BR para exibição na revisão. */
  message: string;
  section?: ResumeSection;
  rawExcerpt?: string;
}

export interface ParsedSkill {
  /** Literal como aparece no CV (após N-5). */
  name: string;
  /** Chave derivada N-CMP (dedupe/unique/matching). Nunca substitui o literal. */
  nameNormalized?: string;
  /** Nome canônico SOMENTE via dicionário da taxonomia (N-2). */
  canonicalName?: string;
  /** Só se afirmado explicitamente no texto. */
  level?: SkillLevel;
  refs: SourceRef[];
}

export interface ParsedExperience {
  company: string;
  role: string;
  location?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  /** true apenas se o texto afirma ("atual", "present"). */
  isCurrent: boolean;
  /** Descrições literais (sem reescrita). */
  bullets: string[];
  /** Skills do dicionário (taxonomia) encontradas NESTE texto (N-2). */
  skillsMentioned: string[];
  /** Marcado quando há ambiguidade/confiança baixa (revisão manual). */
  needsReview?: boolean;
  refs: SourceRef[];
}

export interface ParsedEducation {
  institution: string;
  degree?: string;
  fieldOfStudy?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  needsReview?: boolean;
  refs: SourceRef[];
}

export interface ParsedCertification {
  name: string;
  issuer?: string;
  issuedAt?: PartialDate;
  expiresAt?: PartialDate;
  /** Só se literal no texto. */
  credentialId?: string;
  needsReview?: boolean;
  refs: SourceRef[];
}

export interface ParsedLanguage {
  /** Literal, ex.: "Inglês" (N-5). */
  language: string;
  /** Chave derivada N-CMP. */
  languageNormalized?: string;
  /** Só se afirmado explicitamente. */
  proficiency?: LanguageProficiency;
  refs: SourceRef[];
}

export interface ParsedProject {
  name: string;
  /** Literal. */
  description?: string;
  url?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  skillsMentioned: string[];
  needsReview?: boolean;
  refs: SourceRef[];
}

export interface ParsedContactLink {
  label?: string;
  url: string;
}

export interface ParsedContact {
  fullName?: string;
  email?: string;
  phone?: string;
  /** Cidade/UF ou país, como no original. */
  location?: string;
  links: ParsedContactLink[];
  refs: SourceRef[];
}

export type ResumeLanguage = 'pt-BR' | 'en' | 'es' | 'unknown';

export type ResumeMimeType =
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'text/plain';

export interface ParsedResumeSourceFile {
  path: string;
  hash: string;
  mimeType: ResumeMimeType;
  sizeBytes: number;
}

/** Alias compatível (spec menciona SourceFileInfo). */
export type SourceFileInfo = ParsedResumeSourceFile;

export interface ParsedResume {
  schemaVersion: string;
  parserVersion: string;
  sourceFile: ParsedResumeSourceFile;
  /** ISO-8601 UTC. */
  parsedAt: string;
  /** Detectado por heurística determinística de stopwords. */
  language: ResumeLanguage;

  contact: ParsedContact;
  summary?: { text: string; ref: SourceRef };

  skills: ParsedSkill[];
  experiences: ParsedExperience[];
  educations: ParsedEducation[];
  certifications: ParsedCertification[];
  languages: ParsedLanguage[];
  projects: ParsedProject[];

  warnings: ParseWarning[];
  /** true quando há warnings ou ref low-confidence/item needsReview (SPEC §2.2). */
  needsReview: boolean;
  stats: { pageCount?: number; wordCount: number; sectionCount: number };
}

/** Entrada do dicionário de skills (taxonomia) para canonicalName/skillsMentioned (N-2). */
export interface SkillDictionaryEntry {
  canonicalName: string;
  /** Sinônimos comparados via N-CMP (match exato após normalização). */
  synonyms?: string[];
}

export interface ParseResumeInput {
  /** Texto extraído (idealmente já normalizado por normalizeExtractedText). */
  text: string;
  sourceFile: ParsedResumeSourceFile;
  resumeOriginalId: string;
  pageCount?: number;
}

export interface ParseResumeOptions {
  /** Aplica normalizeExtractedText (N-5) antes do parsing. Default: true. */
  normalizeInput?: boolean;
  /** Taxonomia opcional; sem ela, canonicalName/skillsMentioned ficam vazios. */
  skillDictionary?: SkillDictionaryEntry[];
  /** Override do parserVersion (default: PARSER_VERSION). */
  parserVersion?: string;
  /** Override determinístico do parsedAt (testes/reprodutibilidade). */
  parsedAt?: string;
}

/** Tipo utilitário de seção de dados de currículo (shape de seção). */
export type ResumeSectionData =
  | ParsedSkill
  | ParsedExperience
  | ParsedEducation
  | ParsedCertification
  | ParsedLanguage
  | ParsedProject;

// --- Zod schemas (fonte de verdade para validação de fronteira) ---

const ConfidenceSchema = z.enum([Confidence.HIGH, Confidence.MEDIUM, Confidence.LOW]);
const DatePrecisionSchema = z.enum([DatePrecision.DAY, DatePrecision.MONTH, DatePrecision.YEAR]);
const ResumeSectionSchema = z.enum([
  ResumeSection.CONTACT,
  ResumeSection.SUMMARY,
  ResumeSection.SKILLS,
  ResumeSection.EXPERIENCE,
  ResumeSection.EDUCATION,
  ResumeSection.CERTIFICATION,
  ResumeSection.LANGUAGE,
  ResumeSection.PROJECT,
  ResumeSection.OTHER,
]);
const SkillLevelSchema = z.enum([
  SkillLevel.BASIC,
  SkillLevel.INTERMEDIATE,
  SkillLevel.ADVANCED,
  SkillLevel.EXPERT,
]);
const LanguageProficiencySchema = z.enum([
  LanguageProficiency.BASIC,
  LanguageProficiency.INTERMEDIATE,
  LanguageProficiency.ADVANCED,
  LanguageProficiency.FLUENT,
  LanguageProficiency.NATIVE,
  LanguageProficiency.UNKNOWN,
]);

export {
  ConfidenceSchema,
  DatePrecisionSchema,
  ResumeSectionSchema,
  SkillLevelSchema,
  LanguageProficiencySchema,
};

export const SourceRefSchema = z
  .object({
    resumeOriginalId: z.string().uuid(),
    section: ResumeSectionSchema,
    rawExcerpt: z.string().min(1).max(2000),
    charStart: z.number().int().min(0).optional(),
    charEnd: z.number().int().min(0).optional(),
    confidence: ConfidenceSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.charStart !== undefined && v.charEnd !== undefined && v.charEnd < v.charStart) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'charEnd must be >= charStart',
        path: ['charEnd'],
      });
    }
  });

export type SourceRefInput = z.infer<typeof SourceRefSchema>;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

export function validatePartialDateCalendar(
  date: Pick<PartialDate, 'year' | 'month' | 'day' | 'precision'>,
): boolean {
  const { year, month, day, precision } = date;
  if (!Number.isInteger(year) || year < 1900 || year > 9999) return false;
  if (precision === DatePrecision.YEAR) {
    return month === undefined && day === undefined;
  }
  if (precision === DatePrecision.MONTH) {
    if (month === undefined || day !== undefined) return false;
    return Number.isInteger(month) && month >= 1 && month <= 12;
  }
  // day precision
  if (month === undefined || day === undefined) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1) return false;
  return day <= daysInMonth(year, month);
}

function partialDatePrecisionRefine(
  date: { year: number; month?: number; day?: number; precision: DatePrecision; raw?: string },
  ctx: z.RefinementCtx,
) {
  if (!validatePartialDateCalendar(date)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Invalid partial date (precision/calendar mismatch)',
      path: [],
    });
  }
}

export const PartialDateSchema = z
  .object({
    year: z.number().int().min(1900).max(9999),
    month: z.number().int().min(1).max(12).optional(),
    day: z.number().int().min(1).max(31).optional(),
    precision: DatePrecisionSchema,
    raw: z.string().min(1).max(100),
  })
  .strict()
  .superRefine(partialDatePrecisionRefine);

export type PartialDateInput = {
  year: number;
  month?: number;
  day?: number;
  precision: DatePrecision;
  raw?: string;
};

export const PartialDateInputSchema = z
  .object({
    year: z.number().int().min(1900).max(9999),
    month: z.number().int().min(1).max(12).optional(),
    day: z.number().int().min(1).max(31).optional(),
    precision: DatePrecisionSchema,
    raw: z.string().min(1).max(100).optional(),
  })
  .strict()
  .superRefine(partialDatePrecisionRefine);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function normalizePartialDate(input: PartialDateInput): PartialDate {
  const raw =
    input.raw && input.raw.trim().length > 0
      ? input.raw.trim()
      : input.precision === DatePrecision.DAY &&
          input.month !== undefined &&
          input.day !== undefined
        ? `${input.year}-${pad2(input.month)}-${pad2(input.day)}`
        : input.precision === DatePrecision.MONTH && input.month !== undefined
          ? `${input.year}-${pad2(input.month)}`
          : String(input.year);
  const normalized: PartialDate = {
    year: input.year,
    precision: input.precision,
    raw,
  };
  if (input.month !== undefined) normalized.month = input.month;
  if (input.day !== undefined) normalized.day = input.day;
  // validate
  const parsed = PartialDateSchema.safeParse(normalized);
  if (!parsed.success) {
    throw new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Invalid partial date',
      statusCode: 400,
      retryable: false,
      details: {
        issues: parsed.error.issues.map((i) => ({
          path: i.path,
          code: i.code,
          message: i.message,
        })),
      },
    });
  }
  return parsed.data as PartialDate;
}

const ParseWarningCodeSchema = z.enum([
  'SECTION_UNRECOGNIZED',
  'DATE_AMBIGUOUS',
  'FIELD_WITHOUT_SOURCE',
  'DUPLICATE_ENTRY_MERGED',
  'ENCODING_FALLBACK',
  'ITEM_WITHOUT_DATES',
  'FIELD_AMBIGUOUS',
  'INVALID_FIELD_DISCARDED',
]);

export const ParseWarningSchema = z
  .object({
    code: ParseWarningCodeSchema,
    message: z.string().min(1),
    section: ResumeSectionSchema.optional(),
    rawExcerpt: z.string().optional(),
  })
  .passthrough();

export const ParsedContactLinkSchema = z
  .object({
    label: z.string().optional(),
    url: z.string().min(1),
  })
  .passthrough();

export const ParsedContactSchema = z
  .object({
    fullName: z.string().optional(),
    email: z.string().optional(),
    phone: z.string().optional(),
    location: z.string().optional(),
    links: z.array(ParsedContactLinkSchema),
    refs: z.array(SourceRefSchema),
  })
  .passthrough();

export const ParsedSkillSchema = z
  .object({
    name: z.string().min(1),
    nameNormalized: z.string().min(1).optional(),
    canonicalName: z.string().min(1).optional(),
    level: SkillLevelSchema.optional(),
    refs: z.array(SourceRefSchema).min(1),
  })
  .passthrough();

export const ParsedExperienceSchema = z
  .object({
    company: z.string().min(1),
    role: z.string().min(1),
    location: z.string().optional(),
    startDate: PartialDateSchema.optional(),
    endDate: PartialDateSchema.optional(),
    isCurrent: z.boolean(),
    bullets: z.array(z.string()),
    skillsMentioned: z.array(z.string()),
    needsReview: z.boolean().optional(),
    refs: z.array(SourceRefSchema).min(1),
  })
  .passthrough();

export const ParsedEducationSchema = z
  .object({
    institution: z.string().min(1),
    degree: z.string().optional(),
    fieldOfStudy: z.string().optional(),
    startDate: PartialDateSchema.optional(),
    endDate: PartialDateSchema.optional(),
    needsReview: z.boolean().optional(),
    refs: z.array(SourceRefSchema).min(1),
  })
  .passthrough();

export const ParsedCertificationSchema = z
  .object({
    name: z.string().min(1),
    issuer: z.string().optional(),
    issuedAt: PartialDateSchema.optional(),
    expiresAt: PartialDateSchema.optional(),
    credentialId: z.string().optional(),
    needsReview: z.boolean().optional(),
    refs: z.array(SourceRefSchema).min(1),
  })
  .passthrough();

export const ParsedLanguageSchema = z
  .object({
    language: z.string().min(1),
    languageNormalized: z.string().min(1).optional(),
    proficiency: LanguageProficiencySchema.optional(),
    refs: z.array(SourceRefSchema).min(1),
  })
  .passthrough();

export const ParsedProjectSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    url: z.string().optional(),
    startDate: PartialDateSchema.optional(),
    endDate: PartialDateSchema.optional(),
    skillsMentioned: z.array(z.string()),
    needsReview: z.boolean().optional(),
    refs: z.array(SourceRefSchema).min(1),
  })
  .passthrough();

export const ResumeLanguageSchema = z.enum(['pt-BR', 'en', 'es', 'unknown']);
export const ResumeMimeTypeSchema = z.enum([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

export const ParsedResumeSourceFileSchema = z
  .object({
    path: z.string().min(1),
    hash: z.string().min(1),
    mimeType: ResumeMimeTypeSchema,
    sizeBytes: z.number().int().nonnegative(),
  })
  .passthrough();

const SemverSchema = z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/);

export const ParsedResumeSchema = z
  .object({
    schemaVersion: SemverSchema,
    parserVersion: SemverSchema,
    sourceFile: ParsedResumeSourceFileSchema,
    parsedAt: z.string().datetime({ offset: true }),
    language: ResumeLanguageSchema,
    contact: ParsedContactSchema,
    summary: z
      .object({ text: z.string().min(1), ref: SourceRefSchema })
      .passthrough()
      .optional(),
    skills: z.array(ParsedSkillSchema),
    experiences: z.array(ParsedExperienceSchema),
    educations: z.array(ParsedEducationSchema),
    certifications: z.array(ParsedCertificationSchema),
    languages: z.array(ParsedLanguageSchema),
    projects: z.array(ParsedProjectSchema),
    warnings: z.array(ParseWarningSchema),
    needsReview: z.boolean(),
    stats: z
      .object({
        pageCount: z.number().int().nonnegative().optional(),
        wordCount: z.number().int().nonnegative(),
        sectionCount: z.number().int().nonnegative(),
      })
      .passthrough(),
  })
  .passthrough();

export type ParsedResumeSchemaType = z.infer<typeof ParsedResumeSchema>;

export function parseSemverMajor(version: string): number | null {
  const m = /^(\d+)\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.exec(version);
  if (!m) return null;
  return Number(m[1]);
}

/**
 * Garante que o schemaVersion do ParsedResume é suportado (major compatível).
 * Major diferente do suportado => ValidationError (contrato em memória) — SPEC-core-resume §10 / B6.
 */
export function assertSupportedParsedResumeSchemaVersion(schemaVersion: string): void {
  const major = parseSemverMajor(schemaVersion);
  if (major === null || major !== RESUME_SCHEMA_SUPPORTED_MAJOR) {
    throw new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: `Unsupported ParsedResume schemaVersion: ${schemaVersion}`,
      statusCode: 400,
      retryable: false,
      details: { schemaVersion, supportedMajor: RESUME_SCHEMA_SUPPORTED_MAJOR },
    });
  }
}
