import { z } from 'zod';
import { ResumeOriginalStatus } from './enums.js';
import { tryNormalizeProfileLinkUrl } from './links.js';
import {
  LanguageProficiencySchema,
  PartialDateSchema,
  ParsedResumeSchema,
  SkillLevelSchema,
  SourceRefSchema,
  type ParsedCertification,
  type ParsedEducation,
  type ParsedExperience,
  type ParsedLanguage,
  type ParsedProject,
  type ParsedResume,
  type ParsedSkill,
  type SourceRef,
} from './resume.js';
import { MAX_REVIEW_OPERATIONS } from './constants.js';
import type { ResumeOriginalDto } from './types.js';

export type ResumeReviewSection =
  'summary' | 'skills' | 'experiences' | 'educations' | 'certifications' | 'languages' | 'projects';
export type ReviewDecision = 'pending' | 'accepted' | 'rejected';
export type ReviewOrigin = 'parsed' | 'user_provided';

export const ResumeReviewSectionSchema = z.enum([
  'summary',
  'skills',
  'experiences',
  'educations',
  'certifications',
  'languages',
  'projects',
]);
export const ReviewDecisionSchema = z.enum(['pending', 'accepted', 'rejected']);
export const ReviewOriginSchema = z.enum(['parsed', 'user_provided']);

/** Dados do item sem procedência/flags (procedência fica no ReviewItem). */
export type ReviewItemData<T> = Omit<T, 'refs' | 'needsReview'>;

export interface ReviewItem<T> {
  id: string;
  data: ReviewItemData<T>;
  sourceRefs: SourceRef[];
  origin: ReviewOrigin;
  editedByUser: boolean;
  needsReview: boolean;
  decision: ReviewDecision;
}

export interface ReviewProfile {
  fullName: string;
  email: string;
  phone?: string;
  location?: string;
  headline?: string;
  authorizationStatus?: string;
  links: { label?: string; url: string }[];
  editedByUser: boolean;
  needsReview: boolean;
  decision: 'pending' | 'accepted';
}

export interface ResumeReviewState {
  profile: ReviewProfile;
  summary?: ReviewItem<{ text: string }>;
  skills: ReviewItem<ParsedSkill>[];
  experiences: ReviewItem<ParsedExperience>[];
  educations: ReviewItem<ParsedEducation>[];
  certifications: ReviewItem<ParsedCertification>[];
  languages: ReviewItem<ParsedLanguage>[];
  projects: ReviewItem<ParsedProject>[];
  warningsAcknowledged: boolean;
}

export interface ResumeDraftData {
  schemaVersion: string;
  parsedResume: ParsedResume;
  review: ResumeReviewState;
}

export interface ResumeReviewDto {
  resume: ResumeOriginalDto;
  sizeBytes: number;
  parserVersion?: string;
  reviewRevision: number;
  parsedResume?: ParsedResume;
  review?: ResumeReviewState;
  error?: { code: string; message: string };
}

export interface ResumeListItemDto {
  id: string;
  status: ResumeOriginalStatus;
  fileName: string;
  mimeType: string;
  parsedAt?: string;
  warningsCount: number;
  createdAt: string;
}

export interface ResumeListMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface ResumeListDto {
  data: ResumeListItemDto[];
  meta: ResumeListMeta;
}

// --- Link schemas ---
export const ProfileLinkInputSchema = z
  .object({
    label: z.string().trim().min(1).max(100).optional(),
    url: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .superRefine((v, ctx) => {
        if (tryNormalizeProfileLinkUrl(v) === null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'URL de link inválida', path: [] });
        }
      })
      .transform((v) => tryNormalizeProfileLinkUrl(v) as string),
  })
  .strict();

export const ProfileLinkSchema = z
  .object({
    label: z.string().trim().min(1).max(100).optional(),
    url: z.string().url().min(1).max(2048),
  })
  .strict();

// --- Profile schemas ---
export const ReviewProfileSchema = z
  .object({
    fullName: z.string().max(200),
    email: z.string().max(254),
    phone: z.string().min(1).max(50).optional(),
    location: z.string().min(1).max(200).optional(),
    headline: z.string().min(1).max(200).optional(),
    authorizationStatus: z.string().min(1).max(200).optional(),
    links: z.array(ProfileLinkSchema).max(20),
    editedByUser: z.boolean(),
    needsReview: z.boolean(),
    decision: z.enum(['pending', 'accepted']),
  })
  .strict();

