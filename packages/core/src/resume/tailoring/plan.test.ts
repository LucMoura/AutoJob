import { describe, expect, it } from 'vitest';
import { AppError, TailoringPlanSchema } from '@autojob/shared';
import {
  buildTailoringPlan,
  computePlanHash,
  canonicalJson,
  selectBulletIndexes,
  assertNoOrphanOperationIds,
} from './index.js';
import type { BuildTailoringPlanInput, CanonicalProfileSnapshot } from './types.js';

const IDS = {
  plan: '11111111-1111-4111-8111-111111111111',
  profile: '22222222-2222-4222-8222-222222222222',
  resume: '33333333-3333-4333-8333-333333333333',
  job: '44444444-4444-4444-8444-444444444444',
  analysis: '55555555-5555-4555-8555-555555555555',
};

function makeProfile(overrides: Partial<CanonicalProfileSnapshot> = {}): CanonicalProfileSnapshot {
  return {
    profileId: IDS.profile,
    resumeOriginalId: IDS.resume,
    contact: {
      id: 'contact-1',
      fullName: 'Ana Silva',
      email: 'ana@example.com',
      location: 'São Paulo, SP',
      links: [{ label: 'LinkedIn', url: 'https://linkedin.com/in/ana' }],
    },
    summaryVariants: [
      { id: 'sum-1', text: 'Desenvolvedora backend.', isPrimary: true },
      { id: 'sum-2', text: 'Engenheira de software.', isPrimary: false },
    ],
    skills: [
      {
        id: 'skill-ts',
        name: 'TypeScript',
        nameNormalized: 'typescript',
        canonicalName: 'typescript',
      },
      { id: 'skill-node', name: 'Node.js', nameNormalized: 'nodejs', canonicalName: 'nodejs' },
      { id: 'skill-python', name: 'Python', nameNormalized: 'python', canonicalName: 'python' },
      { id: 'skill-go', name: 'Go', nameNormalized: 'go', canonicalName: 'go' },
    ],
    experiences: [
      {
        id: 'exp-1',
        company: 'Acme',
        role: 'Dev Backend',
        startDate: { year: 2022, month: 1, precision: 'month', raw: '01/2022' },
        endDate: undefined,
        isCurrent: true,
        bullets: [
          'Construiu APIs em Node.js e TypeScript',
          'Liderou migração para PostgreSQL',
          'Documentou processos internos',
          'Melhorou observabilidade',
          'Participou de rituais ágeis',
        ],
        skillsMentioned: ['nodejs', 'typescript'],
      },
      {
        id: 'exp-2',
        company: 'Beta',
        role: 'Dev Jr',
        startDate: { year: 2020, month: 3, precision: 'month', raw: '03/2020' },
        endDate: { year: 2021, month: 12, precision: 'month', raw: '12/2021' },
        isCurrent: false,
        bullets: ['Fez scripts em Python', 'Ajudou no suporte'],
        skillsMentioned: ['python'],
      },
      {
        id: 'exp-3',
        company: 'Gamma',
        role: 'Estagiária',
        startDate: { year: 2019, month: 1, precision: 'month', raw: '01/2019' },
        endDate: { year: 2019, month: 12, precision: 'month', raw: '12/2019' },
        isCurrent: false,
        bullets: ['Aprendeu boas práticas'],
        skillsMentioned: [],
      },
    ],
    educations: [
      {
        id: 'edu-1',
        institution: 'Universidade X',
        degree: 'Bacharelado',
        fieldOfStudy: 'Ciência da Computação',
        startDate: { year: 2016, precision: 'year', raw: '2016' },
        endDate: { year: 2020, precision: 'year', raw: '2020' },
      },
    ],
    certifications: [
      {
        id: 'cert-1',
        name: 'AWS CCP',
        issuer: 'AWS',
        issuedAt: { year: 2023, precision: 'year', raw: '2023' },
      },
      { id: 'cert-2', name: 'Scrum', issuer: 'Scrum.org' },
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
        name: 'API OSS',
        description: 'Projeto open source',
        skillsMentioned: ['typescript', 'nodejs'],
      },
      {
        id: 'proj-2',
        name: 'Data Tool',
        description: 'Ferramenta de dados',
        skillsMentioned: ['python'],
      },
    ],
    ...overrides,
  };
}

