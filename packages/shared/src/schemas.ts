/**
 * Schemas zod (fonte da verdade) — SPEC-shared-types-and-events §5.
 * Tipos TS podem ser inferidos via z.infer quando conveniente.
 */

import { z } from 'zod';
import { ApplicationMode, QueueName, ResumeFormat } from './enums.js';

// --- Enum schemas (reutilizáveis) ---
export const QueueNameSchema = z.enum([
  QueueName.DISCOVER,
  QueueName.ANALYZE,
  QueueName.TAILOR,
  QueueName.APPLY,
  QueueName.MAINTENANCE,
]);

export const ApplicationModeSchema = z.enum([
  ApplicationMode.MANUAL,
  ApplicationMode.APPROVED,
  ApplicationMode.AUTO,
]);

export const ResumeFormatSchema = z.enum([ResumeFormat.PDF, ResumeFormat.DOCX]);

// --- Matching weights (SPEC-core-matching §5.1 / SPEC-shared §5) ---
export const MATCHING_WEIGHT_KEYS = [
  'required_skills',
  'preferred_skills',
  'experience_years',
  'education',
  'languages',
  'location_workmode',
  'certifications',
] as const;
export type MatchingWeightKey = (typeof MATCHING_WEIGHT_KEYS)[number];

export const DEFAULT_MATCHING_WEIGHTS: Record<MatchingWeightKey, number> = {
  required_skills: 0.4,
  preferred_skills: 0.1,
  experience_years: 0.15,
  education: 0.1,
  languages: 0.1,
  location_workmode: 0.1,
  certifications: 0.05,
};

const weightValueSchema = z.number().min(0).max(1);

export const MatchingWeightsSchema = z
  .object({
    required_skills: weightValueSchema,
    preferred_skills: weightValueSchema,
    experience_years: weightValueSchema,
    education: weightValueSchema,
    languages: weightValueSchema,
    location_workmode: weightValueSchema,
    certifications: weightValueSchema,
  })
  .strict()
  .superRefine((weights, ctx) => {
    const sum = Object.values(weights).reduce((acc, v) => acc + v, 0);
    if (Math.abs(sum - 1) > 1e-6) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `matching.weights must sum to 1.0 (got ${sum})`,
        path: [],
      });
    }
  });

// --- Tailoring config (SPEC-core-resume §4, defaults per SPEC-shared §5 / §3.1) ---
export const DEFAULT_TAILORING_CONFIG = {
  maxExperiences: 4,
  maxBulletsPerExperience: 4,
  maxSkillsListed: 20,
  includeProjects: true,
  includeCertifications: true,
  orderExperiencesBy: 'relevance' as const,
};

export const TailoringConfigSchema = z
  .object({
    maxExperiences: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(DEFAULT_TAILORING_CONFIG.maxExperiences),
    maxBulletsPerExperience: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(DEFAULT_TAILORING_CONFIG.maxBulletsPerExperience),
    maxSkillsListed: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(DEFAULT_TAILORING_CONFIG.maxSkillsListed),
    includeProjects: z.boolean().default(DEFAULT_TAILORING_CONFIG.includeProjects),
    includeCertifications: z.boolean().default(DEFAULT_TAILORING_CONFIG.includeCertifications),
    orderExperiencesBy: z
      .enum(['recency', 'relevance'])
      .default(DEFAULT_TAILORING_CONFIG.orderExperiencesBy),
  })
  .strict();

export type TailoringConfig = z.infer<typeof TailoringConfigSchema>;

// --- Settings INPUT (escrita) — estrito, SEM defaults (SPEC-api §3.4 / B2/B3) ---
export const DiscoverySettingsInputSchema = z
  .object({
    enabled: z.boolean(),
    intervalMinutes: z.number().int().min(5).max(1440),
  })
  .strict();

export const MatchingSettingsInputSchema = z
  .object({
    weights: MatchingWeightsSchema,
    eligibleThreshold: z.number().int().min(0).max(100),
    reviewThreshold: z.number().int().min(0).max(100),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.reviewThreshold > m.eligibleThreshold) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'matching.reviewThreshold must be <= matching.eligibleThreshold',
        path: ['reviewThreshold'],
      });
    }
  });

export const ApplySettingsInputSchema = z
  .object({
    mode: ApplicationModeSchema,
    dailyLimit: z.number().int().min(1).max(200),
    pausedQueues: z.array(QueueNameSchema),
  })
  .strict();

