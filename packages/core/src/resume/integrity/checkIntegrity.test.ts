import { describe, expect, it } from 'vitest';
import { ResumeSection } from '@autojob/shared';
import type { TemplateDescriptor } from '@autojob/shared';
import { extractDocxText } from '../extractDocx.js';
import { computePlanHash } from '../tailoring/hash.js';
import { buildTailoringPlan } from '../tailoring/plan.js';
import type { CanonicalProfileSnapshot } from '../tailoring/types.js';
import { renderTailoredDocx } from '../render/renderDocx.js';
import { getTemplateDescriptor } from '../template/registry.js';
import { checkIntegrity } from './checkIntegrity.js';

const UUID = {
  plan: '11111111-1111-4111-8111-111111111111',
  profile: '22222222-2222-4222-8222-222222222222',
  resume: '33333333-3333-4333-8333-333333333333',
  job: '44444444-4444-4444-8444-444444444444',
  analysis: '55555555-5555-4555-8555-555555555555',
  tailored: '66666666-6666-4666-8666-666666666666',
};

function makeProfile(): CanonicalProfileSnapshot {
  return {
    profileId: UUID.profile,
    resumeOriginalId: UUID.resume,
    contact: {
      id: 'contact-1',
      fullName: 'Maria Silva',
      email: 'maria.silva@example.com',
      phone: '+55 11 99999-0000',
      location: 'São Paulo, SP',
      links: [{ label: 'LinkedIn', url: 'https://linkedin.com/in/mariasilva' }],
    },
    summaryVariants: [
      { id: 'sum-1', text: 'Engenheira de software com foco em backend.', isPrimary: true },
    ],
    skills: [
      {
        id: 'skill-ts',
        name: 'TypeScript',
        nameNormalized: 'typescript',
        canonicalName: 'typescript',
      },
      { id: 'skill-node', name: 'Node.js', nameNormalized: 'nodejs', canonicalName: 'nodejs' },
      { id: 'skill-go', name: 'Go', nameNormalized: 'go', canonicalName: 'go' },
    ],
    experiences: [
      {
        id: 'exp-1',
        company: 'Acme Corp',
        role: 'Desenvolvedora Backend',
        location: 'Remoto',
        startDate: { year: 2022, month: 1, precision: 'month', raw: 'jan/2022' },
        isCurrent: true,
        bullets: [
          'Construiu APIs em Node.js com TypeScript.',
          'Liderou migração de monólito.',
          'Melhorou observabilidade com métricas.',
        ],
        skillsMentioned: ['nodejs', 'typescript'],
      },
    ],
    educations: [
      {
        id: 'edu-1',
        institution: 'USP',
        degree: 'Bacharelado',
        fieldOfStudy: 'Ciência da Computação',
        startDate: { year: 2015, precision: 'year', raw: '2015' },
        endDate: { year: 2019, precision: 'year', raw: '2019' },
      },
    ],
    certifications: [
      {
        id: 'cert-1',
        name: 'AWS Certified Developer',
        issuer: 'Amazon',
        issuedAt: { year: 2023, precision: 'year', raw: '2023' },
      },
    ],
    languages: [
      {
        id: 'lang-pt',
        language: 'Português',
        languageNormalized: 'portugues',
        proficiency: 'native',
      },
      { id: 'lang-en', language: 'Inglês', languageNormalized: 'ingles', proficiency: 'advanced' },
    ],
    projects: [
      {
        id: 'proj-1',
        name: 'AutoJob',
        description: 'Plataforma de candidatura com trilha auditável.',
        url: 'https://github.com/example/autojob',
        skillsMentioned: ['typescript', 'nodejs'],
      },
    ],
  };
}

