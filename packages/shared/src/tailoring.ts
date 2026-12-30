/**
 * Tipos e schemas zod de tailoring/integridade/template (SPEC-core-resume §4-§6).
 * Fonte única em @autojob/shared (M1/PR-1). Sem lógica de produto, sem IA/LLM.
 *
 * Contrato: schemas estritos para inputs conhecidos; passthrough em shapes de dados
 * versionados recebidos (forward-compat, EV-1/EN-1). Escrita estrita, leitura tolerante.
 */

import { z } from 'zod';
import { RequirementCategory } from './enums.js';
import { ResumeSectionSchema } from './resume.js';
import { TailoringConfigSchema } from './schemas.js';

// --- Reuse enum schemas (valores canônicos) ---
export const RequirementCategorySchema = z.enum([
  RequirementCategory.SKILL,
  RequirementCategory.EXPERIENCE_YEARS,
  RequirementCategory.EDUCATION,
  RequirementCategory.CERTIFICATION,
  RequirementCategory.LANGUAGE,
  RequirementCategory.LOCATION,
  RequirementCategory.WORK_MODE,
  RequirementCategory.AUTHORIZATION,
  RequirementCategory.OTHER,
]);

// --- TailoringOperation (union discriminada por `op`) ---

export const TailoringSelectReasonSchema = z
  .object({
    matchedRequirements: z.array(z.string().min(1)),
    relevanceScore: z.number(),
  })
  .strict();
export type TailoringSelectReason = z.infer<typeof TailoringSelectReasonSchema>;

export const TailoringSelectOperationSchema = z
  .object({
    op: z.literal('select'),
    itemId: z.string().min(1),
    section: ResumeSectionSchema,
    reason: TailoringSelectReasonSchema,
  })
  .strict();
export type TailoringSelectOperation = z.infer<typeof TailoringSelectOperationSchema>;

export const TailoringReorderOperationSchema = z
  .object({
    op: z.literal('reorder'),
    section: ResumeSectionSchema,
    orderedIds: z.array(z.string().min(1)),
  })
  .strict();
export type TailoringReorderOperation = z.infer<typeof TailoringReorderOperationSchema>;

export const TailoringHighlightOperationSchema = z
  .object({
    op: z.literal('highlight'),
    itemId: z.string().min(1),
    section: ResumeSectionSchema,
    mode: z.enum(['bold', 'top-of-section']),
  })
  .strict();
export type TailoringHighlightOperation = z.infer<typeof TailoringHighlightOperationSchema>;

export const TailoringTruncateOperationSchema = z
  .object({
    op: z.literal('truncate'),
    itemId: z.string().min(1),
    section: ResumeSectionSchema,
    maxBullets: z.number().int().min(0),
  })
  .strict();
export type TailoringTruncateOperation = z.infer<typeof TailoringTruncateOperationSchema>;

export const TailoringSetSummaryVariantOperationSchema = z
  .object({
    op: z.literal('set-summary-variant'),
    summaryVariantId: z.string().min(1),
  })
  .strict();
export type TailoringSetSummaryVariantOperation = z.infer<
  typeof TailoringSetSummaryVariantOperationSchema
>;

export const TailoringOperationSchema = z.discriminatedUnion('op', [
  TailoringSelectOperationSchema,
  TailoringReorderOperationSchema,
  TailoringHighlightOperationSchema,
  TailoringTruncateOperationSchema,
  TailoringSetSummaryVariantOperationSchema,
]);
export type TailoringOperation = z.infer<typeof TailoringOperationSchema>;

// --- TailoringPlan (versionado/persistido — passthrough para forward-compat) ---

export const TailoringPlanTemplateRefSchema = z
  .object({
    id: z.string().min(1),
    version: z.string().min(1),
  })
  .strict();
export type TailoringPlanTemplateRef = z.infer<typeof TailoringPlanTemplateRefSchema>;

export const TailoringPlanSchema = z
  .object({
    schemaVersion: z.literal('1.0.0'),
    planId: z.string().uuid(),
    resumeOriginalId: z.string().uuid(),
    profileId: z.string().uuid(),
    jobId: z.string().uuid(),
    jobAnalysisId: z.string().uuid(),
    template: TailoringPlanTemplateRefSchema,
    operations: z.array(TailoringOperationSchema),
    inputsHash: z.string().min(1),
    planHash: z.string().min(1),
    createdAt: z.string().datetime({ offset: true }),
  })
  .passthrough();
export type TailoringPlan = z.infer<typeof TailoringPlanSchema>;

// --- Integrity (versionado/persistido — passthrough para forward-compat) ---

export const IntegrityViolationCodeSchema = z.enum([
  'INVENTED_SKILL',
  'INVENTED_CERTIFICATION',
  'TEXT_ALTERED',
  'DATE_MISMATCH',
  'UNSOURCED_ITEM',
  'ORPHAN_ITEM_ID',
  'PLAN_HASH_MISMATCH',
  'TEMPLATE_MISMATCH',
]);
export type IntegrityViolationCode = z.infer<typeof IntegrityViolationCodeSchema>;