const OptionalTrimmedString = (max: number) => z.string().trim().min(1).max(max);

export const ReviewProfilePatchSchema = z
  .object({
    fullName: z.string().trim().max(200).optional(),
    email: z
      .string()
      .trim()
      .max(254)
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), { message: 'Invalid email' })
      .optional(),
    phone: OptionalTrimmedString(50).nullable().optional(),
    location: OptionalTrimmedString(200).nullable().optional(),
    headline: OptionalTrimmedString(200).nullable().optional(),
    authorizationStatus: OptionalTrimmedString(200).nullable().optional(),
    links: z.array(ProfileLinkInputSchema).max(20).nullable().optional(),
  })
  .strict()
  .refine((obj) => Object.keys(obj).length > 0, { message: 'At least one field is required' });

// --- Item data/patch/input schemas ---

const NonEmptyTrimmed = (max: number) => z.string().trim().min(1).max(max);
const OptionalNullableTrimmed = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().min(1).max(max).nullable().optional(),
  );

export const SummaryItemDataSchema = z
  .object({ text: z.string().trim().min(1).max(4000) })
  .strict();
export const SummaryItemPatchSchema = z
  .object({ text: z.string().trim().min(1).max(4000).optional() })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' });
export const SummaryItemInputSchema = SummaryItemDataSchema;

const PartialDatePatchSchema = PartialDateSchema.nullable().optional();

export const SkillItemDataSchema = z
  .object({
    name: NonEmptyTrimmed(200),
    nameNormalized: z.string().trim().min(1).optional(),
    canonicalName: z.string().trim().min(1).optional(),
    level: SkillLevelSchema.optional(),
  })
  .strict();