export const TailoringConfigInputSchema = z
  .object({
    maxExperiences: z.number().int().min(1).max(20),
    maxBulletsPerExperience: z.number().int().min(1).max(20),
    maxSkillsListed: z.number().int().min(1).max(100),
    includeProjects: z.boolean(),
    includeCertifications: z.boolean(),
    orderExperiencesBy: z.enum(['recency', 'relevance']),
  })
  .strict();

export const SettingsInputSchema = z
  .object({
    killSwitch: z.boolean(),
    discovery: DiscoverySettingsInputSchema,
    matching: MatchingSettingsInputSchema,
    apply: ApplySettingsInputSchema,
    tailoring: TailoringConfigInputSchema,
  })
  .strict();

export type SettingsInput = z.infer<typeof SettingsInputSchema>;

// --- Settings (SPEC-shared §5) ---
export const DEFAULT_SETTINGS = {
  killSwitch: false,
  discovery: {
    enabled: true,
    intervalMinutes: 60,
  },
  matching: {
    weights: DEFAULT_MATCHING_WEIGHTS,
    eligibleThreshold: 70,
    reviewThreshold: 50,
  },
  apply: {
    mode: ApplicationMode.APPROVED as 'manual' | 'approved' | 'auto',
    dailyLimit: 10,
    pausedQueues: [] as Array<'discover' | 'analyze' | 'tailor' | 'apply' | 'maintenance'>,
  },
  tailoring: DEFAULT_TAILORING_CONFIG,
} as const;

export const DiscoverySettingsSchema = z
  .object({
    enabled: z.boolean().default(DEFAULT_SETTINGS.discovery.enabled),
    intervalMinutes: z
      .number()
      .int()
      .min(5)
      .max(1440)
      .default(DEFAULT_SETTINGS.discovery.intervalMinutes),
  })
  .strict();

export const MatchingSettingsSchema = z
  .object({
    weights: MatchingWeightsSchema.default(DEFAULT_MATCHING_WEIGHTS),
    eligibleThreshold: z
      .number()
      .int()
      .min(0)
      .max(100)
      .default(DEFAULT_SETTINGS.matching.eligibleThreshold),
    reviewThreshold: z
      .number()
      .int()
      .min(0)
      .max(100)
      .default(DEFAULT_SETTINGS.matching.reviewThreshold),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.reviewThreshold > m.eligibleThreshold) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'matching.reviewThreshold must be <= matching.eligibleThreshold',
        path: ['reviewThreshold'],
      });
    }
  });

export const ApplySettingsSchema = z
  .object({
    mode: ApplicationModeSchema.default(DEFAULT_SETTINGS.apply.mode),
    dailyLimit: z.number().int().min(1).max(200).default(DEFAULT_SETTINGS.apply.dailyLimit),
    pausedQueues: z.array(QueueNameSchema).default([]),
  })
  .strict();

export const SettingsSchema = z
  .object({
    killSwitch: z.boolean().default(DEFAULT_SETTINGS.killSwitch),
    discovery: DiscoverySettingsSchema.default(DEFAULT_SETTINGS.discovery),
    matching: MatchingSettingsSchema.default(DEFAULT_SETTINGS.matching),
    apply: ApplySettingsSchema.default(DEFAULT_SETTINGS.apply),
    tailoring: TailoringConfigSchema.default(DEFAULT_SETTINGS.tailoring),
  })
  .strict();

export type Settings = z.infer<typeof SettingsSchema>;
export type DiscoverySettings = z.infer<typeof DiscoverySettingsSchema>;
export type MatchingSettings = z.infer<typeof MatchingSettingsSchema>;
export type ApplySettings = z.infer<typeof ApplySettingsSchema>;

// --- Schemas de ID/DTO-chave mínimos (validação de fronteira) ---
export const UuidSchema = z.string().uuid();

export const PaginationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const ApiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.unknown()).optional(),
    requestId: z.string().min(1),
  }),
});

export const ApiSuccessEnvelopeSchema = <T extends z.ZodTypeAny>(data: T) => z.object({ data });

export const ApiListEnvelopeSchema = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    data: z.array(item),
    meta: z.object({
      page: z.number().int().min(1),
      pageSize: z.number().int().min(1).max(100),
      total: z.number().int().min(0),
    }),
  });

// --- Health (SPEC-shared v1.1.0 / SPEC-api §4.1) ---
export const HealthDtoSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    version: z.string().min(1),
    db: z.enum(['ok', 'error']),
    timestamp: z.string().datetime({ offset: true }),
  })
  .strict();
