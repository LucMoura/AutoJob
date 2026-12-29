/**
 * Parser determinístico de currículos (T-0014) — SPEC-core-resume.
 * Sem IA/LLM. Ver `types.ts` para os contratos (ParsedResume, SourceRef, ...).
 */

export { parseResume, PARSER_VERSION, RESUME_SCHEMA_VERSION } from './parseResume.js';
export { comparisonNormalize } from './comparison.js';
export { parseSingleDate, findDateRange, stripDateRange, compareByStartDateDesc } from './dates.js';
export { detectLanguage } from './detectLanguage.js';
export { matchSectionHeader, splitIntoSections, isUnknownHeaderCandidate } from './sections.js';
export { extractContact, looksLikeFullName } from './contact.js';
export {
  buildCertifications,
  buildEducations,
  buildExperiences,
  buildLanguages,
  buildProjects,
  buildSkills,
  buildSummary,
  findMentionedSkills,
  groupEntries,
} from './items.js';
export { makeWarning, dedupeWarnings } from './warnings.js';
export { getLines, linesSpan } from './textLines.js';
export type { TextLine } from './textLines.js';
export type { SectionSlice, SectioningResult } from './sections.js';
export type { DateRangeMatch, SingleDateParse } from './dates.js';
export type {
  Confidence,
  DatePrecision,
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
  SkillDictionaryEntry,
  SkillLevel,
  SourceRef,
  SpecParseWarningCode,
} from './types.js';
