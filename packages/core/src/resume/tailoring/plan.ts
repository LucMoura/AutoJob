/**
 * Planner determinístico de tailoring (T-0017 PR-2).
 * Gera TailoringPlan puro a partir de snapshot canônico + match + config.
 *
 * Regras: sem IO/DB/relógio/aleatoriedade, sem IA/LLM, nunca inventa dados.
 * TP-1: ids referenciados devem existir no snapshot.
 * TP-2: operações sem texto gerado (só ids/enums/números/referências).
 * TP-3: set-summary-variant só referencia variante existente.
 */

import { AppError, ErrorCode } from '@autojob/shared';
import { ResumeSection } from '@autojob/shared';
import type {
  TailoringMatchInput,
  TailoringMatchRequirement,
  TailoringOperation,
  TailoringPlan,
} from '@autojob/shared';
import { comparisonNormalize } from '../parser/comparison.js';
import { computeInputsHash, computePlanHash } from './hash.js';
import type {
  BuildTailoringPlanInput,
  CanonicalExperience,
  CanonicalProfileSnapshot,
  CanonicalProject,
  CanonicalSkill,
} from './types.js';

type ReqLevel = 'required' | 'preferred';
type ReqState = 'matched' | 'partial' | 'missing' | 'unknown';

interface IndexedRequirement {
  id: string;
  level: ReqLevel;
  state: ReqState;
  canonicalValueNorm: string | null;
  textNorm: string;
  matchedItemIds: Set<string>;
}

interface ItemRelevance {
  matchedRequirementIds: string[];
  requiredMatchedRequirementIds: string[];
  relevanceScore: number;
}

function levelWeight(level: ReqLevel): number {
  return level === 'required' ? 2 : 1;
}

function normalizeOrNull(value: string | undefined): string | null {
  if (!value) return null;
  const n = comparisonNormalize(value);
  return n.length > 0 ? n : null;
}

function indexRequirements(match: TailoringMatchInput): Map<string, IndexedRequirement> {
  const reqMeta = new Map<string, TailoringMatchRequirement>();
  for (const r of match.requirements ?? []) {
    reqMeta.set(r.id, r);
  }

  const out = new Map<string, IndexedRequirement>();
  for (const m of match.matches ?? []) {
    const req = reqMeta.get(m.requirementId);
    const level: ReqLevel = req?.level === 'preferred' ? 'preferred' : 'required';
    const canonicalValueNorm = normalizeOrNull(req?.canonicalValue);
    const textNorm = normalizeOrNull(req?.text) ?? '';
    const matchedItemIds = new Set<string>();
    for (const ref of m.matchedBy ?? []) {
      if (ref && typeof ref.itemId === 'string' && ref.itemId.length > 0) {
        matchedItemIds.add(ref.itemId);
      }
    }
    out.set(m.requirementId, {
      id: m.requirementId,
      level,
      state: m.state as ReqState,
      canonicalValueNorm,
      textNorm,
      matchedItemIds,
    });
  }

  // Ensure requirements with no match entry are known (treated as unknown/missing).
  for (const r of match.requirements ?? []) {
    if (out.has(r.id)) continue;
    out.set(r.id, {
      id: r.id,
      level: r.level === 'preferred' ? 'preferred' : 'required',
      state: 'missing',
      canonicalValueNorm: normalizeOrNull(r.canonicalValue),
      textNorm: normalizeOrNull(r.text) ?? '',
      matchedItemIds: new Set<string>(),
    });
  }
  return out;
}

function isSatisfied(state: ReqState): boolean {
  return state === 'matched' || state === 'partial';
}

function skillNames(skill: CanonicalSkill): Set<string> {
  const out = new Set<string>();
  const values = [skill.canonicalName, skill.nameNormalized, skill.name];
  for (const v of values) {
    const n = normalizeOrNull(v);
    if (n) out.add(n);
  }
  return out;
}

function skillMatchesRequirement(skill: CanonicalSkill, req: IndexedRequirement): boolean {
  if (!isSatisfied(req.state)) return false;
  if (req.matchedItemIds.has(skill.id)) return true;
  // Compat: canonicalName/text match (quando o match referencia por nome).
  const names = skillNames(skill);
  if (req.canonicalValueNorm && names.has(req.canonicalValueNorm)) return true;
  // Evita falso positivo amplo: só usa textNorm se for igual a um nome normalizado.
  if (req.textNorm && names.has(req.textNorm)) return true;
  return false;
}

