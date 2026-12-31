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

// Tailoring determinístico (T-0017 PR-2).
export {
  buildTailoringPlan,
  canonicalJson,
  computeInputsHash,
  computePlanHash,
  selectBulletIndexes,
  sha256Hex,
} from './resume/index.js';

export type {
  BuildTailoringPlanInput,
  CanonicalCertification,
  CanonicalContact,
  CanonicalEducation,
  CanonicalExperience,
  CanonicalLanguage,
  CanonicalProfileSnapshot,
  CanonicalProject,
  CanonicalSkill,
  CanonicalSummaryVariant,
  PlanHashInput,
  TailoringTemplateRef,
} from './resume/index.js';

// Template + render DOCX (T-0017 PR-3).
export {
  CLASSIC_TEMPLATE_ID,
  CLASSIC_TEMPLATE_VERSION,
  classicDescriptor,
  classicTemplate,
  computeRenderedContentHash,
  getTemplate,
  getTemplateDescriptor,
  listTemplates,
  renderTailoredDocx,
  resolveRenderedContent,
} from './resume/index.js';

export type {
  RegisteredTemplate,
  RenderedCertification,
  RenderedContact,
  RenderedEducation,
  RenderedExperience,
  RenderedLanguage,
  RenderedProject,
  RenderedResumeContent,
  RenderedSkill,
  RenderedSummary,
  RenderTailoredDocxInput,
  RenderTailoredDocxResult,
  TemplateBuildInput,
  TemplateBuildMeta,
} from './resume/index.js';

// Conversão PDF + integridade (T-0017 PR-4).
export { convertDocxToPdf, defaultSofficeRunner, checkIntegrity } from './resume/index.js';
export type {
  CheckIntegrityInput,
  ConvertDocxToPdfInput,
  ConvertDocxToPdfResult,
  SofficeRunArgs,
  SofficeRunResult,
  SofficeRunner,
} from './resume/index.js';

// Matching determinístico (T-0040/0041/0042) — SPEC-core-matching.
export {
  DEFAULT_MATCHING_CONFIG,
  DEFAULT_MATCHING_WEIGHTS,
  MATCH_RESULT_SCHEMA_VERSION,
  MATCHER_VERSION,
  TAXONOMY_VERSION,
  areSkillsRelated,
  buildMatchResult,
  computeProfileSnapshotHash,
  containsTokenNormalized,
  detectSeniorityLevel,
  escapeRegExp,
  extractRequirements,
  findSkillsInText,
  getDefaultSkillsTaxonomy,
  getSkillByCanonical,
  loadSkillsTaxonomy,
  matchRequirements,
  matchSkillEntryInText,
  normalizeForMatch,
  scoreMatch,
  validateMatchingConfig,
  validateSkillEntry,
} from './matching/index.js';

export type {
  Blocker,
  BlockerReason,
  BuildMatchResultInput,
  EligibilityDecision,
  ExtractedRequirement,
  ExtractionJobInput,
  ExtractionResult,
  ExtractRequirementsOptions,
  MatchEvidence,
  MatchKind,
  MatchRequirementsOptions,
  MatchResult,
  MatchState,
  MatchWarning,
  MatchingConfig,
  MatchingProfile,
  MatchingWeights,
  RequirementCategory,
  RequirementEvidence,
  RequirementLevel,
  RequirementMatch,
  RequirementOrigin,
  ScoreBreakdown,
  ScoreDimension,
  ScoreMatchInput,
  ScoreMatchResult,
  SkillCategory,
  SkillMatch,
  SkillTaxonomyEntry,
  SkillsTaxonomy,
} from './matching/index.js';
