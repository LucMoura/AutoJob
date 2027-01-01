/**
 * Matching determinístico de requisitos vs perfil + scoring + elegibilidade.
 * SPEC-core-matching §4-§7. Sem IA/LLM/rede.
 */

import { createHash } from 'node:crypto';
import { AppError, ErrorCode } from '@autojob/shared';
import type { Blocker, BlockerReason, ScoreBreakdown, ScoreDimension } from '@autojob/shared';
import { canonicalJson } from '../resume/tailoring/hash.js';
import {
  areSkillsRelated,
  getDefaultSkillsTaxonomy,
  normalizeForMatch,
} from './taxonomy/skills.js';
import type { SkillsTaxonomy } from './taxonomy/skills.js';
import type { CanonicalProfileSnapshot } from '../resume/tailoring/types.js';
import {
  DEFAULT_MATCHING_CONFIG,
  MATCH_RESULT_SCHEMA_VERSION,
  MATCHER_VERSION,
  TAXONOMY_VERSION,
} from './types.js';
import type {
  Confidence,
  EligibilityDecision,
  ExtractedRequirement,
  MatchEvidence,
  MatchResult,
  MatchState,
  MatchWarning,
  MatchingConfig,
  MatchingWeights,
  RequirementMatch,
} from './types.js';

/** Perfil de entrada para matching (superset compatível com CanonicalProfileSnapshot). */
export interface MatchingProfile extends CanonicalProfileSnapshot {
  /** Declaração explícita de autorização de trabalho. */
  workAuthorization?: 'authorized' | 'not_authorized' | 'unknown';
  /** Localização canônica do perfil (texto livre; ex.: "São Paulo, SP"). */
  location?: string;
  /** Modalidades aceitas (ex.: ['remote','hybrid']). */
  preferredWorkModes?: string[];
}

export interface MatchRequirementsOptions {
  taxonomy?: SkillsTaxonomy;
  /** Data de referência ISO (YYYY-MM-DD ou ISO datetime) para validade de certificações. */
  asOf?: string;
}

export interface BuildMatchResultInput {
  jobId: string;
  profile: MatchingProfile;
  requirements: ExtractedRequirement[];
  /** ISO timestamp injetado (determinismo). */
  computedAt: string;
  /** Hash do snapshot canônico usado. Se omitido, calculado do profile. */
  profileSnapshotHash?: string;
  config?: MatchingConfig;
  taxonomy?: SkillsTaxonomy;
  /** Data de referência ISO para validade de certificações. */
  asOf?: string;
  /** Quando true (default), exige perfil confirmado; false desabilita checagem. */
  profileConfirmed?: boolean;
}

export interface ScoreMatchInput {
  requirements: ExtractedRequirement[];
  matches: RequirementMatch[];
  config?: MatchingConfig;
}

export interface ScoreMatchResult {
  breakdown: ScoreBreakdown;
  matched: string[];
  partial: string[];
  missing: string[];
  blockers: Blocker[];
  eligibility: EligibilityDecision;
  explanation: string;
  warnings: MatchWarning[];
}

const WEIGHT_KEYS: Array<keyof MatchingWeights> = [
  'required_skills',
  'preferred_skills',
  'experience_years',
  'education',
  'languages',
  'location_workmode',
  'certifications',
];