export const SkillItemPatchSchema = z
  .object({
    name: NonEmptyTrimmed(200).optional(),
    level: SkillLevelSchema.nullable().optional(),
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' });
export const SkillItemInputSchema = z
  .object({
    name: NonEmptyTrimmed(200),
    level: SkillLevelSchema.optional(),
  })
  .strict();

export const ExperienceItemDataSchema = z
  .object({
    company: NonEmptyTrimmed(300),
    role: NonEmptyTrimmed(300),
    location: z.string().trim().min(1).max(200).optional(),
    startDate: PartialDateSchema.optional(),
    endDate: PartialDateSchema.optional(),
    isCurrent: z.boolean(),
    bullets: z.array(z.string().trim().min(1).max(2000)).max(100),
    skillsMentioned: z.array(z.string().trim().min(1).max(200)).max(100),
  })
  .strict();
export const ExperienceItemPatchSchema = z
  .object({
    company: NonEmptyTrimmed(300).optional(),
    role: NonEmptyTrimmed(300).optional(),
    location: OptionalNullableTrimmed(200),
    startDate: PartialDatePatchSchema,
    endDate: PartialDatePatchSchema,
    isCurrent: z.boolean().optional(),
    bullets: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
    skillsMentioned: z.array(z.string().trim().min(1).max(200)).max(100).nullable().optional(),
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' });
export const ExperienceItemInputSchema = z
  .object({
    company: NonEmptyTrimmed(300),
    role: NonEmptyTrimmed(300),
    location: OptionalNullableTrimmed(200),
    startDate: PartialDatePatchSchema,
    endDate: PartialDatePatchSchema,
    isCurrent: z.boolean().default(false),
    bullets: z.array(z.string().trim().min(1).max(2000)).max(100).default([]),
    skillsMentioned: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
  })
  .strict();

export const EducationItemDataSchema = z
  .object({
    institution: NonEmptyTrimmed(300),
    degree: z.string().trim().min(1).max(200).optional(),
    fieldOfStudy: z.string().trim().min(1).max(200).optional(),
    startDate: PartialDateSchema.optional(),
    endDate: PartialDateSchema.optional(),
  })
  .strict();
export const EducationItemPatchSchema = z
  .object({
    institution: NonEmptyTrimmed(300).optional(),
    degree: OptionalNullableTrimmed(200),
    fieldOfStudy: OptionalNullableTrimmed(200),
    startDate: PartialDatePatchSchema,
    endDate: PartialDatePatchSchema,
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' });
export const EducationItemInputSchema = z
  .object({
    institution: NonEmptyTrimmed(300),
    degree: OptionalNullableTrimmed(200),
    fieldOfStudy: OptionalNullableTrimmed(200),
    startDate: PartialDatePatchSchema,
    endDate: PartialDatePatchSchema,
  })
  .strict();

export const CertificationItemDataSchema = z
  .object({
    name: NonEmptyTrimmed(300),
    issuer: z.string().trim().min(1).max(200).optional(),
    issuedAt: PartialDateSchema.optional(),
    expiresAt: PartialDateSchema.optional(),
    credentialId: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export const CertificationItemPatchSchema = z
  .object({
    name: NonEmptyTrimmed(300).optional(),
    issuer: OptionalNullableTrimmed(200),
    issuedAt: PartialDatePatchSchema,
    expiresAt: PartialDatePatchSchema,
    credentialId: OptionalNullableTrimmed(200),
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' });
export const CertificationItemInputSchema = z
  .object({
    name: NonEmptyTrimmed(300),
    issuer: OptionalNullableTrimmed(200),
    issuedAt: PartialDatePatchSchema,
    expiresAt: PartialDatePatchSchema,
    credentialId: OptionalNullableTrimmed(200),
  })
  .strict();

export const LanguageItemDataSchema = z
  .object({
    language: NonEmptyTrimmed(100),
    languageNormalized: z.string().trim().min(1).optional(),
    proficiency: LanguageProficiencySchema.optional(),
  })
  .strict();
export const LanguageItemPatchSchema = z
  .object({
    language: NonEmptyTrimmed(100).optional(),
    proficiency: LanguageProficiencySchema.nullable().optional(),
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' });
export const LanguageItemInputSchema = z
  .object({
    language: NonEmptyTrimmed(100),
    proficiency: LanguageProficiencySchema.optional(),
  })
  .strict();

export const ProjectItemDataSchema = z
  .object({
    name: NonEmptyTrimmed(300),
    description: z.string().trim().min(1).max(2000).optional(),
    url: z.string().url().min(1).max(2048).optional(),
    startDate: PartialDateSchema.optional(),
    endDate: PartialDateSchema.optional(),
    skillsMentioned: z.array(z.string().trim().min(1).max(200)).max(100),
  })
  .strict();
export const ProjectItemPatchSchema = z
  .object({
    name: NonEmptyTrimmed(300).optional(),
    description: OptionalNullableTrimmed(2000),
    url: z
      .union([
        z
          .string()
          .trim()
          .min(1)
          .max(2048)
          .url()
          .refine((v) => v.startsWith('https://') || v.startsWith('http://'), {
            message: 'URL must be http/https',
          }),
        z.null(),
      ])
      .optional(),
    startDate: PartialDatePatchSchema,
    endDate: PartialDatePatchSchema,
    skillsMentioned: z.array(z.string().trim().min(1).max(200)).max(100).nullable().optional(),
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' });
export const ProjectItemInputSchema = z
  .object({
    name: NonEmptyTrimmed(300),
    description: OptionalNullableTrimmed(2000),
    url: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .url()
      .refine((v) => v.startsWith('https://') || v.startsWith('http://'), {
        message: 'URL must be http/https',
      })
      .optional(),
    startDate: PartialDatePatchSchema,
    endDate: PartialDatePatchSchema,
    skillsMentioned: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
  })
  .strict();

// --- Review item/state schemas ---

export function reviewItemSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z
    .object({
      id: z.string().uuid(),
      data: dataSchema,
      sourceRefs: z.array(SourceRefSchema),
      origin: ReviewOriginSchema,
      editedByUser: z.boolean(),
      needsReview: z.boolean(),
      decision: ReviewDecisionSchema,
    })
    .strict();
}

export const ReviewItemSchema = reviewItemSchema;

export const ResumeReviewStateSchema = z
  .object({
    profile: ReviewProfileSchema,
    summary: reviewItemSchema(SummaryItemDataSchema).optional(),
    skills: z.array(reviewItemSchema(SkillItemDataSchema)),
    experiences: z.array(reviewItemSchema(ExperienceItemDataSchema)),
    educations: z.array(reviewItemSchema(EducationItemDataSchema)),
    certifications: z.array(reviewItemSchema(CertificationItemDataSchema)),
    languages: z.array(reviewItemSchema(LanguageItemDataSchema)),
    projects: z.array(reviewItemSchema(ProjectItemDataSchema)),
    warningsAcknowledged: z.boolean(),
  })
  .strict();

export const ResumeDraftDataSchema = z
  .object({
    schemaVersion: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/),
    parsedResume: ParsedResumeSchema,
    review: ResumeReviewStateSchema,
  })
  .strict();

// --- Operations / requests ---

export const ReviewOperationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('update-profile'), patch: ReviewProfilePatchSchema }).strict(),
  z.object({ op: z.literal('decide-profile'), decision: z.literal('accepted') }).strict(),
  z.object({ op: z.literal('acknowledge-warnings') }).strict(),
  z
    .object({
      op: z.literal('update-item'),
      section: ResumeReviewSectionSchema,
      itemId: z.string().uuid(),
      patch: z.record(z.unknown()),
    })
    .strict(),
  z
    .object({
      op: z.literal('decide-item'),
      section: ResumeReviewSectionSchema,
      itemId: z.string().uuid(),
      decision: z.enum(['accepted', 'rejected']),
    })
    .strict(),
  z
    .object({
      op: z.literal('add-item'),
      section: ResumeReviewSectionSchema,
      value: z.record(z.unknown()),
    })
    .strict(),
  z
    .object({
      op: z.literal('remove-item'),
      section: ResumeReviewSectionSchema,
      itemId: z.string().uuid(),
    })
    .strict(),
]);

export type ReviewOperation = z.infer<typeof ReviewOperationSchema>;

export const ResumeReviewPatchRequestSchema = z
  .object({
    expectedRevision: z.number().int().min(0),
    operations: z.array(ReviewOperationSchema).min(1).max(MAX_REVIEW_OPERATIONS),
  })
  .strict();

export type ResumeReviewPatchRequest = z.infer<typeof ResumeReviewPatchRequestSchema>;

export const ConfirmResumeRequestSchema = z
  .object({ expectedRevision: z.number().int().min(0) })
  .strict();

export type ConfirmResumeRequest = z.infer<typeof ConfirmResumeRequestSchema>;

// Helper: select patch/input schema by section (used by API service layer)
export const SECTION_ITEM_PATCH_SCHEMAS = {
  summary: SummaryItemPatchSchema,
  skills: SkillItemPatchSchema,
  experiences: ExperienceItemPatchSchema,
  educations: EducationItemPatchSchema,
  certifications: CertificationItemPatchSchema,
  languages: LanguageItemPatchSchema,
  projects: ProjectItemPatchSchema,
} as const;

export const SECTION_ITEM_INPUT_SCHEMAS = {
  summary: SummaryItemInputSchema,
  skills: SkillItemInputSchema,
  experiences: ExperienceItemInputSchema,
  educations: EducationItemInputSchema,
  certifications: CertificationItemInputSchema,
  languages: LanguageItemInputSchema,
  projects: ProjectItemInputSchema,
} as const;

export const SECTION_ITEM_DATA_SCHEMAS = {
  summary: SummaryItemDataSchema,
  skills: SkillItemDataSchema,
  experiences: ExperienceItemDataSchema,
  educations: EducationItemDataSchema,
  certifications: CertificationItemDataSchema,
  languages: LanguageItemDataSchema,
  projects: ProjectItemDataSchema,
} as const;

export type ReviewProfilePatch = z.infer<typeof ReviewProfilePatchSchema>;
export type ProfileLinkInput = z.infer<typeof ProfileLinkInputSchema>;
export type ProfileLink = z.infer<typeof ProfileLinkSchema>;
export type SummaryItemData = z.infer<typeof SummaryItemDataSchema>;
export type SkillItemData = z.infer<typeof SkillItemDataSchema>;
export type ExperienceItemData = z.infer<typeof ExperienceItemDataSchema>;
export type EducationItemData = z.infer<typeof EducationItemDataSchema>;
export type CertificationItemData = z.infer<typeof CertificationItemDataSchema>;
export type LanguageItemData = z.infer<typeof LanguageItemDataSchema>;
export type ProjectItemData = z.infer<typeof ProjectItemDataSchema>;
