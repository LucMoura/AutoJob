/**
 * @autojob/core matching — extração, matching e scoring determinísticos (SPEC-core-matching).
 * Sem IA/LLM/rede.
 */

export {
  DEFAULT_MATCHING_CONFIG,
  DEFAULT_MATCHING_WEIGHTS,
  MATCH_RESULT_SCHEMA_VERSION,
  MATCHER_VERSION,
  TAXONOMY_VERSION,
} from './types.js';

export type {
  Blocker,
  BlockerReason,
  Confidence,
  EligibilityDecision,
  ExtractedRequirement,
  MatchEvidence,
  MatchKind,
  MatchResult,
  MatchState,
  MatchWarning,
  MatchingConfig,
  MatchingWeights,
  RequirementCategory,
  RequirementEvidence,
  RequirementLevel,
  RequirementMatch,
  RequirementOrigin,
  ScoreBreakdown,
  ScoreDimension,
} from './types.js';

export {
  areSkillsRelated,
  containsTokenNormalized,
  escapeRegExp,
  findSkillsInText,
  getDefaultSkillsTaxonomy,
  getSkillByCanonical,
  loadSkillsTaxonomy,
  matchSkillEntryInText,
  normalizeForMatch,
  validateSkillEntry,
  _resetDefaultSkillsTaxonomyCache,
} from './taxonomy/skills.js';

export type {
  SkillCategory,
  SkillMatch,
  SkillTaxonomyEntry,
  SkillsTaxonomy,
} from './taxonomy/skills.js';

export { detectSeniorityLevel, extractRequirements } from './extraction.js';
export type {
  ExtractRequirementsOptions,
  ExtractionJobInput,
  ExtractionResult,
} from './extraction.js';

export {
  buildMatchResult,
  computeProfileSnapshotHash,
  matchRequirements,
  scoreMatch,
  validateMatchingConfig,
} from './matcher.js';

export type {
  BuildMatchResultInput,
  MatchRequirementsOptions,
  MatchingProfile,
  ScoreMatchInput,
  ScoreMatchResult,
} from './matcher.js';