function experienceMentionedNorms(exp: CanonicalExperience): Set<string> {
  const out = new Set<string>();
  for (const s of exp.skillsMentioned ?? []) {
    const n = normalizeOrNull(s);
    if (n) out.add(n);
  }
  return out;
}

function projectMentionedNorms(project: CanonicalProject): Set<string> {
  const out = new Set<string>();
  for (const s of project.skillsMentioned ?? []) {
    const n = normalizeOrNull(s);
    if (n) out.add(n);
  }
  return out;
}

function requirementSkillTokens(req: IndexedRequirement): string[] {
  const tokens: string[] = [];
  if (req.canonicalValueNorm) tokens.push(req.canonicalValueNorm);
  // textNorm only when single-token-like / same as canonical-like; keep conservative
  if (req.textNorm && req.textNorm === req.canonicalValueNorm) return tokens;
  return tokens;
}

function itemMentionsRequirement(mentionedNorms: Set<string>, req: IndexedRequirement): boolean {
  if (!isSatisfied(req.state)) return false;
  for (const t of requirementSkillTokens(req)) {
    if (mentionedNorms.has(t)) return true;
  }
  return false;
}

function computeSkillRelevance(skill: CanonicalSkill, reqs: IndexedRequirement[]): ItemRelevance {
  const matchedRequirementIds: string[] = [];
  const requiredMatchedRequirementIds: string[] = [];
  let score = 0;
  for (const req of reqs) {
    if (!skillMatchesRequirement(skill, req)) continue;
    matchedRequirementIds.push(req.id);
    score += levelWeight(req.level);
    if (req.level === 'required') requiredMatchedRequirementIds.push(req.id);
  }
  matchedRequirementIds.sort();
  requiredMatchedRequirementIds.sort();
  return { matchedRequirementIds, requiredMatchedRequirementIds, relevanceScore: score };
}

function computeExperienceRelevance(
  exp: CanonicalExperience,
  reqs: IndexedRequirement[],
): ItemRelevance {
  const matchedRequirementIds: string[] = [];
  const requiredMatchedRequirementIds: string[] = [];
  let score = 0;
  const mentioned = experienceMentionedNorms(exp);
  for (const req of reqs) {
    if (!isSatisfied(req.state)) continue;
    const byId = req.matchedItemIds.has(exp.id);
    const bySkill = itemMentionsRequirement(mentioned, req);
    if (!byId && !bySkill) continue;
    matchedRequirementIds.push(req.id);
    score += levelWeight(req.level);
    if (req.level === 'required') requiredMatchedRequirementIds.push(req.id);
  }
  matchedRequirementIds.sort();
  requiredMatchedRequirementIds.sort();
  return { matchedRequirementIds, requiredMatchedRequirementIds, relevanceScore: score };
}

function computeProjectRelevance(
  project: CanonicalProject,
  reqs: IndexedRequirement[],
): ItemRelevance {
  const matchedRequirementIds: string[] = [];
  const requiredMatchedRequirementIds: string[] = [];
  let score = 0;
  const mentioned = projectMentionedNorms(project);
  for (const req of reqs) {
    if (!isSatisfied(req.state)) continue;
    const byId = req.matchedItemIds.has(project.id);
    const bySkill = itemMentionsRequirement(mentioned, req);
    if (!byId && !bySkill) continue;
    matchedRequirementIds.push(req.id);
    score += levelWeight(req.level);
    if (req.level === 'required') requiredMatchedRequirementIds.push(req.id);
  }
  matchedRequirementIds.sort();
  requiredMatchedRequirementIds.sort();
  return { matchedRequirementIds, requiredMatchedRequirementIds, relevanceScore: score };
}

