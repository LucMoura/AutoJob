/**
 * Renderer DOCX determinístico (T-0017 PR-3).
 * - Usa SOMENTE dados do CanonicalProfileSnapshot + TailoringPlan.operations.
 * - Não inventa texto factual. Não altera bullets/datas/nomes.
 * - Truncamento de bullets delega a selectBulletIndexes (fonte única).
 */
import { Packer } from 'docx';
import { AppError, ErrorCode, ResumeSection } from '@autojob/shared';
import type { TailoringOperation, TailoringPlan } from '@autojob/shared';
import { canonicalJson, selectBulletIndexes, sha256Hex } from '../tailoring/index.js';
import { assertNoOrphanOperationIds } from '../tailoring/plan.js';
import type {
  CanonicalCertification,
  CanonicalEducation,
  CanonicalExperience,
  CanonicalLanguage,
  CanonicalProfileSnapshot,
  CanonicalProject,
  CanonicalSkill,
} from '../tailoring/types.js';
import { getTemplate } from '../template/registry.js';
import type {
  RenderedCertification,
  RenderedContact,
  RenderedEducation,
  RenderedExperience,
  RenderedLanguage,
  RenderedProject,
  RenderedResumeContent,
  RenderedSkill,
  TemplateBuildMeta,
} from '../template/types.js';
import { comparisonNormalize } from '../parser/comparison.js';

export interface RenderTailoredDocxInput {
  plan: TailoringPlan;
  profile: CanonicalProfileSnapshot;
  /** Override opcional; default = plan.template. */
  template?: { id: string; version: string };
  /** Metadados fixos para determinismo. */
  meta?: Partial<TemplateBuildMeta>;
}

export interface RenderTailoredDocxResult {
  buffer: Buffer;
  format: 'docx';
  template: { id: string; version: string };
  /** Hash determinístico do conteúdo renderizado (não do zip). */
  contentHash: string;
}

const DEFAULT_META: TemplateBuildMeta = {
  // Data fixa (epoch 0) para determinismo quando caller não injeta.
  createdAtIso: '1970-01-01T00:00:00.000Z',
  creator: 'AutoJob',
  title: 'Resume',
};

function asMap<T extends { id: string }>(items: T[] | undefined): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items ?? []) {
    map.set(item.id, item);
  }
  return map;
}

function uniqueInOrder(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function getSelectedIds(ops: TailoringOperation[], section: ResumeSection): string[] {
  const out: string[] = [];
  for (const op of ops) {
    if (op.op === 'select' && op.section === section) out.push(op.itemId);
  }
  return uniqueInOrder(out);
}

function getOrderedIds(
  ops: TailoringOperation[],
  section: ResumeSection,
  selectedIds: string[],
): string[] {
  // Usa a última operação de reorder da seção (planner emite uma).
  let ordered: string[] | null = null;
  for (const op of ops) {
    if (op.op === 'reorder' && op.section === section) ordered = op.orderedIds;
  }
  if (!ordered) return selectedIds;
  const selected = new Set(selectedIds);
  const result: string[] = [];
  for (const id of ordered) {
    if (selected.has(id)) result.push(id);
  }
  // Inclui selecionados que por algum motivo não apareceram no reorder (defensivo).
  for (const id of selectedIds) {
    if (!result.includes(id)) result.push(id);
  }
  return uniqueInOrder(result);
}

function getHighlightModes(
  ops: TailoringOperation[],
  section: ResumeSection,
): Map<string, Set<'bold' | 'top-of-section'>> {
  const out = new Map<string, Set<'bold' | 'top-of-section'>>();
  for (const op of ops) {
    if (op.op !== 'highlight' || op.section !== section) continue;
    const set = out.get(op.itemId) ?? new Set<'bold' | 'top-of-section'>();
    set.add(op.mode);
    out.set(op.itemId, set);
  }
  return out;
}

function getTruncateMaxBullets(
  ops: TailoringOperation[],
  section: ResumeSection,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const op of ops) {
    if (op.op !== 'truncate' || op.section !== section) continue;
    // última vence (determinístico)
    out.set(op.itemId, op.maxBullets);
  }
  return out;
}