function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Hash determinístico do snapshot canônico do perfil (SC/MT reprodutibilidade). */
export function computeProfileSnapshotHash(profile: CanonicalProfileSnapshot): string {
  return sha256Hex(canonicalJson(profile));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Valida config (SC-1, EL-1). Lança MATCHING_CONFIG_INVALID quando inválida. */
export function validateMatchingConfig(config: MatchingConfig): MatchingConfig {
  const ctx = { config };
  if (!config || typeof config !== 'object') {
    throw invalidConfig('config ausente ou inválida', ctx);
  }
  const { weights, eligibleThreshold, reviewThreshold } = config as MatchingConfig;

  if (!weights || typeof weights !== 'object') {
    throw invalidConfig('weights ausente', ctx);
  }
  let sum = 0;
  for (const key of WEIGHT_KEYS) {
    const v = (weights as unknown as Record<string, unknown>)[key];
    if (!isFiniteNumber(v) || v < 0 || v > 1) {
      throw invalidConfig(`peso inválido para '${key}'`, { ...ctx, key, value: v });
    }
    sum += v;
  }
  // rejeita chaves extras? não precisa; mas garante que não tem NaN. Soma deve ser 1.0.
  if (Math.abs(sum - 1) > 1e-6) {
    throw invalidConfig('soma dos pesos deve ser 1.0', { ...ctx, sum });
  }

  if (!isIntegerInRange(eligibleThreshold, 0, 100)) {
    throw invalidConfig('eligibleThreshold deve ser inteiro entre 0 e 100', ctx);
  }
  if (!isIntegerInRange(reviewThreshold, 0, 100)) {
    throw invalidConfig('reviewThreshold deve ser inteiro entre 0 e 100', ctx);
  }
  if (reviewThreshold > eligibleThreshold) {
    throw invalidConfig('reviewThreshold deve ser <= eligibleThreshold', ctx);
  }

  // Retorna cópia normalizada (apenas chaves conhecidas) para determinismo.
  const normalizedWeights: MatchingWeights = {
    required_skills: weights.required_skills,
    preferred_skills: weights.preferred_skills,
    experience_years: weights.experience_years,
    education: weights.education,
    languages: weights.languages,
    location_workmode: weights.location_workmode,
    certifications: weights.certifications,
  };
  return {
    weights: normalizedWeights,
    eligibleThreshold,
    reviewThreshold,
  };
}

function invalidConfig(message: string, details: Record<string, unknown>): AppError {
  return new AppError({
    code: ErrorCode.MATCHING_CONFIG_INVALID,
    message: `Config de matching inválida: ${message}`,
    statusCode: 500,
    retryable: false,
    details,
  });
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function assertProfileConfirmed(profile: MatchingProfile, profileConfirmed?: boolean): void {
  // Se o chamador informou explicitamente, respeitamos. Caso contrário, não bloqueamos aqui
  // (a confirmação é controlada pelo fluxo resume/DB) — exceto se profile vier marcado como não confirmado.
  const explicit =
    (profile as unknown as { confirmed?: boolean; isConfirmed?: boolean }).isConfirmed ??
    (profile as unknown as { confirmed?: boolean }).confirmed;
  const confirmed = profileConfirmed ?? explicit;
  if (confirmed === false) {
    throw new AppError({
      code: ErrorCode.MATCHING_PROFILE_NOT_CONFIRMED,
      message: 'Perfil sem revisão confirmada',
      statusCode: 409,
      retryable: false,
      details: { profileId: (profile as { profileId?: string }).profileId },
    });
  }
}

function norm(value: string | undefined | null): string {
  if (!value) return '';
  return normalizeForMatch(value);
}

function uniq<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function profileSkillTokens(
  profile: MatchingProfile,
): Array<{ itemId: string; tokens: Set<string> }> {
  return profile.skills.map((s) => {
    const tokens = new Set<string>();
    const candidates = [s.canonicalName, s.nameNormalized, s.name];
    for (const c of candidates) {
      const n = norm(c);
      if (n) tokens.add(n);
    }
    return { itemId: s.id, tokens };
  });
}

function findProfileSkillByCanonical(
  profile: MatchingProfile,
  canonical: string,
  taxonomy: SkillsTaxonomy,
): { itemId: string; evidence: string } | null {
  const target = norm(canonical);
  if (!target) return null;
  const entry = taxonomy.byCanonical.get(target);
  // Gather all acceptable normalized names for this canonical (canonical + synonyms).
  const accepted = new Set<string>([target]);
  if (entry) {
    for (const syn of entry.synonyms) accepted.add(norm(syn));
  }

  for (const skill of profile.skills) {
    const candidates = [skill.canonicalName, skill.nameNormalized, skill.name]
      .map((c) => norm(c))
      .filter(Boolean);
    for (const c of candidates) {
      if (accepted.has(c)) {
        return {
          itemId: skill.id,
          evidence: `skill '${entry?.label ?? canonical}' confirmada no perfil (${skill.name})`,
        };
      }
      // Also allow that the profile stored the canonical directly.
      if (c === target) {
        return {
          itemId: skill.id,
          evidence: `skill '${entry?.label ?? canonical}' confirmada no perfil (${skill.name})`,
        };
      }
    }
  }
  return null;
}

function findRelatedProfileSkill(
  profile: MatchingProfile,
  canonical: string,
  taxonomy: SkillsTaxonomy,
): { itemId: string; evidence: string; relatedCanonical: string } | null {
  const target = norm(canonical);
  const targetEntry = taxonomy.byCanonical.get(target);
  // Look for any profile skill that is related (1 hop) to target.
  for (const skill of profile.skills) {
    const candidates = [skill.canonicalName, skill.nameNormalized, skill.name]
      .map((c) => norm(c))
      .filter(Boolean);
    for (const c of candidates) {
      // direct related via taxonomy graph
      if (areSkillsRelated(taxonomy, target, c)) {
        const relatedEntry = taxonomy.byCanonical.get(c);
        return {
          itemId: skill.id,
          relatedCanonical: c,
          evidence: `skill '${relatedEntry?.label ?? skill.name}' no perfil é relacionada a '${targetEntry?.label ?? canonical}'`,
        };
      }
      // also check: profile skill token is canonical of an entry that is related
      const profileEntry = taxonomy.byCanonical.get(c);
      if (profileEntry && areSkillsRelated(taxonomy, target, profileEntry.canonical)) {
        return {
          itemId: skill.id,
          relatedCanonical: profileEntry.canonical,
          evidence: `skill '${profileEntry.label}' no perfil é relacionada a '${targetEntry?.label ?? canonical}'`,
        };
      }
    }
  }
  return null;
}

function matchSkillRequirement(
  req: ExtractedRequirement,
  profile: MatchingProfile,
  taxonomy: SkillsTaxonomy,
): RequirementMatch {
  const canonical = norm(req.canonicalValue) || norm(req.text);
  // Try direct canonical match.
  if (canonical) {
    const direct = findProfileSkillByCanonical(profile, canonical, taxonomy);
    if (direct) {
      return {
        requirementId: req.id,
        state: 'matched',
        matchedBy: [{ kind: 'skill', itemId: direct.itemId, evidence: direct.evidence }],
        explanation: `Você possui ${taxonomy.byCanonical.get(canonical)?.label ?? req.text} no perfil.`,
      };
    }
    // Partial via related (1 hop, TX related).
    const related = findRelatedProfileSkill(profile, canonical, taxonomy);
    if (related) {
      return {
        requirementId: req.id,
        state: 'partial',
        matchedBy: [{ kind: 'skill', itemId: related.itemId, evidence: related.evidence }],
        explanation: `Correspondência parcial: perfil possui ${related.relatedCanonical} (relacionada a ${taxonomy.byCanonical.get(canonical)?.label ?? req.text}).`,
      };
    }
  }

  // Fallback: try to detect skill from requirement text against profile skill names directly.
  // (for non-taxonomy skills; MT-3 still holds because we reference profile itemId)
  const reqNorm = norm(req.text);
  if (reqNorm) {
    for (const skill of profile.skills) {
      const candidates = [skill.canonicalName, skill.nameNormalized, skill.name].map((c) =>
        norm(c),
      );
      if (
        candidates.some((c) => c && (c === reqNorm || reqNorm.includes(c) || c.includes(reqNorm)))
      ) {
        return {
          requirementId: req.id,
          state: 'matched',
          matchedBy: [
            {
              kind: 'skill',
              itemId: skill.id,
              evidence: `skill '${skill.name}' confirmada no perfil`,
            },
          ],
          explanation: `Você possui ${skill.name} no perfil.`,
        };
      }
    }
  }

  return {
    requirementId: req.id,
    state: 'missing',
    matchedBy: [],
    explanation: `Skill não encontrada no perfil: ${req.text}.`,
  };
}

interface MonthInterval {
  start: number; // months since year 0
  end: number; // exclusive
}

function toMonthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function parsePartialDateToMonth(
  date: { year?: number; month?: number; day?: number } | undefined,
  isEnd: boolean,
  asOf: Date,
): number | null {
  if (!date || !date.year || !Number.isInteger(date.year)) return null;
  const year = date.year;
  const month = date.month && Number.isInteger(date.month) ? date.month : isEnd ? 12 : 1;
  // day ignored for month granularity
  return toMonthIndex(year, month) + (isEnd ? 1 : 0); // end exclusive
}

function getExperienceInterval(
  exp: MatchingProfile['experiences'][number],
  asOf: Date,
): MonthInterval | null {
  const start = parsePartialDateToMonth(exp.startDate, false, asOf);
  if (start === null) return null;
  let end: number | null;
  if (exp.isCurrent || !exp.endDate || !exp.endDate.year) {
    end = toMonthIndex(asOf.getUTCFullYear(), asOf.getUTCMonth() + 1) + 1;
  } else {
    end = parsePartialDateToMonth(exp.endDate, true, asOf);
  }
  if (end === null) return null;
  if (end < start) return null;
  return { start, end };
}

function unionMonths(intervals: MonthInterval[]): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  let total = 0;
  let curStart = sorted[0]!.start;
  let curEnd = sorted[0]!.end;
  for (let i = 1; i < sorted.length; i++) {
    const it = sorted[i]!;
    if (it.start <= curEnd) {
      if (it.end > curEnd) curEnd = it.end;
    } else {
      total += Math.max(0, curEnd - curStart);
      curStart = it.start;
      curEnd = it.end;
    }
  }
  total += Math.max(0, curEnd - curStart);
  return total;
}

function experienceMentionsAnySkill(
  exp: MatchingProfile['experiences'][number],
  skillCanonicals: Set<string>,
  taxonomy: SkillsTaxonomy,
): boolean {
  // check skillsMentioned
  for (const s of exp.skillsMentioned ?? []) {
    const n = norm(s);
    if (!n) continue;
    if (skillCanonicals.has(n)) return true;
    // also check taxonomy canonical resolution
    for (const target of skillCanonicals) {
      if (n === target || areSkillsRelated(taxonomy, n, target)) return true;
      // synonym/canonical equivalence: see if n maps to same entry as target
      const entry = taxonomy.byCanonical.get(n);
      if (entry && skillCanonicals.has(entry.canonical)) return true;
    }
  }
  // check role/bullets text for the skill tokens
  const haystack = norm([exp.role, exp.company, ...(exp.bullets ?? [])].join(' '));
  for (const target of skillCanonicals) {
    const entry = taxonomy.byCanonical.get(target);
    const tokens = [target, ...(entry?.synonyms ?? [])];
    for (const t of tokens) {
      const nt = norm(t);
      if (!nt) continue;
      // word boundary check
      const re = new RegExp(`(?:^|[^a-z0-9+#])${escapeRegex(nt)}(?:$|[^a-z0-9+#])`, 'i');
      if (re.test(haystack)) return true;
    }
  }
  return false;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSkillHintsFromRequirementText(
  req: ExtractedRequirement,
  taxonomy: SkillsTaxonomy,
): Set<string> {
  const hints = new Set<string>();
  // Look for taxonomy skills mentioned in the requirement text.
  // Avoid matching the number itself; use taxonomy scan.
  const text = req.text;
  for (const entry of taxonomy.entries) {
    // skip very generic? no, deterministic.
    const nText = norm(text);
    const tokens = [entry.canonical, ...entry.synonyms];
    let found = false;
    for (const t of tokens) {
      const nt = norm(t);
      if (!nt) continue;
      const re = new RegExp(`(?:^|[^a-z0-9+#])${escapeRegex(nt)}(?:$|[^a-z0-9+#])`, 'i');
      if (re.test(nText)) {
        found = true;
        break;
      }
    }
    if (found) hints.add(entry.canonical);
  }
  return hints;
}

function matchExperienceYearsRequirement(
  req: ExtractedRequirement,
  profile: MatchingProfile,
  taxonomy: SkillsTaxonomy,
  asOf: Date,
): RequirementMatch {
  const requiredYears = Number.parseFloat(req.canonicalValue ?? '');
  if (!Number.isFinite(requiredYears) || requiredYears <= 0) {
    return {
      requirementId: req.id,
      state: 'unknown',
      matchedBy: [],
      explanation: `Não foi possível interpretar os anos de experiência exigidos: ${req.text}.`,
    };
  }

  const skillHints = extractSkillHintsFromRequirementText(req, taxonomy);
  let relevantExps = profile.experiences;
  let filtered = false;
  if (skillHints.size > 0) {
    const filteredExps = profile.experiences.filter((exp) =>
      experienceMentionsAnySkill(exp, skillHints, taxonomy),
    );
    if (filteredExps.length > 0) {
      relevantExps = filteredExps;
      filtered = true;
    }
    // If hints exist but no experience mentions them, fall back to total? No - that would over-credit.
    // Keep filteredExps (possibly empty) => 0 years, which is honest.
    if (filteredExps.length === 0) {
      relevantExps = [];
      filtered = true;
    }
  }

  const intervals: MonthInterval[] = [];
  const evidenceItems: MatchEvidence[] = [];
  for (const exp of relevantExps) {
    const interval = getExperienceInterval(exp, asOf);
    if (interval) {
      intervals.push(interval);
      // evidence only for experiences that contributed (we'll include all relevant with interval)
    }
  }
  const totalMonths = unionMonths(intervals);
  const totalYears = totalMonths / 12;

  // pick representative itemIds for evidence (those with intervals)
  for (const exp of relevantExps) {
    const interval = getExperienceInterval(exp, asOf);
    if (!interval) continue;
    evidenceItems.push({
      kind: 'experience',
      itemId: exp.id,
      evidence: `experiência '${exp.role}' em '${exp.company}' contabilizada (${formatIntervalYears(interval)})`,
    });
  }

  const ratio = totalYears / requiredYears;
  const scope = filtered ? ' na área exigida' : '';
  if (ratio >= 1) {
    return {
      requirementId: req.id,
      state: 'matched',
      matchedBy: evidenceItems.slice(0, 10), // cap for sanity
      explanation: `Você possui ${formatYears(totalYears)} de experiência${scope} (exigido: ${formatYears(requiredYears)}).`,
    };
  }
  if (ratio >= 0.7) {
    return {
      requirementId: req.id,
      state: 'partial',
      matchedBy: evidenceItems.slice(0, 10),
      explanation: `Experiência parcial${scope}: ${formatYears(totalYears)} de ${formatYears(requiredYears)} exigidos.`,
    };
  }
  return {
    requirementId: req.id,
    state: 'missing',
    matchedBy: [],
    explanation: `Experiência insuficiente${scope}: ${formatYears(totalYears)} de ${formatYears(requiredYears)} exigidos.`,
  };
}

function formatIntervalYears(interval: MonthInterval): string {
  const months = Math.max(0, interval.end - interval.start);
  const years = months / 12;
  return formatYears(years);
}

function formatYears(years: number): string {
  const rounded = Math.round(years * 10) / 10;
  if (Math.abs(rounded - Math.round(rounded)) < 0.05) {
    const n = Math.round(rounded);
    return `${n} ${n === 1 ? 'ano' : 'anos'}`;
  }
  return `${rounded.toFixed(1)} anos`;
}

const DEGREE_RANK: Record<string, number> = {
  technical: 1,
  tecnico: 1,
  bachelor: 2,
  bacharel: 2,
  licenciatura: 2,
  tecnologo: 2,
  postgraduate: 3,
  pos: 3,
  mba: 3,
  specialization: 3,
  master: 4,
  mestrado: 4,
  phd: 5,
  doutorado: 5,
  doctorate: 5,
};

function detectDegreeRank(text: string | undefined): number | null {
  if (!text) return null;
  const n = norm(text);
  if (!n) return null;
  // check explicit known tokens (longer first to avoid "pos" inside others? but we normalized)
  const patterns: Array<{ re: RegExp; rank: number }> = [
    { re: /\b(doutorado|phd|doctorate|doutor)\b/, rank: 5 },
    { re: /\b(mestrado|master|mestre)\b/, rank: 4 },
    {
      re: /\b(mba|pos graduacao|pos-graduacao|postgraduate|especializacao|especialization|lato sensu)\b/,
      rank: 3,
    },
    {
      re: /\b(bacharelado|bacharel|graduacao|licenciatura|tecnologo|superior completo|ensino superior|bachelor|college degree|university degree)\b/,
      rank: 2,
    },
    { re: /\b(tecnico|technical|ensino medio tecnico)\b/, rank: 1 },
  ];
  for (const p of patterns) {
    if (p.re.test(n)) return p.rank;
  }
  // direct key
  if (DEGREE_RANK[n] !== undefined) return DEGREE_RANK[n];
  return null;
}

function degreeLabel(rank: number): string {
  switch (rank) {
    case 1:
      return 'técnico';
    case 2:
      return 'superior/bacharelado';
    case 3:
      return 'pós-graduação/MBA';
    case 4:
      return 'mestrado';
    case 5:
      return 'doutorado';
    default:
      return 'grau desconhecido';
  }
}

function matchEducationRequirement(
  req: ExtractedRequirement,
  profile: MatchingProfile,
): RequirementMatch {
  const requiredRank = detectDegreeRank(req.canonicalValue) ?? detectDegreeRank(req.text);
  // if we can't detect required rank, treat as unknown-ish but use text match
  if (requiredRank === null) {
    // try literal match against any education entry
    const reqNorm = norm(req.text);
    for (const edu of profile.educations) {
      const hay = norm([edu.degree, edu.fieldOfStudy, edu.institution].join(' '));
      if (reqNorm && hay.includes(reqNorm)) {
        return {
          requirementId: req.id,
          state: 'matched',
          matchedBy: [
            {
              kind: 'education',
              itemId: edu.id,
              evidence: `formação '${edu.degree ?? edu.institution}' no perfil`,
            },
          ],
          explanation: `Formação encontrada no perfil: ${edu.degree ?? edu.institution}.`,
        };
      }
    }
    return {
      requirementId: req.id,
      state: profile.educations.length > 0 ? 'partial' : 'missing',
      matchedBy:
        profile.educations.length > 0
          ? [
              {
                kind: 'education',
                itemId: profile.educations[0]!.id,
                evidence: `formação registrada no perfil (${profile.educations[0]!.degree ?? profile.educations[0]!.institution})`,
              },
            ]
          : [],
      explanation:
        profile.educations.length > 0
          ? `Formação registrada no perfil, mas não foi possível confirmar equivalência com: ${req.text}.`
          : `Formação não encontrada no perfil: ${req.text}.`,
    };
  }

  let best: { rank: number; itemId: string; label: string } | null = null;
  for (const edu of profile.educations) {
    const rank = detectDegreeRank(edu.degree) ?? detectDegreeRank(edu.fieldOfStudy);
    // If degree text doesn't contain rank keyword, but there is an education record, give it a minimal rank guess? No, don't invent.
    if (rank === null) continue;
    const label = edu.degree ?? edu.fieldOfStudy ?? edu.institution;
    if (!best || rank > best.rank) {
      best = { rank, itemId: edu.id, label };
    }
  }

  if (!best) {
    // has education entries but no detectable rank
    if (profile.educations.length > 0) {
      const first = profile.educations[0]!;
      return {
        requirementId: req.id,
        state: 'partial',
        matchedBy: [
          {
            kind: 'education',
            itemId: first.id,
            evidence: `formação registrada no perfil (${first.degree ?? first.institution}) sem grau identificado`,
          },
        ],
        explanation: `Formação registrada no perfil, mas grau não identificado para comparar com ${degreeLabel(requiredRank)}.`,
      };
    }
    return {
      requirementId: req.id,
      state: 'missing',
      matchedBy: [],
      explanation: `Formação exigida não encontrada no perfil: ${req.text}.`,
    };
  }

  if (best.rank >= requiredRank) {
    return {
      requirementId: req.id,
      state: 'matched',
      matchedBy: [
        {
          kind: 'education',
          itemId: best.itemId,
          evidence: `formação '${best.label}' (${degreeLabel(best.rank)}) no perfil`,
        },
      ],
      explanation: `Formação compatível: ${best.label} (${degreeLabel(best.rank)}).`,
    };
  }

  // grau inferior
  return {
    requirementId: req.id,
    state: 'partial',
    matchedBy: [
      {
        kind: 'education',
        itemId: best.itemId,
        evidence: `formação '${best.label}' (${degreeLabel(best.rank)}) inferior ao exigido`,
      },
    ],
    explanation: `Formação parcial: ${best.label} (${degreeLabel(best.rank)}), exigido ${degreeLabel(requiredRank)}.`,
  };
}

function isCertExpired(cert: MatchingProfile['certifications'][number], asOf: Date): boolean {
  const exp = cert.expiresAt;
  if (!exp || !exp.year) return false;
  const year = exp.year;
  const month = exp.month ?? 12;
  const day = exp.day ?? 28;
  // Expired if expiry date is before asOf date (start of day comparison)
  const expDate = Date.UTC(year, month - 1, day, 23, 59, 59);
  return expDate < asOf.getTime();
}

const CERT_FAMILY_KEYWORDS: Record<string, string[]> = {
  aws: ['aws', 'amazon web services'],
  azure: ['azure', 'az-', 'microsoft'],
  gcp: ['gcp', 'google cloud'],
  pmp: ['pmp', 'project management'],
  scrum: ['scrum', 'psm', 'pspo', 'csm', 'cspo'],
  itil: ['itil'],
  'security-cert': ['cissp', 'cism', 'comptia', 'security+'],
  cisco: ['ccna', 'ccnp', 'cisco'],
  oracle: ['ocp', 'oracle'],
  'kubernetes-cert': ['cka', 'ckad', 'cks', 'kubernetes'],
  'terraform-associate': ['terraform'],
  'finance-cert': ['cfa', 'cpa'],
  'iso-27001': ['iso 27001', 'iso27001'],
};

function certFamilyTokens(canonical: string | undefined): string[] {
  if (!canonical) return [];
  const n = norm(canonical);
  return CERT_FAMILY_KEYWORDS[n] ?? [n];
}

function certTextMatchesFamily(
  cert: MatchingProfile['certifications'][number],
  familyTokens: string[],
): boolean {
  const hay = norm([cert.name, cert.issuer, cert.credentialId].join(' '));
  return familyTokens.some((t) => {
    const nt = norm(t);
    if (!nt) return false;
    const re = new RegExp(`(?:^|[^a-z0-9+#])${escapeRegex(nt)}(?:$|[^a-z0-9+#])`, 'i');
    return re.test(hay);
  });
}

function matchCertificationRequirement(
  req: ExtractedRequirement,
  profile: MatchingProfile,
  asOf: Date,
): RequirementMatch {
  const familyTokens = certFamilyTokens(req.canonicalValue);
  const reqNorm = norm(req.text);

  // Pass 1: direct/family match (not expired)
  for (const cert of profile.certifications) {
    if (isCertExpired(cert, asOf)) continue;
    const nameNorm = norm(cert.name);
    const issuerNorm = norm(cert.issuer);
    const hay = norm([cert.name, cert.issuer, cert.credentialId].join(' '));

    // direct canonical/family match
    if (familyTokens.length > 0 && certTextMatchesFamily(cert, familyTokens)) {
      // determine if it's a "strong" (matched) or partial. If canonical matches a specific family token in name => matched.
      const isStrong = familyTokens.some((t) => {
        const nt = norm(t);
        return (
          nt &&
          (nameNorm.includes(nt) ||
            issuerNorm.includes(nt) ||
            new RegExp(`(?:^|[^a-z0-9+#])${escapeRegex(nt)}(?:$|[^a-z0-9+#])`, 'i').test(nameNorm))
        );
      });
      if (isStrong) {
        return {
          requirementId: req.id,
          state: 'matched',
          matchedBy: [
            {
              kind: 'certification',
              itemId: cert.id,
              evidence: `certificação '${cert.name}' no perfil`,
            },
          ],
          explanation: `Você possui a certificação ${cert.name}.`,
        };
      }
    }

    // text overlap fallback
    if (
      !req.canonicalValue &&
      reqNorm &&
      (nameNorm.includes(reqNorm) || reqNorm.includes(nameNorm))
    ) {
      return {
        requirementId: req.id,
        state: 'matched',
        matchedBy: [
          {
            kind: 'certification',
            itemId: cert.id,
            evidence: `certificação '${cert.name}' no perfil`,
          },
        ],
        explanation: `Você possui a certificação ${cert.name}.`,
      };
    }
  }

  // Pass 2: partial by same family/issuer
  if (familyTokens.length > 0) {
    for (const cert of profile.certifications) {
      if (isCertExpired(cert, asOf)) continue;
      const issuerNorm = norm(cert.issuer);
      const nameNorm = norm(cert.name);
      // same family (looser: issuer contains family or vice versa)
      const familyMatch = familyTokens.some((t) => {
        const nt = norm(t);
        return (
          nt && (issuerNorm.includes(nt) || nameNorm.includes(nt) || hayIncludesToken(nameNorm, nt))
        );
      });
      // also "same issuer" if requirement implies an issuer
      if (familyMatch) {
        return {
          requirementId: req.id,
          state: 'partial',
          matchedBy: [
            {
              kind: 'certification',
              itemId: cert.id,
              evidence: `certificação '${cert.name}' (mesma família/issuer) no perfil`,
            },
          ],
          explanation: `Certificação parcialmente relacionada: ${cert.name}.`,
        };
      }
    }
  }

  // Pass 3: expired match => missing (explicit)
  for (const cert of profile.certifications) {
    if (!isCertExpired(cert, asOf)) continue;
    if (familyTokens.length > 0 && certTextMatchesFamily(cert, familyTokens)) {
      return {
        requirementId: req.id,
        state: 'missing',
        matchedBy: [],
        explanation: `Certificação encontrada (${cert.name}), porém expirada.`,
      };
    }
  }

  return {
    requirementId: req.id,
    state: 'missing',
    matchedBy: [],
    explanation: `Certificação não encontrada no perfil: ${req.text}.`,
  };
}

function hayIncludesToken(hay: string, token: string): boolean {
  if (!hay || !token) return false;
  const re = new RegExp(`(?:^|[^a-z0-9+#])${escapeRegex(token)}(?:$|[^a-z0-9+#])`, 'i');
  return re.test(hay);
}

const PROFICIENCY_RANK: Record<string, number> = {
  basic: 1,
  basico: 1,
  beginner: 1,
  elementary: 1,
  intermediate: 2,
  intermediario: 2,
  upper_intermediate: 3,
  advanced: 4,
  avancado: 4,
  proficient: 4,
  fluent: 5,
  fluente: 5,
  native: 6,
  nativo: 6,
  bilingual: 6,
};

function proficiencyRank(value: string | undefined): number | null {
  if (!value) return null;
  const n = norm(value).replace(/[\s-]+/g, '_');
  if (PROFICIENCY_RANK[n] !== undefined) return PROFICIENCY_RANK[n]!;
  // try raw normalized
  const n2 = norm(value);
  if (PROFICIENCY_RANK[n2] !== undefined) return PROFICIENCY_RANK[n2]!;
  return null;
}

function parseLanguageRequirement(req: ExtractedRequirement): {
  language: string;
  proficiency?: string;
} {
  const cv = norm(req.canonicalValue);
  if (cv) {
    const parts = cv.split(':');
    if (parts.length >= 2) {
      return { language: parts[0]!, proficiency: parts.slice(1).join(':') };
    }
    return { language: cv };
  }
  // fallback: try to detect language from text
  const text = norm(req.text);
  const langs = [
    'english',
    'spanish',
    'portuguese',
    'french',
    'german',
    'italian',
    'mandarin',
    'japanese',
  ];
  for (const l of langs) {
    if (text.includes(l)) return { language: l };
  }
  // try PT names
  const map: Record<string, string> = {
    ingles: 'english',
    espanhol: 'spanish',
    portugues: 'portuguese',
    frances: 'french',
    alemao: 'german',
    italiano: 'italian',
    mandarim: 'mandarin',
    japones: 'japanese',
  };
  for (const [pt, en] of Object.entries(map)) {
    if (text.includes(pt)) return { language: en };
  }
  return { language: text };
}

function languageMatches(
  profileLang: MatchingProfile['languages'][number],
  target: string,
): boolean {
  const t = norm(target);
  const candidates = [profileLang.languageNormalized, profileLang.language].map(norm);
  if (candidates.includes(t)) return true;
  // map PT/EN names
  const aliases: Record<string, string[]> = {
    english: ['english', 'ingles'],
    spanish: ['spanish', 'espanhol'],
    portuguese: ['portuguese', 'portugues'],
    french: ['french', 'frances'],
    german: ['german', 'alemao'],
    italian: ['italian', 'italiano'],
    mandarin: ['mandarin', 'chinese', 'mandarim', 'chines'],
    japanese: ['japanese', 'japones'],
  };
  const targetAliases = aliases[t] ?? [t];
  return candidates.some((c) => targetAliases.includes(c));
}

function matchLanguageRequirement(
  req: ExtractedRequirement,
  profile: MatchingProfile,
): RequirementMatch {
  const { language, proficiency } = parseLanguageRequirement(req);
  const reqRank = proficiencyRank(proficiency);

  const found = profile.languages.find((l) => languageMatches(l, language));
  if (!found) {
    return {
      requirementId: req.id,
      state: 'missing',
      matchedBy: [],
      explanation: `Idioma não encontrado no perfil: ${req.text}.`,
    };
  }

  const profileRank = proficiencyRank(found.proficiency);
  if (reqRank === null) {
    // no required proficiency specified => having the language is enough
    return {
      requirementId: req.id,
      state: 'matched',
      matchedBy: [
        {
          kind: 'language',
          itemId: found.id,
          evidence: `idioma '${found.language}' no perfil${found.proficiency ? ` (${found.proficiency})` : ''}`,
        },
      ],
      explanation: `Você possui ${found.language} no perfil${found.proficiency ? ` (${found.proficiency})` : ''}.`,
    };
  }

  if (profileRank === null) {
    return {
      requirementId: req.id,
      state: 'partial',
      matchedBy: [
        {
          kind: 'language',
          itemId: found.id,
          evidence: `idioma '${found.language}' no perfil sem proficiência registrada`,
        },
      ],
      explanation: `${found.language} presente no perfil, mas sem proficiência registrada (exigido: ${proficiency}).`,
    };
  }

  if (profileRank >= reqRank) {
    return {
      requirementId: req.id,
      state: 'matched',
      matchedBy: [
        {
          kind: 'language',
          itemId: found.id,
          evidence: `idioma '${found.language}' (${found.proficiency}) no perfil`,
        },
      ],
      explanation: `Você possui ${found.language} (${found.proficiency}) no perfil.`,
    };
  }

  return {
    requirementId: req.id,
    state: 'partial',
    matchedBy: [
      {
        kind: 'language',
        itemId: found.id,
        evidence: `idioma '${found.language}' (${found.proficiency}) abaixo do exigido (${proficiency})`,
      },
    ],
    explanation: `${found.language} no perfil (${found.proficiency}) abaixo do exigido (${proficiency}).`,
  };
}

function normalizeWorkMode(value: string | undefined): string {
  const n = norm(value);
  if (!n) return '';
  if (/\b(remoto|remote|home office|homeoffice)\b/.test(n)) return 'remote';
  if (/\b(hibrido|hybrid)\b/.test(n)) return 'hybrid';
  if (/\b(presencial|onsite|on site|in office|office)\b/.test(n)) return 'onsite';
  return n;
}

const BR_UF_RE =
  /\b(ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to)\b/i;

function extractUfToken(text: string): string | null {
  const m = text.match(
    /\b(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b/,
  );
  return m ? m[1]!.toLowerCase() : null;
}

function profileLocationText(profile: MatchingProfile): string {
  return profile.location ?? profile.contact?.location ?? '';
}

function matchLocationWorkModeRequirement(
  req: ExtractedRequirement,
  profile: MatchingProfile,
): RequirementMatch {
  const reqMode = normalizeWorkMode(req.canonicalValue) || normalizeWorkMode(req.text);
  const reqTextNorm = norm(req.text);
  const profileLoc = profileLocationText(profile);
  const profileLocNorm = norm(profileLoc);
  const profileModes = (profile.preferredWorkModes ?? []).map(normalizeWorkMode).filter(Boolean);
  const evidenceItemId = profile.contact?.id ?? 'profile:location';

  // Remote is compatible with any profile
  if (reqMode === 'remote') {
    return {
      requirementId: req.id,
      state: 'matched',
      matchedBy: [
        {
          kind: 'location',
          itemId: evidenceItemId,
          evidence: 'vaga remota compatível com qualquer localização',
        },
      ],
      explanation: 'Vaga remota: compatível com seu perfil.',
    };
  }

  // If profile explicitly declares preferred modes
  if (profileModes.length > 0 && reqMode) {
    if (profileModes.includes(reqMode) || profileModes.includes('remote')) {
      return {
        requirementId: req.id,
        state: 'matched',
        matchedBy: [
          {
            kind: 'location',
            itemId: evidenceItemId,
            evidence: `modalidade '${reqMode}' aceita pelo perfil`,
          },
        ],
        explanation: `Modalidade/local compatível (${reqMode}).`,
      };
    }
    // hybrid required but profile prefers different city? can't know; but mode mismatch
    if (reqMode === 'hybrid' && profileModes.includes('onsite')) {
      // onsite-only profile can do hybrid in same place - unknown without location
    }
    if (
      reqMode === 'onsite' &&
      profileModes.length > 0 &&
      !profileModes.includes('onsite') &&
      !profileModes.includes('hybrid')
    ) {
      return {
        requirementId: req.id,
        state: 'missing',
        matchedBy: [],
        explanation: `Modalidade incompatível: vaga exige ${reqMode}, perfil aceita ${profileModes.join(', ')}.`,
      };
    }
  }

  // Location constraint comparison
  if (profileLocNorm && reqTextNorm) {
    // direct containment / same location
    if (reqTextNorm.includes(profileLocNorm) || profileLocNorm.includes(reqTextNorm)) {
      return {
        requirementId: req.id,
        state: 'matched',
        matchedBy: [
          {
            kind: 'location',
            itemId: evidenceItemId,
            evidence: `localização do perfil '${profileLoc}' compatível com requisito`,
          },
        ],
        explanation: `Localização compatível: ${profileLoc}.`,
      };
    }
    // hybrid in same state but different city => partial
    const reqUf = extractUfToken(req.text);
    const profileUf = extractUfToken(profileLoc);
    if (reqMode === 'hybrid' && reqUf && profileUf && reqUf === profileUf) {
      return {
        requirementId: req.id,
        state: 'partial',
        matchedBy: [
          {
            kind: 'location',
            itemId: evidenceItemId,
            evidence: `mesmo estado (${reqUf.toUpperCase()}), cidade diferente`,
          },
        ],
        explanation: `Híbrido no mesmo estado (${reqUf.toUpperCase()}), mas cidade diferente do perfil.`,
      };
    }
    // different state/city for onsite/hybrid => missing
    if (
      (reqMode === 'onsite' || reqMode === 'hybrid' || req.category === 'location') &&
      reqUf &&
      profileUf &&
      reqUf !== profileUf
    ) {
      return {
        requirementId: req.id,
        state: 'missing',
        matchedBy: [],
        explanation: `Localização incompatível: requisito em ${reqUf.toUpperCase()}, perfil em ${profileUf.toUpperCase()}.`,
      };
    }
  }

  // If we can't determine compatibility, be safe (unknown) — especially for hardGates.
  if (!profileLocNorm && reqMode !== 'remote') {
    return {
      requirementId: req.id,
      state: 'unknown',
      matchedBy: [],
      explanation: `Não foi possível confirmar compatibilidade de localização/modalidade: ${req.text}.`,
    };
  }

  // Default conservative
  return {
    requirementId: req.id,
    state: 'unknown',
    matchedBy: [],
    explanation: `Não foi possível confirmar compatibilidade de localização/modalidade: ${req.text}.`,
  };
}

function matchAuthorizationRequirement(
  req: ExtractedRequirement,
  profile: MatchingProfile,
): RequirementMatch {
  const auth = profile.workAuthorization;
  if (auth === 'authorized') {
    return {
      requirementId: req.id,
      state: 'matched',
      matchedBy: [
        {
          kind: 'other',
          itemId: 'profile:work_authorization',
          evidence: 'autorização de trabalho declarada no perfil',
        },
      ],
      explanation: 'Autorização de trabalho declarada no perfil.',
    };
  }
  if (auth === 'not_authorized') {
    return {
      requirementId: req.id,
      state: 'missing',
      matchedBy: [],
      explanation: 'Perfil indica ausência de autorização de trabalho.',
    };
  }
  // missing/unknown declaration => unknown (MT-1)
  return {
    requirementId: req.id,
    state: 'unknown',
    matchedBy: [],
    explanation: 'Autorização de trabalho não declarada no perfil (revisão necessária).',
  };
}

function matchOtherRequirement(req: ExtractedRequirement): RequirementMatch {
  return {
    requirementId: req.id,
    state: 'unknown',
    matchedBy: [],
    explanation: `Requisito não avaliado automaticamente: ${req.text}.`,
  };
}

function matchSingleRequirement(
  req: ExtractedRequirement,
  profile: MatchingProfile,
  taxonomy: SkillsTaxonomy,
  asOf: Date,
): RequirementMatch {
  switch (req.category) {
    case 'skill':
      return matchSkillRequirement(req, profile, taxonomy);
    case 'experience_years':
      return matchExperienceYearsRequirement(req, profile, taxonomy, asOf);
    case 'education':
      return matchEducationRequirement(req, profile);
    case 'certification':
      return matchCertificationRequirement(req, profile, asOf);
    case 'language':
      return matchLanguageRequirement(req, profile);
    case 'location':
    case 'work_mode':
      return matchLocationWorkModeRequirement(req, profile);
    case 'authorization':
      return matchAuthorizationRequirement(req, profile);
    case 'other':
    default:
      return matchOtherRequirement(req);
  }
}

function parseAsOf(asOf: string | undefined): Date {
  if (!asOf) return new Date('2026-01-01T00:00:00.000Z');
  const d = new Date(asOf);
  if (Number.isNaN(d.getTime())) return new Date('2026-01-01T00:00:00.000Z');
  return d;
}

/**
 * Compara requisitos extraídos contra o perfil canônico confirmado.
 * Determinístico; sem IA/LLM/rede.
 */
export function matchRequirements(
  requirements: ExtractedRequirement[],
  profile: MatchingProfile,
  options?: MatchRequirementsOptions,
): RequirementMatch[] {
  const taxonomy = options?.taxonomy ?? getDefaultSkillsTaxonomy();
  const asOf = parseAsOf(options?.asOf);
  return requirements.map((req) => matchSingleRequirement(req, profile, taxonomy, asOf));
}

function dimensionKeyForRequirement(req: ExtractedRequirement): keyof MatchingWeights | null {
  switch (req.category) {
    case 'skill':
      return req.level === 'required' ? 'required_skills' : 'preferred_skills';
    case 'experience_years':
      return 'experience_years';
    case 'education':
      return 'education';
    case 'language':
      return 'languages';
    case 'location':
    case 'work_mode':
      return 'location_workmode';
    case 'certification':
      return 'certifications';
    case 'authorization':
    case 'other':
    default:
      return null; // not scored, but may block
  }
}

function matchStateScore(state: MatchState): number {
  switch (state) {
    case 'matched':
      return 1;
    case 'partial':
      return 0.5;
    case 'missing':
    case 'unknown':
    default:
      return 0;
  }
}

function educationStateScore(state: MatchState): number {
  switch (state) {
    case 'matched':
      return 100;
    case 'partial':
      return 60;
    case 'missing':
    case 'unknown':
    default:
      return 0;
  }
}

function locationStateScore(state: MatchState): number {
  switch (state) {
    case 'matched':
      return 100;
    case 'partial':
      return 50;
    case 'missing':
    case 'unknown':
    default:
      return 0;
  }
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function computeExperienceYearsActual(
  req: ExtractedRequirement,
  profile: MatchingProfile,
  taxonomy: SkillsTaxonomy,
  asOf: Date,
): number {
  const skillHints = extractSkillHintsFromRequirementText(req, taxonomy);
  let relevantExps = profile.experiences;
  if (skillHints.size > 0) {
    const filteredExps = profile.experiences.filter((exp) =>
      experienceMentionsAnySkill(exp, skillHints, taxonomy),
    );
    relevantExps = filteredExps; // may be empty -> 0 (no over-credit)
  }
  const intervals: MonthInterval[] = [];
  for (const exp of relevantExps) {
    const interval = getExperienceInterval(exp, asOf);
    if (interval) intervals.push(interval);
  }
  return unionMonths(intervals) / 12;
}

function computeDimensionScore(
  key: keyof MatchingWeights,
  reqs: ExtractedRequirement[],
  matchesById: Map<string, RequirementMatch>,
  profile: MatchingProfile,
  taxonomy: SkillsTaxonomy,
  asOf: Date,
): number {
  if (reqs.length === 0) return 0;
  if (key === 'required_skills' || key === 'preferred_skills') {
    const total = reqs.length;
    const sum = reqs.reduce(
      (acc, r) => acc + matchStateScore(matchesById.get(r.id)?.state ?? 'missing'),
      0,
    );
    return (sum / total) * 100;
  }
  if (key === 'experience_years') {
    // average across requirements (usually 1)
    let sum = 0;
    for (const r of reqs) {
      const requiredYears = Number.parseFloat(r.canonicalValue ?? '');
      if (!Number.isFinite(requiredYears) || requiredYears <= 0) {
        // unknown requirement => 0 contribution (conservative)
        sum += 0;
        continue;
      }
      const actual = computeExperienceYearsActual(r, profile, taxonomy, asOf);
      sum += clamp01(actual / requiredYears) * 100;
    }
    return sum / reqs.length;
  }
  if (key === 'education') {
    const sum = reqs.reduce(
      (acc, r) => acc + educationStateScore(matchesById.get(r.id)?.state ?? 'missing'),
      0,
    );
    return sum / reqs.length;
  }
  if (key === 'languages') {
    const sum = reqs.reduce(
      (acc, r) => acc + matchStateScore(matchesById.get(r.id)?.state ?? 'missing') * 100,
      0,
    );
    return sum / reqs.length;
  }
  if (key === 'location_workmode') {
    const sum = reqs.reduce(
      (acc, r) => acc + locationStateScore(matchesById.get(r.id)?.state ?? 'missing'),
      0,
    );
    return sum / reqs.length;
  }
  if (key === 'certifications') {
    const sum = reqs.reduce(
      (acc, r) => acc + matchStateScore(matchesById.get(r.id)?.state ?? 'missing') * 100,
      0,
    );
    return sum / reqs.length;
  }
  return 0;
}

function buildBlockers(
  requirements: ExtractedRequirement[],
  matchesById: Map<string, RequirementMatch>,
): Blocker[] {
  const blockers: Blocker[] = [];
  for (const req of requirements) {
    if (!req.isHardGate) continue;
    const match = matchesById.get(req.id);
    const state = match?.state ?? 'missing';

    if (state === 'unknown') {
      blockers.push({
        requirementId: req.id,
        reason: 'unknown_hard_gate',
        text: req.text,
        resolutionHint: resolutionHintFor(req),
      });
      continue;
    }

    if (state === 'missing') {
      blockers.push({
        requirementId: req.id,
        reason: 'missing_hard_gate',
        text: req.text,
        resolutionHint: resolutionHintFor(req),
      });
      continue;
    }

    // matched/partial: not a blocker
  }
  return blockers;
}

function resolutionHintFor(req: ExtractedRequirement): string | undefined {
  switch (req.category) {
    case 'certification':
      return 'Registre a certificação no perfil se você a possui.';
    case 'language':
      return 'Registre o idioma e a proficiência no perfil se aplicável.';
    case 'authorization':
      return 'Declare sua autorização de trabalho no perfil.';
    case 'education':
      return 'Registre a formação no perfil se você a possui.';
    case 'location':
    case 'work_mode':
      return 'Atualize sua localização/modalidade preferida no perfil.';
    default:
      return undefined;
  }
}

function decideEligibility(
  total: number,
  config: MatchingConfig,
  requirements: ExtractedRequirement[],
  blockers: Blocker[],
): EligibilityDecision {
  const reqById = new Map(requirements.map((r) => [r.id, r]));

  const blockersHardMissingHigh: Blocker[] = [];
  const blockersHardMissingMedium: Blocker[] = [];
  const blockersHardMissingLow: Blocker[] = [];
  const blockersUnknown: Blocker[] = [];

  for (const b of blockers) {
    if (b.reason === 'unknown_hard_gate') {
      blockersUnknown.push(b);
      continue;
    }
    if (b.reason === 'missing_hard_gate') {
      const req = reqById.get(b.requirementId);
      const confidence: Confidence = req?.confidence ?? 'high';
      if (confidence === 'high') blockersHardMissingHigh.push(b);
      else if (confidence === 'medium') blockersHardMissingMedium.push(b);
      else blockersHardMissingLow.push(b);
    }
    // overqualify_not_supported: not used in v1 but keep safe
  }

  // EL-3 / spec formula
  const blockersReview = [
    ...blockersUnknown,
    ...blockersHardMissingMedium,
    ...blockersHardMissingLow,
  ];

  if (blockersHardMissingHigh.length > 0) return 'not_eligible';
  if (blockersReview.length > 0) return 'review';
  if (total >= config.eligibleThreshold) return 'eligible';
  if (total >= config.reviewThreshold) return 'review';
  return 'not_eligible';
}

function eligibilityLabel(decision: EligibilityDecision): string {
  switch (decision) {
    case 'eligible':
      return 'Elegível';
    case 'review':
      return 'Revisão';
    case 'not_eligible':
      return 'Não elegível';
  }
}

function requirementLabel(req: ExtractedRequirement): string {
  // Prefer a concise label
  if (req.canonicalValue) {
    // for language like "english:fluent" show nicer
    if (req.category === 'language') {
      const [lang, prof] = req.canonicalValue.split(':');
      if (prof) return `${lang} (${prof})`;
      return lang ?? req.text;
    }
    if (req.category === 'experience_years') return `${req.canonicalValue}+ anos de experiência`;
    return req.canonicalValue;
  }
  // compact text
  const t = req.text.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 59)}…` : t;
}

function partialDetail(req: ExtractedRequirement, match: RequirementMatch | undefined): string {
  const base = requirementLabel(req);
  if (!match || match.matchedBy.length === 0) return base;
  // give a short reason from evidence
  const ev = match.matchedBy[0]!.evidence;
  // keep it short
  const short = ev.length > 80 ? `${ev.slice(0, 79)}…` : ev;
  return `${base} (${short})`;
}

function dimensionLabel(key: string): string {
  switch (key) {
    case 'required_skills':
      return 'skills obrigatórias';
    case 'preferred_skills':
      return 'skills desejáveis';
    case 'experience_years':
      return 'experiência';
    case 'education':
      return 'educação';
    case 'languages':
      return 'idiomas';
    case 'location_workmode':
      return 'localização/modalidade';
    case 'certifications':
      return 'certificações';
    default:
      return key;
  }
}

function formatPct(weight: number): string {
  // weight is 0..1
  const pct = Math.round(weight * 100);
  return `${pct}%`;
}

function buildExplanation(
  total: number,
  eligibility: EligibilityDecision,
  requirements: ExtractedRequirement[],
  matchesById: Map<string, RequirementMatch>,
  matched: string[],
  partial: string[],
  missing: string[],
  blockers: Blocker[],
  breakdown: ScoreBreakdown,
): string {
  const lines: string[] = [];
  lines.push(`Score ${total}/100 — ${eligibilityLabel(eligibility)}.`);

  const reqById = new Map(requirements.map((r) => [r.id, r]));

  const matchedLabels = matched.map((id) => {
    const r = reqById.get(id);
    return r ? requirementLabel(r) : id;
  });
  lines.push(
    `Requisitos atendidos (${matched.length}): ${matchedLabels.length > 0 ? matchedLabels.join(', ') : 'nenhum'}.`,
  );

  const partialLabels = partial.map((id) => {
    const r = reqById.get(id);
    const m = matchesById.get(id);
    return r ? partialDetail(r, m) : id;
  });
  lines.push(
    `Parciais (${partial.length}): ${partialLabels.length > 0 ? partialLabels.join('; ') : 'nenhum'}.`,
  );

  const missingLabels = missing.map((id) => {
    const r = reqById.get(id);
    return r ? requirementLabel(r) : id;
  });
  lines.push(
    `Ausentes (${missing.length}): ${missingLabels.length > 0 ? missingLabels.join(', ') : 'nenhum'}.`,
  );

  if (blockers.length === 0) {
    lines.push('Bloqueadores: nenhum.');
  } else {
    const bLabels = blockers.map((b) => {
      const r = reqById.get(b.requirementId);
      const reason =
        b.reason === 'unknown_hard_gate'
          ? 'não confirmado'
          : b.reason === 'missing_hard_gate'
            ? 'ausente'
            : b.reason;
      return `${r ? requirementLabel(r) : b.text} (${reason})`;
    });
    lines.push(`Bloqueadores (${blockers.length}): ${bLabels.join('; ')}.`);
  }

  // Pesos / dimensões (only non-neutral? show all that contribute; spec example shows them)
  const dimParts = breakdown.dimensions
    .filter((d) => !d.neutral)
    .map(
      (d) =>
        `${dimensionLabel(String(d.key))} ${formatPct(d.weight)} (score ${Math.round(d.score)})`,
    );
  if (dimParts.length > 0) {
    lines.push(`Pesos: ${dimParts.join(', ')}.`);
  } else {
    lines.push('Pesos: nenhuma dimensão aplicável.');
  }

  return lines.join('\n');
}

export function scoreMatch(input: {
  requirements: ExtractedRequirement[];
  matches: RequirementMatch[];
  profile: MatchingProfile;
  config?: MatchingConfig;
  taxonomy?: SkillsTaxonomy;
  asOf?: string;
}): ScoreMatchResult {
  const config = validateMatchingConfig(input.config ?? DEFAULT_MATCHING_CONFIG);
  const taxonomy = input.taxonomy ?? getDefaultSkillsTaxonomy();
  const asOf = parseAsOf(input.asOf);
  const { requirements, matches } = input;

  const matchesById = new Map<string, RequirementMatch>();
  for (const m of matches) matchesById.set(m.requirementId, m);

  const matched: string[] = [];
  const partial: string[] = [];
  const missing: string[] = [];
  for (const req of requirements) {
    const st = matchesById.get(req.id)?.state ?? 'missing';
    if (st === 'matched') matched.push(req.id);
    else if (st === 'partial') partial.push(req.id);
    else if (st === 'missing') missing.push(req.id);
    else {
      // unknown: não conta como matched/partial; aparece como ausente/não confirmado na explicação
      missing.push(req.id);
    }
  }

  const warnings: MatchWarning[] = [];
  if (requirements.length === 0) {
    // EX-3
    warnings.push({
      code: 'MATCHING_NO_REQUIREMENTS',
      message: 'Nenhum requisito foi extraído da vaga; resultado requer revisão manual.',
    });
    const breakdown: ScoreBreakdown = { total: 0, dimensions: [] };
    const eligibility: EligibilityDecision = 'review';
    const explanation = buildExplanation(
      0,
      eligibility,
      requirements,
      matchesById,
      matched,
      partial,
      missing,
      [],
      breakdown,
    );
    return {
      breakdown,
      matched,
      partial,
      missing,
      blockers: [],
      eligibility,
      explanation,
      warnings,
    };
  }

  // Group requirements by dimension key
  const reqsByDim = new Map<keyof MatchingWeights, ExtractedRequirement[]>();
  for (const key of WEIGHT_KEYS) reqsByDim.set(key, []);
  for (const req of requirements) {
    const key = dimensionKeyForRequirement(req);
    if (!key) continue; // non-scored (authorization/other) — can still be blockers
    reqsByDim.get(key)!.push(req);
  }

  // SC-2: dimension neutral when no requirements; renormalize remaining weights proportionally.
  const activeKeys = WEIGHT_KEYS.filter((k) => (reqsByDim.get(k)?.length ?? 0) > 0);
  const neutralKeys = WEIGHT_KEYS.filter((k) => (reqsByDim.get(k)?.length ?? 0) === 0);

  if (activeKeys.length === 0) {
    // All neutral => total 0 + warning
    warnings.push({
      code: 'MATCHING_NO_REQUIREMENTS',
      message: 'Nenhum requisito pontuável foi identificado; dimensões neutras.',
    });
    const dimensions: ScoreDimension[] = WEIGHT_KEYS.map((key) => ({
      key,
      weight: 0,
      score: 0,
      contribution: 0,
      requirementIds: [],
      neutral: true,
    }));
    const breakdown: ScoreBreakdown = { total: 0, dimensions };
    const blockers = buildBlockers(requirements, matchesById);
    const eligibility = decideEligibility(0, config, requirements, blockers);
    const explanation = buildExplanation(
      0,
      eligibility,
      requirements,
      matchesById,
      matched,
      partial,
      missing,
      blockers,
      breakdown,
    );
    return { breakdown, matched, partial, missing, blockers, eligibility, explanation, warnings };
  }

  const activeWeightSum = activeKeys.reduce((acc, k) => acc + config.weights[k], 0);
  // if activeWeightSum is 0 (shouldn't happen given SC-1, but be safe), distribute evenly
  const dimensions: ScoreDimension[] = [];

  let totalFloat = 0;
  for (const key of WEIGHT_KEYS) {
    const reqs = reqsByDim.get(key) ?? [];
    const isNeutral = reqs.length === 0;
    const effectiveWeight = isNeutral
      ? 0
      : activeWeightSum > 0
        ? config.weights[key] / activeWeightSum
        : 1 / activeKeys.length;
    const score = isNeutral
      ? 0
      : computeDimensionScore(key, reqs, matchesById, input.profile, taxonomy, asOf);
    const contribution = isNeutral ? 0 : effectiveWeight * score;
    if (!isNeutral) totalFloat += contribution;
    dimensions.push({
      key,
      weight: round1(effectiveWeight),
      score: round1(score),
      contribution: round1(contribution),
      requirementIds: reqs.map((r) => r.id),
      neutral: isNeutral,
    });
  }

  // SC-3: total = round(Σ (peso_i × score_i)) inteiro 0..100
  // Note: use the unrounded accumulation for total to avoid double-rounding drift.
  // But also we must be deterministic. Recompute from raw floats.
  let rawTotal = 0;
  for (const key of WEIGHT_KEYS) {
    const reqs = reqsByDim.get(key) ?? [];
    if (reqs.length === 0) continue;
    const effectiveWeight =
      activeWeightSum > 0 ? config.weights[key] / activeWeightSum : 1 / activeKeys.length;
    const score = computeDimensionScore(key, reqs, matchesById, input.profile, taxonomy, asOf);
    rawTotal += effectiveWeight * score;
  }
  const total = Math.round(rawTotal);

  // Fix dimensions to reflect the effective weight/score/contribution consistently.
  // (we recomputed rawTotal; dimensions were built in the same loop logic so same values)
  const breakdown: ScoreBreakdown = { total, dimensions };

  const blockers = buildBlockers(requirements, matchesById);
  const eligibility = decideEligibility(total, config, requirements, blockers);
  const explanation = buildExplanation(
    total,
    eligibility,
    requirements,
    matchesById,
    matched,
    partial,
    missing,
    blockers,
    breakdown,
  );

  return { breakdown, matched, partial, missing, blockers, eligibility, explanation, warnings };
}

/**
 * Constrói MatchResult completo (match + score + elegibilidade + explicação).
 * Determinístico; sem IA/LLM/rede.
 */
export function buildMatchResult(input: BuildMatchResultInput): MatchResult {
  const config = validateMatchingConfig(input.config ?? DEFAULT_MATCHING_CONFIG);
  const taxonomy = input.taxonomy ?? getDefaultSkillsTaxonomy();
  assertProfileConfirmed(input.profile, input.profileConfirmed);

  const profileSnapshotHash =
    input.profileSnapshotHash ?? computeProfileSnapshotHash(input.profile);
  const requirements = input.requirements;
  const matches = matchRequirements(requirements, input.profile, { taxonomy, asOf: input.asOf });

  const scored = scoreMatch({
    requirements,
    matches,
    profile: input.profile,
    config,
    taxonomy,
    asOf: input.asOf,
  });

  return {
    schemaVersion: MATCH_RESULT_SCHEMA_VERSION,
    matcherVersion: MATCHER_VERSION,
    taxonomyVersion: taxonomy.version ?? TAXONOMY_VERSION,
    jobId: input.jobId,
    profileSnapshotHash,
    computedAt: input.computedAt,
    requirements,
    matches,
    breakdown: scored.breakdown,
    matched: scored.matched,
    partial: scored.partial,
    missing: scored.missing,
    blockers: scored.blockers,
    eligibility: scored.eligibility,
    explanation: scored.explanation,
    warnings: scored.warnings,
  };
}
