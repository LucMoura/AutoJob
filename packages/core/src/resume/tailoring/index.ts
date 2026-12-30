export { buildTailoringPlan, selectBulletIndexes, assertNoOrphanOperationIds } from './plan.js';
export { canonicalJson, sha256Hex, computeInputsHash, computePlanHash } from './hash.js';
export type { PlanHashInput } from './hash.js';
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
  TailoringTemplateRef,
} from './types.js';