function computeGenericRelevanceById(itemId: string, reqs: IndexedRequirement[]): ItemRelevance {
  const matchedRequirementIds: string[] = [];
  const requiredMatchedRequirementIds: string[] = [];
  let score = 0;
  for (const req of reqs) {
    if (!isSatisfied(req.state)) continue;
    if (!req.matchedItemIds.has(itemId)) continue;
    matchedRequirementIds.push(req.id);
    score += levelWeight(req.level);
    if (req.level === 'required') requiredMatchedRequirementIds.push(req.id);
  }
  matchedRequirementIds.sort();
  requiredMatchedRequirementIds.sort();
  return { matchedRequirementIds, requiredMatchedRequirementIds, relevanceScore: score };
}

function dateRank(date: { year: number; month?: number; day?: number } | undefined): number {
  if (!date || typeof date.year !== 'number') return -1;
  const month = typeof date.month === 'number' ? date.month : 0;
  const day = typeof date.day === 'number' ? date.day : 0;
  return date.year * 10000 + month * 100 + day;
}

function compareByEndStartDesc(
  a: {
    startDate?: { year: number; month?: number; day?: number };
    endDate?: { year: number; month?: number; day?: number };
  },
  b: {
    startDate?: { year: number; month?: number; day?: number };
    endDate?: { year: number; month?: number; day?: number };
  },
): number {
  const endDiff = dateRank(b.endDate) - dateRank(a.endDate);
  if (endDiff !== 0) return endDiff;
  const startDiff = dateRank(b.startDate) - dateRank(a.startDate);
  if (startDiff !== 0) return startDiff;
  return 0;
}

function compareByStartDesc(
  a: { startDate?: { year: number; month?: number; day?: number } },
  b: { startDate?: { year: number; month?: number; day?: number } },
): number {
  return dateRank(b.startDate) - dateRank(a.startDate);
}

function stableSort<T>(items: T[], cmp: (a: T, b: T) => number): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const d = cmp(a.item, b.item);
      return d !== 0 ? d : a.index - b.index;
    })
    .map((x) => x.item);
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

function collectAllIds(profile: CanonicalProfileSnapshot): Set<string> {
  const ids = new Set<string>();
  if (profile.contact?.id) ids.add(profile.contact.id);
  for (const s of profile.summaryVariants ?? []) ids.add(s.id);
  for (const s of profile.skills ?? []) ids.add(s.id);
  for (const s of profile.experiences ?? []) ids.add(s.id);
  for (const s of profile.educations ?? []) ids.add(s.id);
  for (const s of profile.certifications ?? []) ids.add(s.id);
  for (const s of profile.languages ?? []) ids.add(s.id);
  for (const s of profile.projects ?? []) ids.add(s.id);
  return ids;
}

export function assertNoOrphanOperationIds(
  operations: TailoringOperation[],
  profile: CanonicalProfileSnapshot,
): void {
  const known = collectAllIds(profile);
  const summaryIds = new Set((profile.summaryVariants ?? []).map((s) => s.id));
  const orphanIds: string[] = [];

  for (const op of operations) {
    if (op.op === 'reorder') {
      for (const id of op.orderedIds) {
        if (!known.has(id)) orphanIds.push(id);
      }
      continue;
    }
    if (op.op === 'set-summary-variant') {
      // TP-3 / TP-1: must exist among summary variants
      if (!summaryIds.has(op.summaryVariantId)) orphanIds.push(op.summaryVariantId);
      continue;
    }
    // select / highlight / truncate
    if (!known.has(op.itemId)) orphanIds.push(op.itemId);
  }

  const uniqueOrphans = uniqueStrings(orphanIds);
  if (uniqueOrphans.length > 0) {
    throw new AppError({
      code: ErrorCode.TAILORING_PLAN_INVALID,
      message: 'Plano de tailoring referencia ids inexistentes no perfil canônico.',
      statusCode: 422,
      retryable: false,
      details: { orphanIds: uniqueOrphans },
    });
  }
}

function selectTopByRelevance<T extends { id: string }>(
  items: T[],
  relevanceById: Map<string, ItemRelevance>,
  limit: number,
  tieBreak: (a: T, b: T) => number,
): T[] {
  const sorted = stableSort(items, (a, b) => {
    const ra = relevanceById.get(a.id)?.relevanceScore ?? 0;
    const rb = relevanceById.get(b.id)?.relevanceScore ?? 0;
    if (rb !== ra) return rb - ra;
    return tieBreak(a, b);
  });
  return sorted.slice(0, Math.max(0, limit));
}