export const IntegrityViolationSchema = z
  .object({
    code: IntegrityViolationCodeSchema,
    message: z.string().min(1),
    path: z.string().min(1).optional(),
    expected: z.unknown().optional(),
    found: z.unknown().optional(),
  })
  .passthrough();
export type IntegrityViolation = z.infer<typeof IntegrityViolationSchema>;

export const IntegrityCheckSchema = z
  .object({
    ok: z.boolean(),
    tailoredResumeId: z.string().uuid(),
    planHash: z.string().min(1),
    templateId: z.string().min(1),
    templateVersion: z.string().min(1),
    checkedAt: z.string().datetime({ offset: true }),
    checkerVersion: z.string().min(1),
    violations: z.array(IntegrityViolationSchema),
  })
  .passthrough();
export type IntegrityCheck = z.infer<typeof IntegrityCheckSchema>;

// --- TemplateDescriptor (conhecido; passthrough leve para evolução aditiva) ---

export const TemplateDescriptorSchema = z
  .object({
    id: z.string().min(1),
    version: z.string().min(1),
    name: z.string().min(1),
    format: z.literal('docx'),
    supportedSections: z.array(ResumeSectionSchema),
    limits: z
      .object({
        maxBulletsPerExperience: z.number().int().min(1),
        maxPagesHint: z.number().int().min(1).optional(),
      })
      .strict(),
  })
  .passthrough();
export type TemplateDescriptor = z.infer<typeof TemplateDescriptorSchema>;

// --- Match mínimo compatível (subset de MatchResult, sem inferência) ---
// Shapes versionados/recebidos: passthrough para compatibilidade futura com MatchResult.

export const TailoringMatchRequirementSchema = z
  .object({
    id: z.string().min(1),
    category: RequirementCategorySchema,
    text: z.string(),
    canonicalValue: z.string().optional(),
    level: z.enum(['required', 'preferred']),
  })
  .passthrough();
export type TailoringMatchRequirement = z.infer<typeof TailoringMatchRequirementSchema>;

export const TailoringMatchItemRefSchema = z
  .object({
    kind: z.enum([
      'skill',
      'experience',
      'education',
      'certification',
      'language',
      'project',
      'summary',
    ]),
    itemId: z.string().min(1),
    evidence: z.unknown(),
  })
  .passthrough();
export type TailoringMatchItemRef = z.infer<typeof TailoringMatchItemRefSchema>;

export const TailoringMatchRequirementMatchSchema = z
  .object({
    requirementId: z.string().min(1),
    state: z.enum(['matched', 'partial', 'missing', 'unknown']),
    matchedBy: z.array(TailoringMatchItemRefSchema),
  })
  .passthrough();
export type TailoringMatchRequirementMatch = z.infer<
  typeof TailoringMatchRequirementMatchSchema
>;

export const TailoringMatchInputSchema = z
  .object({
    schemaVersion: z.literal('1.0.0'),
    jobId: z.string().uuid(),
    jobAnalysisId: z.string().uuid().optional(),
    requirements: z.array(TailoringMatchRequirementSchema),
    matches: z.array(TailoringMatchRequirementMatchSchema),
    matched: z.array(z.string()).optional(),
    partial: z.array(z.string()).optional(),
    missing: z.array(z.string()).optional(),
  })
  .passthrough();
export type TailoringMatchInput = z.infer<typeof TailoringMatchInputSchema>;

// --- API DTOs / request schemas (T-0026) ---

export const TailoredResumeTemplateRefSchema = z
  .object({
    id: z.string().min(1),
    version: z.string().min(1),
  })
  .strict();
export type TailoredResumeTemplateRef = z.infer<typeof TailoredResumeTemplateRefSchema>;

export const CreateTailoredResumeRequestSchema = z
  .object({
    resumeOriginalId: z.string().uuid(),
    jobId: z.string().uuid(),
    jobAnalysisId: z.string().uuid().optional(),
    match: TailoringMatchInputSchema,
    config: TailoringConfigSchema.optional(),
    template: TailoredResumeTemplateRefSchema.optional(),
    format: z.enum(['docx', 'pdf', 'both']).optional().default('both'),
  })
  .strict();
export type CreateTailoredResumeRequest = z.infer<typeof CreateTailoredResumeRequestSchema>;

export const TailoredResumeListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    resumeOriginalId: z.string().uuid().optional(),
    jobId: z.string().uuid().optional(),
    status: z.enum(['planned', 'rendered', 'validated', 'failed', 'archived']).optional(),
  })
  .strict();
export type TailoredResumeListQuery = z.infer<typeof TailoredResumeListQuerySchema>;