function formatPartialDate(
  date: { raw?: string; year: number; month?: number; day?: number } | undefined,
): string | undefined {
  if (!date) return undefined;
  // Preserva literal original quando disponível (anti-invenção / sem reescrita).
  if (typeof date.raw === 'string' && date.raw.trim().length > 0) return date.raw;
  // Fallback determinístico (não inventa mês/dia).
  if (typeof date.month === 'number' && typeof date.day === 'number') {
    return `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
  }
  if (typeof date.month === 'number') {
    return `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}`;
  }
  return String(date.year);
}

function formatDateRange(
  start: { raw?: string; year: number; month?: number; day?: number } | undefined,
  end: { raw?: string; year: number; month?: number; day?: number } | undefined,
  isCurrent?: boolean,
): string | undefined {
  const startLabel = formatPartialDate(start);
  const endLabel = isCurrent ? 'Atual' : formatPartialDate(end);
  if (startLabel && endLabel) return `${startLabel} - ${endLabel}`;
  return startLabel ?? endLabel;
}

function ensureKnownId(section: string, id: string, known: boolean): void {
  if (known) return;
  throw new AppError({
    code: ErrorCode.TAILORING_PLAN_INVALID,
    message: `Plano referencia item inexistente no perfil canônico (${section}:${id}).`,
    statusCode: 422,
    retryable: false,
    details: { section, itemId: id },
  });
}

function pickContact(
  profile: CanonicalProfileSnapshot,
  ops: TailoringOperation[],
): RenderedContact | undefined {
  const contact = profile.contact;
  if (!contact) return undefined;
  const selected = getSelectedIds(ops, ResumeSection.CONTACT);
  // Se plano não seleciona contato explicitamente, não força (mas planner atual seleciona).
  if (selected.length > 0 && !selected.includes(contact.id)) return undefined;
  if (selected.length === 0) {
    // Sem operação select de contato: manter comportamento conservador (não incluir).
    return undefined;
  }
  return {
    fullName: contact.fullName,
    email: contact.email,
    phone: contact.phone,
    location: contact.location,
    links: (contact.links ?? []).map((l) => ({ label: l.label, url: l.url })),
  };
}

function pickSummary(
  profile: CanonicalProfileSnapshot,
  ops: TailoringOperation[],
): { text: string } | undefined {
  let summaryVariantId: string | null = null;
  for (const op of ops) {
    if (op.op === 'set-summary-variant') summaryVariantId = op.summaryVariantId;
  }
  if (!summaryVariantId) return undefined;
  const found = (profile.summaryVariants ?? []).find((s) => s.id === summaryVariantId);
  if (!found) {
    throw new AppError({
      code: ErrorCode.TAILORING_PLAN_INVALID,
      message: `Plano referencia summary variant inexistente (${summaryVariantId}).`,
      statusCode: 422,
      retryable: false,
      details: { section: 'summary', itemId: summaryVariantId },
    });
  }
  return { text: found.text };
}

function skillIsHighlighted(
  skillId: string,
  highlights: Map<string, Set<'bold' | 'top-of-section'>>,
): boolean {
  const modes = highlights.get(skillId);
  if (!modes) return false;
  // bold explícito; top-of-section já é refletido pela ordem.
  return modes.has('bold');
}

function pickSkills(profile: CanonicalProfileSnapshot, ops: TailoringOperation[]): RenderedSkill[] {
  const map = asMap<CanonicalSkill>(profile.skills);
  const selected = getSelectedIds(ops, ResumeSection.SKILLS);
  const ordered = getOrderedIds(ops, ResumeSection.SKILLS, selected);
  const highlights = getHighlightModes(ops, ResumeSection.SKILLS);
  const out: RenderedSkill[] = [];
  for (const id of ordered) {
    const item = map.get(id);
    ensureKnownId('skills', id, !!item);
    if (!item) continue;
    out.push({ name: item.name, highlighted: skillIsHighlighted(id, highlights) });
  }
  return out;
}

function collectRequiredSkillNormsFromProfileAndOps(
  profile: CanonicalProfileSnapshot,
  ops: TailoringOperation[],
): Set<string> {
  // O plano não carrega o set de required skills; reconstruímos de forma determinística
  // a partir das skills destacadas (required matched) e seus nomes normalizados/canônicos.
  // Isso é usado apenas para seleção de bullets no truncate (sem inventar texto).
  const highlightedSkillIds = new Set<string>();
  for (const op of ops) {
    if (op.op === 'highlight' && op.section === ResumeSection.SKILLS)
      highlightedSkillIds.add(op.itemId);
  }
  const out = new Set<string>();
  for (const skill of profile.skills ?? []) {
    if (!highlightedSkillIds.has(skill.id)) continue;
    const values = [skill.canonicalName, skill.nameNormalized, skill.name];
    for (const v of values) {
      if (!v) continue;
      const n = comparisonNormalize(v);
      if (n) out.add(n);
    }
  }
  return out;
}

function pickExperiences(
  profile: CanonicalProfileSnapshot,
  ops: TailoringOperation[],
): RenderedExperience[] {
  const map = asMap<CanonicalExperience>(profile.experiences);
  const selected = getSelectedIds(ops, ResumeSection.EXPERIENCE);
  const ordered = getOrderedIds(ops, ResumeSection.EXPERIENCE, selected);
  const highlights = getHighlightModes(ops, ResumeSection.EXPERIENCE);
  const trunc = getTruncateMaxBullets(ops, ResumeSection.EXPERIENCE);
  const requiredSkillNorms = collectRequiredSkillNormsFromProfileAndOps(profile, ops);

  const out: RenderedExperience[] = [];
  for (const id of ordered) {
    const item = map.get(id);
    ensureKnownId('experiences', id, !!item);
    if (!item) continue;
    const originalBullets = item.bullets ?? [];
    const maxBullets = trunc.get(id);
    let bullets = originalBullets;
    if (typeof maxBullets === 'number' && originalBullets.length > maxBullets) {
      const indexes = selectBulletIndexes(originalBullets, maxBullets, requiredSkillNorms);
      bullets = indexes
        .map((i) => originalBullets[i])
        .filter((b): b is string => typeof b === 'string');
    }
    out.push({
      company: item.company,
      role: item.role,
      location: item.location,
      dateLabel: formatDateRange(item.startDate, item.endDate, item.isCurrent),
      bullets,
      highlighted: highlights.get(id)?.has('bold') ?? false,
    });
  }
  return out;
}

function pickEducations(
  profile: CanonicalProfileSnapshot,
  ops: TailoringOperation[],
): RenderedEducation[] {
  const map = asMap<CanonicalEducation>(profile.educations);
  const selected = getSelectedIds(ops, ResumeSection.EDUCATION);
  const ordered = getOrderedIds(ops, ResumeSection.EDUCATION, selected);
  const highlights = getHighlightModes(ops, ResumeSection.EDUCATION);
  const out: RenderedEducation[] = [];
  for (const id of ordered) {
    const item = map.get(id);
    ensureKnownId('educations', id, !!item);
    if (!item) continue;
    out.push({
      institution: item.institution,
      degree: item.degree,
      fieldOfStudy: item.fieldOfStudy,
      dateLabel: formatDateRange(item.startDate, item.endDate),
      highlighted: highlights.get(id)?.has('bold') ?? false,
    });
  }
  return out;
}

function pickCertifications(
  profile: CanonicalProfileSnapshot,
  ops: TailoringOperation[],
): RenderedCertification[] {
  const map = asMap<CanonicalCertification>(profile.certifications);
  const selected = getSelectedIds(ops, ResumeSection.CERTIFICATION);
  const ordered = getOrderedIds(ops, ResumeSection.CERTIFICATION, selected);
  const highlights = getHighlightModes(ops, ResumeSection.CERTIFICATION);
  const out: RenderedCertification[] = [];
  for (const id of ordered) {
    const item = map.get(id);
    ensureKnownId('certifications', id, !!item);
    if (!item) continue;
    const dateLabel = formatDateRange(item.issuedAt, item.expiresAt);
    out.push({
      name: item.name,
      issuer: item.issuer,
      dateLabel,
      credentialId: item.credentialId,
      highlighted: highlights.get(id)?.has('bold') ?? false,
    });
  }
  return out;
}

function pickLanguages(
  profile: CanonicalProfileSnapshot,
  ops: TailoringOperation[],
): RenderedLanguage[] {
  const map = asMap<CanonicalLanguage>(profile.languages);
  const selected = getSelectedIds(ops, ResumeSection.LANGUAGE);
  const ordered = getOrderedIds(ops, ResumeSection.LANGUAGE, selected);
  const highlights = getHighlightModes(ops, ResumeSection.LANGUAGE);
  const out: RenderedLanguage[] = [];
  for (const id of ordered) {
    const item = map.get(id);
    ensureKnownId('languages', id, !!item);
    if (!item) continue;
    out.push({
      language: item.language,
      proficiency: item.proficiency,
      highlighted: highlights.get(id)?.has('bold') ?? false,
    });
  }
  return out;
}

function pickProjects(
  profile: CanonicalProfileSnapshot,
  ops: TailoringOperation[],
): RenderedProject[] {
  const map = asMap<CanonicalProject>(profile.projects);
  const selected = getSelectedIds(ops, ResumeSection.PROJECT);
  const ordered = getOrderedIds(ops, ResumeSection.PROJECT, selected);
  const highlights = getHighlightModes(ops, ResumeSection.PROJECT);
  const out: RenderedProject[] = [];
  for (const id of ordered) {
    const item = map.get(id);
    ensureKnownId('projects', id, !!item);
    if (!item) continue;
    out.push({
      name: item.name,
      description: item.description,
      url: item.url,
      dateLabel: formatDateRange(item.startDate, item.endDate),
      skillsMentioned: [...(item.skillsMentioned ?? [])],
      highlighted: highlights.get(id)?.has('bold') ?? false,
    });
  }
  return out;
}

export function resolveRenderedContent(
  plan: TailoringPlan,
  profile: CanonicalProfileSnapshot,
): RenderedResumeContent {
  // Defense-in-depth (TP-1): rejeita operações com IDs órfãos/inconsistentes,
  // inclusive highlight/truncate/reorder de itens não selecionados para render.
  assertNoOrphanOperationIds(plan.operations ?? [], profile);
  const ops = plan.operations ?? [];
  return {
    contact: pickContact(profile, ops),
    summary: pickSummary(profile, ops),
    skills: pickSkills(profile, ops),
    experiences: pickExperiences(profile, ops),
    educations: pickEducations(profile, ops),
    certifications: pickCertifications(profile, ops),
    languages: pickLanguages(profile, ops),
    projects: pickProjects(profile, ops),
  };
}

/**
 * Hash determinístico do conteúdo renderizado (independe de metadados binários do zip).
 */
export function computeRenderedContentHash(input: {
  template: { id: string; version: string };
  planHash: string;
  content: RenderedResumeContent;
}): string {
  return sha256Hex(
    canonicalJson({
      template: { id: input.template.id, version: input.template.version },
      planHash: input.planHash,
      content: input.content,
    }),
  );
}

export async function renderTailoredDocx(
  input: RenderTailoredDocxInput,
): Promise<RenderTailoredDocxResult> {
  const templateRef = input.template ?? input.plan.template;
  const registered = getTemplate(templateRef.id, templateRef.version);

  const content = resolveRenderedContent(input.plan, input.profile);
  const meta: TemplateBuildMeta = {
    ...DEFAULT_META,
    ...(input.meta ?? {}),
  };

  const doc = registered.build({ content, meta });

  let buffer: Buffer;
  try {
    buffer = await Packer.toBuffer(doc);
  } catch (err) {
    throw new AppError({
      code: ErrorCode.TEMPLATE_RENDER_FAILED,
      message: 'Falha ao renderizar o template DOCX.',
      statusCode: 500,
      retryable: true,
      cause: err,
      details: { templateId: templateRef.id, templateVersion: templateRef.version },
    });
  }

  const contentHash = computeRenderedContentHash({
    template: { id: registered.descriptor.id, version: registered.descriptor.version },
    planHash: input.plan.planHash,
    content,
  });

  return {
    buffer,
    format: 'docx',
    template: { id: registered.descriptor.id, version: registered.descriptor.version },
    contentHash,
  };
}