function buildSelectOp(
  itemId: string,
  section: ResumeSection,
  rel: ItemRelevance | undefined,
): TailoringOperation {
  return {
    op: 'select',
    itemId,
    section,
    reason: {
      matchedRequirements: rel?.matchedRequirementIds ?? [],
      relevanceScore: rel?.relevanceScore ?? 0,
    },
  };
}

function buildReorderOp(section: ResumeSection, orderedIds: string[]): TailoringOperation {
  return { op: 'reorder', section, orderedIds };
}

function buildHighlightOp(itemId: string, section: ResumeSection): TailoringOperation {
  return { op: 'highlight', itemId, section, mode: 'bold' };
}

function buildTruncateOp(
  itemId: string,
  section: ResumeSection,
  maxBullets: number,
): TailoringOperation {
  return { op: 'truncate', itemId, section, maxBullets };
}

function buildSummaryVariantOp(summaryVariantId: string): TailoringOperation {
  return { op: 'set-summary-variant', summaryVariantId };
}

function requiredMatched(rel: ItemRelevance | undefined): boolean {
  return (rel?.requiredMatchedRequirementIds.length ?? 0) > 0;
}

function hasSkillToken(haystack: string, needle: string): boolean {
  if (!needle) return false;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, pos);
    if (found === -1) return false;
    const before = found === 0 ? '' : (haystack[found - 1] ?? '');
    const after =
      found + needle.length >= haystack.length ? '' : (haystack[found + needle.length] ?? '');
    const beforeOk = before === '' || !/[a-z0-9]/.test(before);
    const afterOk = after === '' || !/[a-z0-9]/.test(after);
    if (beforeOk && afterOk) return true;
    pos = found + 1;
  }
  return false;
}

function bulletMentionsRequiredSkill(bullet: string, requiredSkillNorms: Set<string>): boolean {
  if (requiredSkillNorms.size === 0) return false;
  const bulletNorm = comparisonNormalize(bullet);
  if (!bulletNorm) return false;
  // forma frouxa para casar "node.js" vs "nodejs" sem alterar o texto original
  const bulletLoose = bulletNorm.replace(/[^a-z0-9]+/g, '');
  for (const skillNorm of requiredSkillNorms) {
    if (!skillNorm) continue;
    // match por token/substring normalizado (determinístico, sem alterar texto)
    if (hasSkillToken(bulletNorm, skillNorm)) return true;
    const skillLoose = skillNorm.replace(/[^a-z0-9]+/g, '');
    if (skillLoose.length >= 2 && bulletLoose.includes(skillLoose)) {
      // só aceita loose match quando o skill é "longo" o suficiente para evitar falso positivo
      if (skillLoose.length >= 3) return true;
      // para tokens curtos (ex: "go"), exige boundary no loose
      // (já coberto pelo hasSkillToken no bulletNorm; aqui não amplia)
    }
  }
  return false;
}

function collectRequiredMatchedSkillNorms(
  profile: CanonicalProfileSnapshot,
  reqs: IndexedRequirement[],
): Set<string> {
  const out = new Set<string>();
  for (const skill of profile.skills ?? []) {
    const rel = computeSkillRelevance(skill, reqs);
    if (!requiredMatched(rel)) continue;
    for (const n of skillNames(skill)) out.add(n);
  }
  // Also include requirement canonicalValue norms for required matched requirements
  for (const req of reqs) {
    if (req.level === 'required' && isSatisfied(req.state) && req.canonicalValueNorm) {
      out.add(req.canonicalValueNorm);
    }
  }
  return out;
}

function selectSummaryVariantId(profile: CanonicalProfileSnapshot): string | null {
  const variants = profile.summaryVariants ?? [];
  if (variants.length === 0) return null;
  const primary = variants.find((v) => v.isPrimary === true);
  if (primary) return primary.id;
  if (variants.length === 1) {
    const only = variants[0];
    return only ? only.id : null;
  }
  // Sem primária e múltiplas: escolha determinística (primeira por id) para não inventar.
  const sorted = [...variants].sort((a, b) => a.id.localeCompare(b.id));
  const first = sorted[0];
  return first ? first.id : null;
}