function makeMatch() {
  return {
    schemaVersion: '1.0.0' as const,
    jobId: IDS.job,
    jobAnalysisId: IDS.analysis,
    requirements: [
      {
        id: 'req-ts',
        category: 'skill',
        text: 'TypeScript',
        canonicalValue: 'typescript',
        level: 'required' as const,
      },
      {
        id: 'req-node',
        category: 'skill',
        text: 'Node.js',
        canonicalValue: 'nodejs',
        level: 'required' as const,
      },
      {
        id: 'req-python',
        category: 'skill',
        text: 'Python',
        canonicalValue: 'python',
        level: 'preferred' as const,
      },
      {
        id: 'req-aws',
        category: 'certification',
        text: 'AWS',
        canonicalValue: 'aws',
        level: 'preferred' as const,
      },
      {
        id: 'req-en',
        category: 'language',
        text: 'Inglês',
        canonicalValue: 'ingles',
        level: 'required' as const,
      },
    ],
    matches: [
      {
        requirementId: 'req-ts',
        state: 'matched' as const,
        matchedBy: [{ kind: 'skill' as const, itemId: 'skill-ts', evidence: 'literal' }],
      },
      {
        requirementId: 'req-node',
        state: 'matched' as const,
        matchedBy: [{ kind: 'skill' as const, itemId: 'skill-node', evidence: 'literal' }],
      },
      {
        requirementId: 'req-python',
        state: 'partial' as const,
        matchedBy: [{ kind: 'skill' as const, itemId: 'skill-python', evidence: 'literal' }],
      },
      { requirementId: 'req-aws', state: 'missing' as const, matchedBy: [] },
      {
        requirementId: 'req-en',
        state: 'matched' as const,
        matchedBy: [{ kind: 'language' as const, itemId: 'lang-en', evidence: 'literal' }],
      },
    ],
  };
}

function makeInput(overrides: Partial<BuildTailoringPlanInput> = {}): BuildTailoringPlanInput {
  return {
    planId: IDS.plan,
    createdAt: '2026-06-01T12:00:00.000Z',
    profile: makeProfile(),
    match: makeMatch(),
    jobAnalysisId: IDS.analysis,
    config: {
      maxExperiences: 4,
      maxBulletsPerExperience: 4,
      maxSkillsListed: 20,
      includeProjects: true,
      includeCertifications: true,
      orderExperiencesBy: 'relevance',
    },
    template: { id: 'ats-classic', version: '1.0.0' },
    ...overrides,
  };
}

