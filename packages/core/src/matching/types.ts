/**
 * Tipos de domínio do matching determinístico — SPEC-core-matching §2-§6.
 * Sem IA/LLM/rede. Tipos compartilhados (ScoreBreakdown/Blocker) são reusados de @autojob/shared.
 */

import type { Blocker, ScoreBreakdown } from '@autojob/shared';

export type { Blocker, BlockerReason, ScoreBreakdown, ScoreDimension } from '@autojob/shared';

export const MATCHER_VERSION = '0.1.0';
export const TAXONOMY_VERSION = '0.1.0';
export const MATCH_RESULT_SCHEMA_VERSION = '1.0.0';

/** Categoria de requisito (SPEC §3). Consumidores tratam valores desconhecidos como abertos. */
export type RequirementCategory =
  | 'skill'
  | 'experience_years'
  | 'education'
  | 'certification'
  | 'language'
  | 'location'
  | 'work_mode'
  | 'authorization'
  | 'other';

export type RequirementLevel = 'required' | 'preferred';

/** Confiança da regra de extração (SPEC §3.1). */
export type Confidence = 'high' | 'medium' | 'low';

export type RequirementOrigin = 'title' | 'requirements_section' | 'description';

export interface RequirementEvidence {
  /** Trecho literal do anúncio que disparou a regra. */
  excerpt: string;
  /** Identificador da regra (ex.: "R-SKILL", "years_regex_pt"). */
  rule: string;
}

/** Requisito extraído do anúncio (SPEC §3). */
export interface ExtractedRequirement {
  /** Determinístico: sha256(jobId + '|' + texto normalizado).slice(0,16). */
  id: string;
  category: RequirementCategory;
  /** Trecho literal do anúncio (EX-2: nunca inventado). */
  text: string;
  /** Valor canônico quando a regra extraiu valor explícito (ex.: skill canônica, anos). */
  canonicalValue?: string;
  level: RequirementLevel;
  /** true => missing vira blocker (sujeito a confiança; ver §6/EL-3). */
  isHardGate: boolean;
  confidence: Confidence;
  origin: RequirementOrigin;
  evidence: RequirementEvidence;
}

export type MatchState = 'matched' | 'partial' | 'missing' | 'unknown';

export type MatchKind =
  | 'skill'
  | 'experience'
  | 'education'
  | 'certification'
  | 'language'
  | 'location'
  | 'other';

export interface MatchEvidence {
  kind: MatchKind;
  /** Id do item canônico do perfil (procedência; MT-3). */
  itemId: string;
  /** Evidência humana determinística (ex.: "skill 'typescript' confirmada no perfil"). */
  evidence: string;
}

/** Resultado do match de um requisito contra o perfil (SPEC §4). */
export interface RequirementMatch {
  requirementId: string;
  state: MatchState;
  /** Vazio quando missing/unknown. */
  matchedBy: MatchEvidence[];
  /** Frase PT-BR determinística (§7). */
  explanation: string;
}

export type EligibilityDecision = 'eligible' | 'review' | 'not_eligible';

export interface MatchWarning {
  code: string;
  message: string;
}

/** Saída completa do pipeline de matching (SPEC §5.2). */
export interface MatchResult {
  schemaVersion: string;
  matcherVersion: string;
  taxonomyVersion: string;
  jobId: string;
  /** sha256 do snapshot canônico usado (dedupe/reprodutibilidade). */
  profileSnapshotHash: string;
  /** ISO timestamp. */
  computedAt: string;
  requirements: ExtractedRequirement[];
  matches: RequirementMatch[];
  breakdown: ScoreBreakdown;
  matched: string[];
  partial: string[];
  missing: string[];
  blockers: Blocker[];
  eligibility: EligibilityDecision;
  /** Texto PT-BR completo, determinístico (§7). */
  explanation: string;
  /** Ex.: MATCHING_NO_REQUIREMENTS (EX-3). */
  warnings: MatchWarning[];
}

/** Pesos por dimensão (SC-1). Chaves estáveis; soma = 1.0. */
export interface MatchingWeights {
  required_skills: number;
  preferred_skills: number;
  experience_years: number;
  education: number;
  languages: number;
  location_workmode: number;
  certifications: number;
}

/** Config de matching (SPEC §5.1/§6). */
export interface MatchingConfig {
  weights: MatchingWeights;
  /** Default 70. */
  eligibleThreshold: number;
  /** Default 50. */
  reviewThreshold: number;
}

export const DEFAULT_MATCHING_WEIGHTS: Readonly<MatchingWeights> = Object.freeze({
  required_skills: 0.4,
  preferred_skills: 0.1,
  experience_years: 0.15,
  education: 0.1,
  languages: 0.1,
  location_workmode: 0.1,
  certifications: 0.05,
});

export const DEFAULT_MATCHING_CONFIG: Readonly<MatchingConfig> = Object.freeze({
  weights: DEFAULT_MATCHING_WEIGHTS,
  eligibleThreshold: 70,
  reviewThreshold: 50,
});