export function buildTailoringPlan(input: BuildTailoringPlanInput): TailoringPlan {
  const { profile, match, config, template } = input;
  const jobId = input.jobId ?? match.jobId;
  const jobAnalysisId = input.jobAnalysisId;

  const reqs = Array.from(indexRequirements(match).values());
  const requiredSkillNorms = collectRequiredMatchedSkillNorms(profile, reqs);

  const operations: TailoringOperation[] = [];

  // --- CONTACT (sempre incluído quando existe) ---
  if (profile.contact?.id) {
    operations.push(
      buildSelectOp(profile.contact.id, ResumeSection.CONTACT, {
        matchedRequirementIds: [],
        requiredMatchedRequirementIds: [],
        relevanceScore: 1,
      }),
    );
  }

  // --- SKILLS (selecionar por match + completar por relevância até limite) ---
  const skillRelevance = new Map<string, ItemRelevance>();
  for (const skill of profile.skills ?? []) {
    skillRelevance.set(skill.id, computeSkillRelevance(skill, reqs));
  }
  const selectedSkills = selectTopByRelevance(
    profile.skills ?? [],
    skillRelevance,
    config.maxSkillsListed,
    (a, b) => {
      const na = normalizeOrNull(a.nameNormalized ?? a.canonicalName ?? a.name) ?? '';
      const nb = normalizeOrNull(b.nameNormalized ?? b.canonicalName ?? b.name) ?? '';
      if (na < nb) return -1;
      if (na > nb) return 1;
      return a.id.localeCompare(b.id);
    },
  );
  for (const skill of selectedSkills) {
    operations.push(buildSelectOp(skill.id, ResumeSection.SKILLS, skillRelevance.get(skill.id)));
  }
  // reorder skills: relevância ao match desc, nome normalizado asc
  const orderedSkills = stableSort(selectedSkills, (a, b) => {
    const ra = skillRelevance.get(a.id)?.relevanceScore ?? 0;
    const rb = skillRelevance.get(b.id)?.relevanceScore ?? 0;
    if (rb !== ra) return rb - ra;
    const na = normalizeOrNull(a.nameNormalized ?? a.canonicalName ?? a.name) ?? '';
    const nb = normalizeOrNull(b.nameNormalized ?? b.canonicalName ?? b.name) ?? '';
    if (na < nb) return -1;
    if (na > nb) return 1;
    return a.id.localeCompare(b.id);
  });
  if (orderedSkills.length > 0) {
    operations.push(
      buildReorderOp(
        ResumeSection.SKILLS,
        orderedSkills.map((s) => s.id),
      ),
    );
  }
  // highlight skills required matched/partial
  for (const skill of orderedSkills) {
    if (requiredMatched(skillRelevance.get(skill.id))) {
      operations.push(buildHighlightOp(skill.id, ResumeSection.SKILLS));
    }
  }

  // --- EXPERIENCES ---
  const expRelevance = new Map<string, ItemRelevance>();
  for (const exp of profile.experiences ?? []) {
    expRelevance.set(exp.id, computeExperienceRelevance(exp, reqs));
  }
  const selectedExperiences = selectTopByRelevance(
    profile.experiences ?? [],
    expRelevance,
    config.maxExperiences,
    (a, b) => {
      const byDate = compareByStartDesc(a, b);
      if (byDate !== 0) return byDate;
      return a.id.localeCompare(b.id);
    },
  );
  for (const exp of selectedExperiences) {
    operations.push(buildSelectOp(exp.id, ResumeSection.EXPERIENCE, expRelevance.get(exp.id)));
  }
  const orderedExperiences = stableSort(selectedExperiences, (a, b) => {
    if (config.orderExperiencesBy === 'recency') {
      const byDate = compareByStartDesc(a, b);
      if (byDate !== 0) return byDate;
      return a.id.localeCompare(b.id);
    }
    // relevance: count requisitos atendidos desc, tie-break startDate desc, ordem original
    const ra = expRelevance.get(a.id)?.relevanceScore ?? 0;
    const rb = expRelevance.get(b.id)?.relevanceScore ?? 0;
    if (rb !== ra) return rb - ra;
    const byDate = compareByStartDesc(a, b);
    if (byDate !== 0) return byDate;
    return a.id.localeCompare(b.id);
  });
  if (orderedExperiences.length > 0) {
    operations.push(
      buildReorderOp(
        ResumeSection.EXPERIENCE,
        orderedExperiences.map((e) => e.id),
      ),
    );
  }
  // highlight experiences that satisfy required matched/partial
  for (const exp of orderedExperiences) {
    if (requiredMatched(expRelevance.get(exp.id))) {
      operations.push(buildHighlightOp(exp.id, ResumeSection.EXPERIENCE));
    }
  }
  // truncate experiences (max bullets) - prioriza bullets que mencionam skills requeridas
  // Operação carrega apenas maxBullets (schema); regra de seleção é determinística e documentada.
  for (const exp of orderedExperiences) {
    const bullets = exp.bullets ?? [];
    if (bullets.length > config.maxBulletsPerExperience) {
      // O plano registra o limite; a seleção concreta de bullets (priorizando skills
      // requeridas, mantendo ordem original) é determinística e definida por
      // selectBulletIndexes (exportada) para uso pelo renderer/validação.
      operations.push(
        buildTruncateOp(exp.id, ResumeSection.EXPERIENCE, config.maxBulletsPerExperience),
      );
    }
  }

  // --- EDUCATIONS (sempre incluídas quando existem) ---
  const educations = profile.educations ?? [];
  const eduRelevance = new Map<string, ItemRelevance>();
  for (const edu of educations) {
    eduRelevance.set(edu.id, computeGenericRelevanceById(edu.id, reqs));
  }
  for (const edu of educations) {
    const rel = eduRelevance.get(edu.id);
    operations.push(
      buildSelectOp(edu.id, ResumeSection.EDUCATION, {
        matchedRequirementIds: rel?.matchedRequirementIds ?? [],
        requiredMatchedRequirementIds: rel?.requiredMatchedRequirementIds ?? [],
        relevanceScore: rel?.relevanceScore ?? 1, // incluída por política (obrigatória)
      }),
    );
  }
  const orderedEducations = stableSort(educations, (a, b) => {
    const byEndStart = compareByEndStartDesc(a, b);
    if (byEndStart !== 0) return byEndStart;
    return a.id.localeCompare(b.id);
  });
  if (orderedEducations.length > 0) {
    operations.push(
      buildReorderOp(
        ResumeSection.EDUCATION,
        orderedEducations.map((e) => e.id),
      ),
    );
  }
  for (const edu of orderedEducations) {
    if (requiredMatched(eduRelevance.get(edu.id))) {
      operations.push(buildHighlightOp(edu.id, ResumeSection.EDUCATION));
    }
  }

  // --- CERTIFICATIONS (respeitar includeCertifications) ---
  if (config.includeCertifications) {
    const certs = profile.certifications ?? [];
    const certRelevance = new Map<string, ItemRelevance>();
    for (const cert of certs) {
      certRelevance.set(cert.id, computeGenericRelevanceById(cert.id, reqs));
    }
    const orderedCerts = stableSort(certs, (a, b) => {
      const ra = certRelevance.get(a.id)?.relevanceScore ?? 0;
      const rb = certRelevance.get(b.id)?.relevanceScore ?? 0;
      if (rb !== ra) return rb - ra;
      return a.id.localeCompare(b.id);
    });
    for (const cert of orderedCerts) {
      operations.push(
        buildSelectOp(cert.id, ResumeSection.CERTIFICATION, certRelevance.get(cert.id)),
      );
    }
    if (orderedCerts.length > 0) {
      operations.push(
        buildReorderOp(
          ResumeSection.CERTIFICATION,
          orderedCerts.map((c) => c.id),
        ),
      );
    }
    for (const cert of orderedCerts) {
      if (requiredMatched(certRelevance.get(cert.id))) {
        operations.push(buildHighlightOp(cert.id, ResumeSection.CERTIFICATION));
      }
    }
  }

  // --- LANGUAGES (sem limite em config; seleciona todos, ordena por relevância) ---
  const langs = profile.languages ?? [];
  const langRelevance = new Map<string, ItemRelevance>();
  for (const lang of langs) {
    // match por itemId ou por nome/canonicalValue normalizado
    const base = computeGenericRelevanceById(lang.id, reqs);
    if (base.relevanceScore === 0) {
      // fallback: nome do idioma vs requisito matched (language)
      const names = new Set<string>();
      const n1 = normalizeOrNull(lang.languageNormalized ?? lang.language);
      if (n1) names.add(n1);
      const extra: string[] = [];
      const reqIds: string[] = [];
      let score = base.relevanceScore;
      const reqMatched: string[] = [];
      for (const req of reqs) {
        if (!isSatisfied(req.state)) continue;
        if (req.canonicalValueNorm && names.has(req.canonicalValueNorm)) {
          extra.push(req.id);
          reqIds.push(req.id);
          score += levelWeight(req.level);
          if (req.level === 'required') reqMatched.push(req.id);
        }
      }
      if (extra.length > 0) {
        langRelevance.set(lang.id, {
          matchedRequirementIds: uniqueStrings([...base.matchedRequirementIds, ...reqIds]).sort(),
          requiredMatchedRequirementIds: uniqueStrings([
            ...base.requiredMatchedRequirementIds,
            ...reqMatched,
          ]).sort(),
          relevanceScore: score,
        });
        continue;
      }
    }
    langRelevance.set(lang.id, base);
  }
  const orderedLangs = stableSort(langs, (a, b) => {
    const ra = langRelevance.get(a.id)?.relevanceScore ?? 0;
    const rb = langRelevance.get(b.id)?.relevanceScore ?? 0;
    if (rb !== ra) return rb - ra;
    const na = normalizeOrNull(a.languageNormalized ?? a.language) ?? '';
    const nb = normalizeOrNull(b.languageNormalized ?? b.language) ?? '';
    if (na < nb) return -1;
    if (na > nb) return 1;
    return a.id.localeCompare(b.id);
  });
  for (const lang of orderedLangs) {
    operations.push(buildSelectOp(lang.id, ResumeSection.LANGUAGE, langRelevance.get(lang.id)));
  }
  if (orderedLangs.length > 0) {
    operations.push(
      buildReorderOp(
        ResumeSection.LANGUAGE,
        orderedLangs.map((l) => l.id),
      ),
    );
  }
  for (const lang of orderedLangs) {
    if (requiredMatched(langRelevance.get(lang.id))) {
      operations.push(buildHighlightOp(lang.id, ResumeSection.LANGUAGE));
    }
  }

  // --- PROJECTS (respeitar includeProjects) ---
  if (config.includeProjects) {
    const projects = profile.projects ?? [];
    const projRelevance = new Map<string, ItemRelevance>();
    for (const p of projects) {
      projRelevance.set(p.id, computeProjectRelevance(p, reqs));
    }
    const orderedProjects = stableSort(projects, (a, b) => {
      const ra = projRelevance.get(a.id)?.relevanceScore ?? 0;
      const rb = projRelevance.get(b.id)?.relevanceScore ?? 0;
      if (rb !== ra) return rb - ra;
      const byDate = compareByEndStartDesc(a, b);
      if (byDate !== 0) return byDate;
      return a.id.localeCompare(b.id);
    });
    for (const p of orderedProjects) {
      operations.push(buildSelectOp(p.id, ResumeSection.PROJECT, projRelevance.get(p.id)));
    }
    if (orderedProjects.length > 0) {
      operations.push(
        buildReorderOp(
          ResumeSection.PROJECT,
          orderedProjects.map((p) => p.id),
        ),
      );
    }
    for (const p of orderedProjects) {
      if (requiredMatched(projRelevance.get(p.id))) {
        operations.push(buildHighlightOp(p.id, ResumeSection.PROJECT));
      }
    }
  }

  // --- SUMMARY VARIANT (TP-3) ---
  const summaryVariantId = selectSummaryVariantId(profile);
  if (summaryVariantId) {
    operations.push(buildSummaryVariantOp(summaryVariantId));
  }

  // TP-1: validar ids órfãos (também cobre summaryVariantId inexistente)
  assertNoOrphanOperationIds(operations, profile);

  const inputsHash = computeInputsHash({
    profile: profileForHash(profile),
    match: {
      jobId: match.jobId,
      jobAnalysisId: match.jobAnalysisId ?? jobAnalysisId,
      requirements: match.requirements ?? [],
      matches: match.matches ?? [],
    },
    config,
    template: { id: template.id, version: template.version },
  });
  const planHash = computePlanHash({ template, operations });

  return {
    schemaVersion: '1.0.0',
    planId: input.planId,
    resumeOriginalId: profile.resumeOriginalId,
    profileId: profile.profileId,
    jobId,
    jobAnalysisId,
    template: { id: template.id, version: template.version },
    operations,
    inputsHash,
    planHash,
    createdAt: input.createdAt,
  };
}