function makePlan(profile: CanonicalProfileSnapshot) {
  return buildTailoringPlan({
    planId: UUID.plan,
    createdAt: '2026-01-01T00:00:00.000Z',
    profile,
    jobId: UUID.job,
    jobAnalysisId: UUID.analysis,
    match: {
      jobId: UUID.job,
      jobAnalysisId: UUID.analysis,
      requirements: [
        {
          id: 'req-node',
          category: 'skill',
          text: 'Node.js',
          canonicalValue: 'nodejs',
          level: 'required',
        },
        {
          id: 'req-ts',
          category: 'skill',
          text: 'TypeScript',
          canonicalValue: 'typescript',
          level: 'required',
        },
      ],
      matches: [
        {
          requirementId: 'req-node',
          state: 'matched',
          matchedBy: [{ kind: 'skill', itemId: 'skill-node', evidence: 'skill' }],
        },
        {
          requirementId: 'req-ts',
          state: 'matched',
          matchedBy: [{ kind: 'skill', itemId: 'skill-ts', evidence: 'skill' }],
        },
      ],
    },
    config: {
      maxExperiences: 2,
      maxBulletsPerExperience: 2,
      maxSkillsListed: 20,
      includeProjects: true,
      includeCertifications: true,
      orderExperiencesBy: 'relevance',
    },
    template: { id: 'classic', version: '1.0.0' },
  });
}

function makeTemplate(): TemplateDescriptor {
  return getTemplateDescriptor('classic', '1.0.0');
}

async function makeRendered() {
  const profile = makeProfile();
  const plan = makePlan(profile);
  const rendered = await renderTailoredDocx({ plan, profile });
  return { profile, plan, rendered, template: makeTemplate() };
}

