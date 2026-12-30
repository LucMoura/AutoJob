/**
 * Tipos do planner determinístico de tailoring (T-0017 PR-2).
 * Sem IO/DB/relógio/aleatoriedade. Sem IA/LLM.
 *
 * Re-exporta contratos de @autojob/shared (fonte única) e define o snapshot
 * canônico mínimo consumido pelo planner (dados já confirmados).
 */

import type { PartialDate, TailoringMatchInput, TailoringConfig } from '@autojob/shared';

export type {
  TailoringConfig,
  TailoringHighlightOperation,
  TailoringMatchInput,
  TailoringMatchItemRef,
  TailoringMatchRequirement,
  TailoringMatchRequirementMatch,
  TailoringOperation,
  TailoringPlan,
  TailoringPlanTemplateRef,
  TailoringReorderOperation,
  TailoringSelectOperation,
  TailoringSelectReason,
  TailoringSetSummaryVariantOperation,
  TailoringTruncateOperation,
  TemplateDescriptor,
} from '@autojob/shared';

/** Contato canônico (selecionado quando existe; nunca inventado). */
export interface CanonicalContact {
  id: string;
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  links?: Array<{ label?: string; url: string }>;
}

/** Variante de resumo canônica (texto já existente/confirmado pelo usuário). */
export interface CanonicalSummaryVariant {
  id: string;
  text: string;
  isPrimary?: boolean;
}

export interface CanonicalSkill {
  id: string;
  name: string;
  nameNormalized?: string;
  canonicalName?: string;
  level?: string;
}

export interface CanonicalExperience {
  id: string;
  company: string;
  role: string;
  location?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  isCurrent?: boolean;
  /** Bullets literais (texto canônico; planner NÃO altera texto). */
  bullets: string[];
  /** Nomes canônicos de skills mencionadas neste item (do dado confirmado). */
  skillsMentioned?: string[];
}

export interface CanonicalEducation {
  id: string;
  institution: string;
  degree?: string;
  fieldOfStudy?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
}

export interface CanonicalCertification {
  id: string;
  name: string;
  issuer?: string;
  issuedAt?: PartialDate;
  expiresAt?: PartialDate;
  credentialId?: string;
}

export interface CanonicalLanguage {
  id: string;
  language: string;
  languageNormalized?: string;
  proficiency?: string;
}

export interface CanonicalProject {
  id: string;
  name: string;
  description?: string;
  url?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  skillsMentioned?: string[];
}

/**
 * Snapshot canônico confirmado do perfil (entrada pura do planner).
 * Contém apenas dados confirmados; sem acesso a DB.
 */
export interface CanonicalProfileSnapshot {
  profileId: string;
  resumeOriginalId: string;
  contact?: CanonicalContact | null;
  summaryVariants: CanonicalSummaryVariant[];
  skills: CanonicalSkill[];
  experiences: CanonicalExperience[];
  educations: CanonicalEducation[];
  certifications: CanonicalCertification[];
  languages: CanonicalLanguage[];
  projects: CanonicalProject[];
}

export interface TailoringTemplateRef {
  id: string;
  version: string;
}

/** Input puro do buildTailoringPlan. */
export interface BuildTailoringPlanInput {
  planId: string;
  /** ISO-8601 injetado (determinismo / sem relógio). */
  createdAt: string;
  profile: CanonicalProfileSnapshot;
  /** Match mínimo compatível (SPEC-core-matching / TailoringMatchInput). */
  match: TailoringMatchInput;
  jobAnalysisId: string;
  config: TailoringConfig;
  template: TailoringTemplateRef;
  /** Override opcional; default = match.jobId. */
  jobId?: string;
}