/**
 * Seleciona índices de bullets a manter (determinístico).
 * - Prioriza bullets que mencionam skills requeridas (match normalizado/literal).
 * - Mantém ordem original dos restantes.
 * - Nunca cria bullet.
 *
 * Exportado para teste/auditoria da regra (o op truncate carrega apenas maxBullets).
 */
export function selectBulletIndexes(
  bullets: string[],
  maxBullets: number,
  requiredSkillNorms: Set<string>,
): number[] {
  if (maxBullets <= 0) return [];
  if (bullets.length <= maxBullets) return bullets.map((_, i) => i);

  const preferred: number[] = [];
  const rest: number[] = [];
  for (let i = 0; i < bullets.length; i += 1) {
    if (bulletMentionsRequiredSkill(bullets[i] ?? '', requiredSkillNorms)) {
      preferred.push(i);
    } else {
      rest.push(i);
    }
  }

  const picked: number[] = [];
  for (const idx of preferred) {
    if (picked.length >= maxBullets) break;
    picked.push(idx);
  }
  for (const idx of rest) {
    if (picked.length >= maxBullets) break;
    picked.push(idx);
  }

  // manter ordem original dos selecionados
  picked.sort((a, b) => a - b);
  return picked;
}

function profileForHash(profile: CanonicalProfileSnapshot): unknown {
  // Snapshot relevante: somente dados que influenciam seleção/ordem/render.
  return {
    profileId: profile.profileId,
    resumeOriginalId: profile.resumeOriginalId,
    contact: profile.contact
      ? {
          id: profile.contact.id,
          fullName: profile.contact.fullName ?? null,
          email: profile.contact.email ?? null,
          phone: profile.contact.phone ?? null,
          location: profile.contact.location ?? null,
          links: profile.contact.links ?? [],
        }
      : null,
    summaryVariants: (profile.summaryVariants ?? []).map((s) => ({
      id: s.id,
      text: s.text,
      isPrimary: s.isPrimary ?? false,
    })),
    skills: (profile.skills ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      nameNormalized: s.nameNormalized ?? null,
      canonicalName: s.canonicalName ?? null,
      level: s.level ?? null,
    })),
    experiences: (profile.experiences ?? []).map((e) => ({
      id: e.id,
      company: e.company,
      role: e.role,
      location: e.location ?? null,
      startDate: e.startDate ?? null,
      endDate: e.endDate ?? null,
      isCurrent: e.isCurrent ?? false,
      bullets: e.bullets ?? [],
      skillsMentioned: e.skillsMentioned ?? [],
    })),
    educations: (profile.educations ?? []).map((e) => ({
      id: e.id,
      institution: e.institution,
      degree: e.degree ?? null,
      fieldOfStudy: e.fieldOfStudy ?? null,
      startDate: e.startDate ?? null,
      endDate: e.endDate ?? null,
    })),
    certifications: (profile.certifications ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      issuer: c.issuer ?? null,
      issuedAt: c.issuedAt ?? null,
      expiresAt: c.expiresAt ?? null,
      credentialId: c.credentialId ?? null,
    })),
    languages: (profile.languages ?? []).map((l) => ({
      id: l.id,
      language: l.language,
      languageNormalized: l.languageNormalized ?? null,
      proficiency: l.proficiency ?? null,
    })),
    projects: (profile.projects ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description ?? null,
      url: p.url ?? null,
      startDate: p.startDate ?? null,
      endDate: p.endDate ?? null,
      skillsMentioned: p.skillsMentioned ?? [],
    })),
  };
}