describe('checkIntegrity', () => {
  it('round-trip feliz: renderTailoredDocx -> checkIntegrity => ok=true', async () => {
    const { profile, plan, rendered, template } = await makeRendered();

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(check.ok).toBe(true);
    expect(check.violations).toEqual([]);
    expect(check.tailoredResumeId).toBe(UUID.tailored);
    expect(check.planHash).toBe(plan.planHash);
    expect(check.templateId).toBe('classic');
    expect(check.templateVersion).toBe('1.0.0');
    expect(check.checkerVersion).toBe('1.0.0');
  });

  it('detecta TEMPLATE_MISMATCH quando template diverge', async () => {
    const { profile, plan, rendered } = await makeRendered();
    const wrongTemplate: TemplateDescriptor = {
      ...makeTemplate(),
      version: '9.9.9',
    };

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template: wrongTemplate,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(check.ok).toBe(false);
    expect(check.violations.some((v) => v.code === 'TEMPLATE_MISMATCH')).toBe(true);
  });

  it('detecta PLAN_HASH_MISMATCH quando planHash não bate', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    const tamperedPlan = { ...plan, planHash: '0'.repeat(64) };

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan: tamperedPlan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(check.ok).toBe(false);
    expect(check.violations.some((v) => v.code === 'PLAN_HASH_MISMATCH')).toBe(true);
  });

  it('detecta INVENTED_SKILL quando texto renderizado contém skill fora do canônico', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    const real = await extractDocxText(rendered.buffer);

    // Forja: adiciona uma skill inventada no texto extraído
    const forgedText = real.text + '\nKotlinInventada (destaque)';
    const forgedLines = [...real.lines, 'KotlinInventada (destaque)'];

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
      extractors: {
        extractDocxText: async () => ({
          kind: 'docx',
          text: forgedText,
          lines: forgedLines,
          paragraphs: [forgedText],
          warnings: [],
        }),
      },
    });

    expect(check.ok).toBe(false);
    expect(check.violations.some((v) => v.code === 'INVENTED_SKILL')).toBe(true);
    const inv = check.violations.find((v) => v.code === 'INVENTED_SKILL');
    expect(inv?.found).toContain('KotlinInventada');
  });

  it('detecta INVENTED_CERTIFICATION quando texto renderizado contém certificação fora do canônico', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    const real = await extractDocxText(rendered.buffer);

    // Forja: adiciona uma certificação inventada no texto extraído.
    // Formato com " — " e sufixo "(destaque)" aciona o caminho cert-like (não skill-like) do detector.
    const forgedLine = 'PMP Inventada — PMI (destaque)';
    const forgedText = real.text + '\n' + forgedLine;
    const forgedLines = [...real.lines, forgedLine];

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
      extractors: {
        extractDocxText: async () => ({
          kind: 'docx',
          text: forgedText,
          lines: forgedLines,
          paragraphs: [forgedText],
          warnings: [],
        }),
      },
    });

    expect(check.ok).toBe(false);
    expect(check.violations.some((v) => v.code === 'INVENTED_CERTIFICATION')).toBe(true);
    const inv = check.violations.find((v) => v.code === 'INVENTED_CERTIFICATION');
    expect(inv?.found).toContain('PMP Inventada');
  });

  it('detecta DATE_MISMATCH quando data renderizada diverge', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    const real = await extractDocxText(rendered.buffer);

    // Forja: altera a data da experiência (jan/2022 -> jan/2099)
    const forgedText = real.text.replace('jan/2022', 'jan/2099');
    const forgedLines = real.lines.map((l) => l.replace('jan/2022', 'jan/2099'));

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
      extractors: {
        extractDocxText: async () => ({
          kind: 'docx',
          text: forgedText,
          lines: forgedLines,
          paragraphs: [forgedText],
          warnings: [],
        }),
      },
    });

    expect(check.ok).toBe(false);
    expect(check.violations.some((v) => v.code === 'DATE_MISMATCH')).toBe(true);
  });

  it('detecta TEXT_ALTERED quando texto factual é alterado', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    const real = await extractDocxText(rendered.buffer);

    // Forja: altera nome da empresa (dado canônico)
    const forgedText = real.text.replace('Acme Corp', 'Evil Corp');
    const forgedLines = real.lines.map((l) => l.replace('Acme Corp', 'Evil Corp'));

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
      extractors: {
        extractDocxText: async () => ({
          kind: 'docx',
          text: forgedText,
          lines: forgedLines,
          paragraphs: [forgedText],
          warnings: [],
        }),
      },
    });

    expect(check.ok).toBe(false);
    expect(check.violations.some((v) => v.code === 'TEXT_ALTERED')).toBe(true);
  });

  it('detecta ORPHAN_ITEM_ID quando plano referencia item inexistente no perfil', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    // Injeta operação select apontando para item inexistente (mas mantém planHash coerente com o plano adulterado)
    const tamperedPlan = {
      ...plan,
      operations: [
        ...plan.operations,
        {
          op: 'select' as const,
          itemId: 'skill-fantasma',
          section: ResumeSection.SKILLS,
          reason: { matchedRequirements: [], relevanceScore: 0 },
        },
      ],
      // planHash propositalmente recalculado para não conflitar com o mismatch de hash (testa ORPHAN_ITEM_ID isolado)
    };
    // recalcula hash para que o mismatch estrutural não ofusque o órfão
    const { computePlanHash } = await import('../tailoring/hash.js');
    tamperedPlan.planHash = computePlanHash({
      template: tamperedPlan.template,
      operations: tamperedPlan.operations,
    });

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan: tamperedPlan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(check.ok).toBe(false);
    expect(check.violations.some((v) => v.code === 'ORPHAN_ITEM_ID')).toBe(true);
  });

  it('detecta ORPHAN_ITEM_ID quando plano adulterado tem highlight/truncate/reorder para item não selecionado/inexistente', async () => {
    const { profile, plan, rendered, template } = await makeRendered();

    // IDs inexistentes no snapshot e não selecionados para render.
    const orphanSkillId = 'skill-ghost-not-selected';
    const orphanExpId = 'exp-ghost-not-selected';

    const tamperedOperations = [
      ...plan.operations,
      // highlight em item inexistente/não selecionado
      {
        op: 'highlight' as const,
        itemId: orphanSkillId,
        section: ResumeSection.SKILLS,
        mode: 'bold' as const,
      },
      // truncate em item inexistente/não selecionado
      {
        op: 'truncate' as const,
        itemId: orphanExpId,
        section: ResumeSection.EXPERIENCE,
        maxBullets: 1,
      },
      // reorder referenciando id inexistente/não selecionado
      {
        op: 'reorder' as const,
        section: ResumeSection.SKILLS,
        orderedIds: ['skill-ts', orphanSkillId],
      },
    ];

    const tamperedPlan = {
      ...plan,
      operations: tamperedOperations,
      // Recalcula planHash para isolar o achado (sem mascarar com PLAN_HASH_MISMATCH).
      planHash: computePlanHash({ template: plan.template, operations: tamperedOperations }),
    };

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan: tamperedPlan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(check.ok).toBe(false);
    const orphanViolations = check.violations.filter((v) => v.code === 'ORPHAN_ITEM_ID');
    expect(orphanViolations.length).toBeGreaterThan(0);
    // Deve reportar os ids órfãos detectados.
    const found = orphanViolations.flatMap((v) => {
      const details = v.found as { orphanIds?: string[] } | undefined;
      return details?.orphanIds ?? [];
    });
    expect(found).toContain(orphanSkillId);
    expect(found).toContain(orphanExpId);
    // Não deve ser mascarado como "ok" nem apenas como mismatch de hash.
    expect(check.violations.some((v) => v.code === 'PLAN_HASH_MISMATCH')).toBe(false);
  });

  it('round-trip permanece ok (sem falsos positivos na projeção esperada)', async () => {
    const { profile, plan, rendered, template } = await makeRendered();

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(check.ok).toBe(true);
    expect(check.violations).toEqual([]);
  });

  it('detecta bullet extra injetado em experiência (conteúdo factual não esperado)', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    const real = await extractDocxText(rendered.buffer);

    // Forja: injeta um bullet factual extra que não existe no canônico/plan.
    const forgedBullet = 'Criou arquitetura blockchain quântica que reduziu custos em 90%.';
    const forgedLines = [...real.lines, forgedBullet];
    const forgedText = real.text + '\n' + forgedBullet;

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
      extractors: {
        extractDocxText: async () => ({
          kind: 'docx',
          text: forgedText,
          lines: forgedLines,
          paragraphs: [forgedText],
          warnings: [],
        }),
      },
    });

    expect(check.ok).toBe(false);
    const extra = check.violations.find(
      (v) => v.code === 'TEXT_ALTERED' && String(v.found ?? '').includes('blockchain quântica'),
    );
    expect(extra).toBeDefined();
    expect(extra?.path).toBe('rendered.text');
  });

  it('detecta parágrafo factual extra injetado (conteúdo não esperado)', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    const real = await extractDocxText(rendered.buffer);

    // Forja: injeta parágrafo factual livre (não skill/cert no formato heurístico).
    const forgedParagraph = 'Responsável por gerenciar equipe de 50 pessoas em Londres.';
    const forgedLines = [...real.lines, forgedParagraph];
    const forgedText = real.text + '\n' + forgedParagraph;

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
      extractors: {
        extractDocxText: async () => ({
          kind: 'docx',
          text: forgedText,
          lines: forgedLines,
          paragraphs: [forgedText],
          warnings: [],
        }),
      },
    });

    expect(check.ok).toBe(false);
    expect(
      check.violations.some(
        (v) => v.code === 'TEXT_ALTERED' && String(v.found ?? '').includes('Londres'),
      ),
    ).toBe(true);
  });

  it('detecta bullet extra duplicado de experiência (assinatura/contagem)', async () => {
    const { profile, plan, rendered, template } = await makeRendered();
    const real = await extractDocxText(rendered.buffer);

    // Forja: duplica um bullet esperado (contagem diverge).
    const duplicated = 'Construiu APIs em Node.js com TypeScript.';
    const forgedLines = [...real.lines, duplicated];
    const forgedText = real.text + '\n' + duplicated;

    const check = await checkIntegrity({
      tailoredResumeId: UUID.tailored,
      plan,
      profile,
      rendered: { format: 'docx', buffer: rendered.buffer },
      template,
      checkerVersion: '1.0.0',
      checkedAt: '2026-01-01T00:00:00.000Z',
      extractors: {
        extractDocxText: async () => ({
          kind: 'docx',
          text: forgedText,
          lines: forgedLines,
          paragraphs: [forgedText],
          warnings: [],
        }),
      },
    });

    expect(check.ok).toBe(false);
    expect(
      check.violations.some((v) => v.code === 'TEXT_ALTERED' && v.path === 'experiences[].bullets'),
    ).toBe(true);
  });
});