describe('buildTailoringPlan (PR-2)', () => {
  it('é determinístico: mesmo input => mesmo planHash/inputsHash/operations', () => {
    const input = makeInput();
    const a = buildTailoringPlan(input);
    const b = buildTailoringPlan(input);

    expect(a).toEqual(b);
    expect(a.planHash).toBe(b.planHash);
    expect(a.inputsHash).toBe(b.inputsHash);
    expect(a.operations).toEqual(b.operations);

    // hashes explícitos estáveis (recomputação do planHash)
    expect(a.planHash).toBe(computePlanHash({ template: a.template, operations: a.operations }));
    expect(a.inputsHash).toMatch(/^[a-f0-9]{64}$/);
    expect(a.planHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('produz plano válido pelo schema compartilhado', () => {
    const plan = buildTailoringPlan(makeInput());
    const parsed = TailoringPlanSchema.safeParse(plan);
    expect(parsed.success).toBe(true);
  });

  it('respeita limites de config (maxExperiences/maxSkillsListed/maxBulletsPerExperience)', () => {
    const plan = buildTailoringPlan(
      makeInput({
        config: {
          maxExperiences: 1,
          maxBulletsPerExperience: 2,
          maxSkillsListed: 2,
          includeProjects: true,
          includeCertifications: true,
          orderExperiencesBy: 'relevance',
        },
      }),
    );

    const selectedSkills = plan.operations.filter(
      (o) => o.op === 'select' && o.section === 'skills',
    );
    const selectedExps = plan.operations.filter(
      (o) => o.op === 'select' && o.section === 'experience',
    );
    const truncates = plan.operations.filter(
      (o) => o.op === 'truncate' && o.section === 'experience',
    );

    expect(selectedSkills).toHaveLength(2);
    // os mais relevantes (ts, node) devem ser mantidos
    expect(selectedSkills.map((o) => (o as { itemId: string }).itemId).sort()).toEqual([
      'skill-node',
      'skill-ts',
    ]);

    expect(selectedExps).toHaveLength(1);
    expect((selectedExps[0] as { itemId: string }).itemId).toBe('exp-1'); // mais relevante

    expect(truncates).toHaveLength(1);
    expect(truncates[0]).toMatchObject({
      op: 'truncate',
      itemId: 'exp-1',
      section: 'experience',
      maxBullets: 2,
    });
  });

  it('includeProjects/includeCertifications false omite seções', () => {
    const plan = buildTailoringPlan(
      makeInput({
        config: {
          maxExperiences: 4,
          maxBulletsPerExperience: 4,
          maxSkillsListed: 20,
          includeProjects: false,
          includeCertifications: false,
          orderExperiencesBy: 'relevance',
        },
      }),
    );

    expect(plan.operations.some((o) => 'section' in o && o.section === 'project')).toBe(false);
    expect(plan.operations.some((o) => 'section' in o && o.section === 'certification')).toBe(
      false,
    );
    // outras seções permanecem
    expect(plan.operations.some((o) => 'section' in o && o.section === 'education')).toBe(true);
    expect(plan.operations.some((o) => 'section' in o && o.section === 'contact')).toBe(true);
  });

  it('sem summaryVariants => não emite set-summary-variant', () => {
    const plan = buildTailoringPlan(
      makeInput({
        profile: makeProfile({ summaryVariants: [] }),
      }),
    );
    expect(plan.operations.some((o) => o.op === 'set-summary-variant')).toBe(false);
  });

  it('set-summary-variant escolhe isPrimary', () => {
    const plan = buildTailoringPlan(makeInput());
    const op = plan.operations.find((o) => o.op === 'set-summary-variant');
    expect(op).toEqual({ op: 'set-summary-variant', summaryVariantId: 'sum-1' });
  });

  it('órfão detectado => TAILORING_PLAN_INVALID', () => {
    const plan = buildTailoringPlan(makeInput());
    // corrompe propositalmente para validar guarda TP-1
    const badOps = [
      ...plan.operations,
      {
        op: 'select',
        itemId: 'ghost-999',
        section: 'skills',
        reason: { matchedRequirements: [], relevanceScore: 0 },
      },
    ] as typeof plan.operations;
    expect(() => assertNoOrphanOperationIds(badOps, makeProfile())).toThrowError(AppError);
    try {
      assertNoOrphanOperationIds(badOps, makeProfile());
    } catch (e) {
      const err = e as AppError;
      expect(err.code).toBe('TAILORING_PLAN_INVALID');
      expect(err.details?.orphanIds).toContain('ghost-999');
    }
  });

  it('reorder de experiências por relevance e por recency é estável/determinístico', () => {
    const byRelevance = buildTailoringPlan(
      makeInput({
        config: { ...makeInput().config, orderExperiencesBy: 'relevance', maxExperiences: 3 },
      }),
    );
    const byRecency = buildTailoringPlan(
      makeInput({
        config: { ...makeInput().config, orderExperiencesBy: 'recency', maxExperiences: 3 },
      }),
    );

    const relOrder = (
      byRelevance.operations.find((o) => o.op === 'reorder' && o.section === 'experience') as {
        orderedIds: string[];
      }
    ).orderedIds;
    const recOrder = (
      byRecency.operations.find((o) => o.op === 'reorder' && o.section === 'experience') as {
        orderedIds: string[];
      }
    ).orderedIds;

    // relevance: exp-1 (2 reqs matched/partial: ts,node) > exp-2 (python partial) > exp-3
    expect(relOrder[0]).toBe('exp-1');
    expect(relOrder[1]).toBe('exp-2');
    expect(relOrder[2]).toBe('exp-3');

    // recency: startDate desc => exp-1 (2022) > exp-2 (2020) > exp-3 (2019)
    expect(recOrder).toEqual(['exp-1', 'exp-2', 'exp-3']);
  });

  it('reorder de skills por relevância desc, nome normalizado asc', () => {
    const plan = buildTailoringPlan(
      makeInput({ config: { ...makeInput().config, maxSkillsListed: 4 } }),
    );
    const skillOrder = (
      plan.operations.find((o) => o.op === 'reorder' && o.section === 'skills') as {
        orderedIds: string[];
      }
    ).orderedIds;
    // ts e node: score 2 (required matched). python: score 1 (preferred partial). go: 0.
    // tie ts/node by normalized name: nodejs < typescript
    expect(skillOrder).toEqual(['skill-node', 'skill-ts', 'skill-python', 'skill-go']);
  });

  it('educação sempre incluída e reorder por end/start desc', () => {
    const plan = buildTailoringPlan(makeInput());
    const eduSelects = plan.operations.filter(
      (o) => o.op === 'select' && o.section === 'education',
    );
    expect(eduSelects).toHaveLength(1);
    const eduReorder = plan.operations.find(
      (o) => o.op === 'reorder' && o.section === 'education',
    ) as { orderedIds: string[] };
    expect(eduReorder.orderedIds).toEqual(['edu-1']);
  });

  it('highlight apenas itens com requisito required matched/partial', () => {
    const plan = buildTailoringPlan(makeInput());
    const highlights = plan.operations.filter((o) => o.op === 'highlight') as Array<{
      itemId: string;
      section: string;
      mode: string;
    }>;
    const highlightedIds = highlights.map((h) => h.itemId).sort();
    // skill-ts (req required matched), skill-node (required matched), lang-en (required matched), exp-1 mentions ts/node required
    expect(highlightedIds).toContain('skill-ts');
    expect(highlightedIds).toContain('skill-node');
    expect(highlightedIds).toContain('lang-en');
    expect(highlightedIds).toContain('exp-1');
    // python é preferred partial -> não highlight
    expect(highlightedIds).not.toContain('skill-python');
    // cert-2 não matched required
    expect(highlightedIds).not.toContain('cert-2');
  });

  it('planHash depende de template+operations (não de createdAt/planId/inputsHash)', () => {
    const a = buildTailoringPlan(makeInput());
    const b = buildTailoringPlan(
      makeInput({
        planId: '99999999-9999-4999-8999-999999999999',
        createdAt: '2030-01-01T00:00:00.000Z',
      }),
    );
    expect(a.planHash).toBe(b.planHash);
    expect(a.inputsHash).toBe(b.inputsHash); // inputsHash também não inclui planId/createdAt
    expect(a.planId).not.toBe(b.planId);
    expect(a.createdAt).not.toBe(b.createdAt);
  });

  it('inputsHash muda quando config relevante muda', () => {
    const a = buildTailoringPlan(makeInput());
    const b = buildTailoringPlan(
      makeInput({ config: { ...makeInput().config, maxSkillsListed: 2 } }),
    );
    expect(a.inputsHash).not.toBe(b.inputsHash);
  });

  it('não inventa dados: operações não contêm campos de texto livre', () => {
    const plan = buildTailoringPlan(makeInput());
    const json = JSON.stringify(plan.operations);
    // não deve conter nomes/textos do perfil
    expect(json).not.toContain('Ana Silva');
    expect(json).not.toContain('Desenvolvedora backend');
    expect(json).not.toContain('Construiu APIs');
    expect(json).not.toContain('Universidade X');
    // contém apenas ids/enums/números conhecidos
    for (const op of plan.operations) {
      const keys = Object.keys(op).sort();
      for (const k of keys) {
        expect([
          'op',
          'itemId',
          'section',
          'reason',
          'orderedIds',
          'mode',
          'maxBullets',
          'summaryVariantId',
        ]).toContain(k);
      }
    }
  });
});

describe('selectBulletIndexes', () => {
  it('prioriza bullets que mencionam skills requeridas e mantém ordem original', () => {
    const bullets = [
      'Fez documentação',
      'Construiu APIs em Node.js',
      'Organizou reuniões',
      'Melhorou performance com TypeScript',
    ];
    const idx = selectBulletIndexes(bullets, 2, new Set(['nodejs', 'typescript']));
    expect(idx).toEqual([1, 3]); // mantém ordem original dos selecionados
  });

  it('completa com bullets restantes na ordem original quando faltam preferidos', () => {
    const bullets = ['A', 'Node.js work', 'C', 'D'];
    const idx = selectBulletIndexes(bullets, 3, new Set(['nodejs']));
    expect(idx).toEqual([0, 1, 2]);
  });
});

describe('canonicalJson/hash', () => {
  it('ordena chaves de objeto de forma estável', () => {
    const a = canonicalJson({ b: 1, a: 2, c: { z: 1, y: 2 } });
    const b = canonicalJson({ c: { y: 2, z: 1 }, a: 2, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":2,"b":1,"c":{"y":2,"z":1}}');
  });
});
