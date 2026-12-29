/**
 * @autojob/core — resume parsing, matching, domain (ARCHITECTURE.md).
 * Bootstrap T-0010: placeholder que importa @autojob/shared para provar
 * o wiring entre packages (build com project references + teste com alias).
 */
import { APP_NAME } from '@autojob/shared';

export const CORE_PACKAGE = `${APP_NAME}:core`;

export {
  extractDocxText,
  extractPdfText,
  normalizeExtractedText,
  splitNonEmptyLines,
  splitParagraphs,
} from './resume/index.js';

export type {
  DocxExtractionResult,
  ExtractionOptions,
  PdfExtractionMetadata,
  PdfExtractionResult,
  PdfPageExtraction,
  ResumeBinaryInput,
  ResumeExtractionResult,
  ResumeFileInput,
} from './resume/index.js';

// Parser determinístico de currículos (T-0014) — SPEC-core-resume.
export {
  buildCertifications,
  buildEducations,
  buildExperiences,
  buildLanguages,
  buildProjects,
  buildSkills,
  buildSummary,
  compareByStartDateDesc,
  comparisonNormalize,
  dedupeWarnings,
  detectLanguage,
  extractContact,
  findDateRange,
  findMentionedSkills,
  getLines,
  groupEntries,
  isUnknownHeaderCandidate,
  linesSpan,
  looksLikeFullName,
  makeWarning,
  matchSectionHeader,
  PARSER_VERSION,
  parseResume,
  parseSingleDate,
  RESUME_SCHEMA_VERSION,
  splitIntoSections,
  stripDateRange,
} from './resume/index.js';

export type {
  Confidence,
  DatePrecision,
  DateRangeMatch,
  ExtendedParseWarningCode,
  LanguageProficiency,
  ParsedCertification,
  ParsedContact,
  ParsedContactLink,
  ParsedEducation,
  ParsedExperience,
  ParsedLanguage,
  ParsedProject,
  ParsedResume,
  ParsedResumeSourceFile,
  ParsedSkill,
  ParseResumeInput,
  ParseResumeOptions,
  ParseWarning,
  ParseWarningCode,
  PartialDate,
  ResumeLanguage,
  ResumeMimeType,
  ResumeSection,
  SectioningResult,
  SectionSlice,
  SingleDateParse,
  SkillDictionaryEntry,
  SkillLevel,
  SourceRef,
  SpecParseWarningCode,
  TextLine,
} from './resume/index.js';
