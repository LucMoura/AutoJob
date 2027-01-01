import { describe, expect, it } from 'vitest';
import { ResumeSection } from '@autojob/shared';
import { extractDocxText } from '../extractDocx.js';
import { buildTailoringPlan } from '../tailoring/plan.js';
import type { CanonicalProfileSnapshot } from '../tailoring/types.js';
import { getTemplateDescriptor, listTemplates } from '../template/registry.js';
import { renderTailoredDocx } from './renderDocx.js';

const UUID = {
  plan: '11111111-1111-4111-8111-111111111111',
  profile: '22222222-2222-4222-8222-222222222222',
  resume: '33333333-3333-4333-8333-333333333333',
  job: '44444444-4444-4444-8444-444444444444',
  analysis: '55555555-5555-4555-8555-555555555555',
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
      { id: 'sum-2', text: 'Resumo alternativo que não deve aparecer.' },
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
          'Escreveu documentação técnica.',
        ],
        skillsMentioned: ['nodejs', 'typescript'],
      },
      {
        id: 'exp-2',
        company: 'Beta Ltda',
        role: 'Engenheira de Software',
        startDate: { year: 2019, month: 3, precision: 'month', raw: 'mar/2019' },
        endDate: { year: 2021, month: 12, precision: 'month', raw: 'dez/2021' },
        bullets: ['Manteve serviços legados.', 'Automatizou deploys.'],
        skillsMentioned: ['go'],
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
        { id: 'req-go', category: 'skill', text: 'Go', canonicalValue: 'go', level: 'preferred' },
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
        {
          requirementId: 'req-go',
          state: 'partial',
          matchedBy: [{ kind: 'skill', itemId: 'skill-go', evidence: 'skill' }],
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

describe('template registry', () => {
  it('lista e resolve template classic@1.0.0', () => {
    const list = listTemplates();
    expect(list.some((t) => t.id === 'classic' && t.version === '1.0.0')).toBe(true);
    const desc = getTemplateDescriptor('classic', '1.0.0');
    expect(desc.format).toBe('docx');
    expect(desc.supportedSections).toContain(ResumeSection.EXPERIENCE);
    expect(desc.limits.maxBulletsPerExperience).toBeGreaterThan(0);
  });

  it('lança TEMPLATE_NOT_FOUND para template ausente', () => {
    expect(() => getTemplateDescriptor('classic', '9.9.9')).toThrowError(/Template não encontrado/);
    try {
      getTemplateDescriptor('nope', '1.0.0');
    } catch (err) {
      const e = err as { code?: string; statusCode?: number };
      expect(e.code).toBe('TEMPLATE_NOT_FOUND');
      expect(e.statusCode).toBe(404);
    }
  });
});

describe('renderTailoredDocx', () => {
  it('gera DOCX válido com conteúdo canônico e respeita seleção/reorder/truncate', async () => {
    const profile = makeProfile();
    const plan = makePlan(profile);

    const result = await renderTailoredDocx({ plan, profile });

    expect(result.format).toBe('docx');
    expect(result.template).toEqual({ id: 'classic', version: '1.0.0' });
    expect(Buffer.isBuffer(result.buffer)).toBe(true);
    expect(result.buffer.length).toBeGreaterThan(100);
    expect(result.contentHash).toMatch(/^[a-f0-9]{64}$/);

    const extracted = await extractDocxText(result.buffer);
    const text = extracted.text;

    // Conteúdo canônico esperado
    expect(text).toContain('Maria Silva');
    expect(text).toContain('maria.silva@example.com');
    expect(text).toContain('TypeScript');
    expect(text).toContain('Node.js');
    expect(text).toContain('Acme Corp');
    expect(text).toContain('Desenvolvedora Backend');
    expect(text).toContain('Construiu APIs em Node.js com TypeScript.');
    expect(text).toContain('USP');
    expect(text).toContain('AWS Certified Developer');
    expect(text).toContain('Português');
    expect(text).toContain('AutoJob');
    expect(text).toContain('Engenheira de software com foco em backend.');

    // Não inventado / não selecionado
    expect(text).not.toContain('Resumo alternativo que não deve aparecer.');
    expect(text).not.toContain('CURRICULUM INVENTADO');
    expect(text).not.toContain('Empresa Inexistente');

    // Truncate: maxBulletsPerExperience=2, exp-1 tem 4 bullets.
    // Deve manter bullets que mencionam skills requeridas (Node.js/TypeScript) e respeitar limite.
    expect(text).toContain('Construiu APIs em Node.js com TypeScript.');
    // A segunda bullet "Liderou migração de monólito." não menciona skill requerida;
    // "Melhorou observabilidade..." também não; "Escreveu documentação técnica." também não.
    // Com required skills nodejs/typescript, só a primeira menciona; então pega a primeira + próxima na ordem original.
    const bulletCountFromExp1 = [
      'Construiu APIs em Node.js com TypeScript.',
      'Liderou migração de monólito.',
      'Melhorou observabilidade com métricas.',
      'Escreveu documentação técnica.',
    ].filter((b) => text.includes(b)).length;
    expect(bulletCountFromExp1).toBe(2);
    expect(text).toContain('Liderou migração de monólito.');
    expect(text).not.toContain('Melhorou observabilidade com métricas.');
    expect(text).not.toContain('Escreveu documentação técnica.');
  });

  it('é determinístico no conteúdo (contentHash igual para mesma entrada)', async () => {
    const profile = makeProfile();
    const plan = makePlan(profile);

    const a = await renderTailoredDocx({
      plan,
      profile,
      meta: { createdAtIso: '2026-01-01T00:00:00.000Z', creator: 'AutoJob' },
    });
    const b = await renderTailoredDocx({
      plan,
      profile,
      meta: { createdAtIso: '2026-01-01T00:00:00.000Z', creator: 'AutoJob' },
    });

    expect(a.contentHash).toBe(b.contentHash);
    expect(a.template).toEqual(b.template);
    // O buffer DOCX também deve ser estável com metadados fixos (melhor esforço).
    // Não afirmamos byte-a-byte por causa de possíveis timestamps internos do zip/lib,
    // mas o contentHash (contrato de conteúdo) é determinístico.
    const ea = await extractDocxText(a.buffer);
    const eb = await extractDocxText(b.buffer);
    expect(ea.text).toBe(eb.text);
  });

  it('respeita reorder/seleção do plano (não inclui item não selecionado)', async () => {
    const profile = makeProfile();
    // Plano manual: seleciona apenas skill-ts e exp-2, reorder skills invertido etc.
    const plan = {
      schemaVersion: '1.0.0' as const,
      planId: UUID.plan,
      resumeOriginalId: UUID.resume,
      profileId: UUID.profile,
      jobId: UUID.job,
      jobAnalysisId: UUID.analysis,
      template: { id: 'classic', version: '1.0.0' },
      operations: [
        {
          op: 'select' as const,
          itemId: 'contact-1',
          section: ResumeSection.CONTACT,
          reason: { matchedRequirements: [], relevanceScore: 1 },
        },
        {
          op: 'select' as const,
          itemId: 'skill-go',
          section: ResumeSection.SKILLS,
          reason: { matchedRequirements: ['req-go'], relevanceScore: 1 },
        },
        {
          op: 'select' as const,
          itemId: 'skill-ts',
          section: ResumeSection.SKILLS,
          reason: { matchedRequirements: ['req-ts'], relevanceScore: 2 },
        },
        {
          op: 'reorder' as const,
          section: ResumeSection.SKILLS,
          orderedIds: ['skill-go', 'skill-ts'],
        },
        {
          op: 'highlight' as const,
          itemId: 'skill-ts',
          section: ResumeSection.SKILLS,
          mode: 'bold' as const,
        },
        {
          op: 'select' as const,
          itemId: 'exp-2',
          section: ResumeSection.EXPERIENCE,
          reason: { matchedRequirements: [], relevanceScore: 0 },
        },
        { op: 'reorder' as const, section: ResumeSection.EXPERIENCE, orderedIds: ['exp-2'] },
        {
          op: 'select' as const,
          itemId: 'edu-1',
          section: ResumeSection.EDUCATION,
          reason: { matchedRequirements: [], relevanceScore: 1 },
        },
        { op: 'reorder' as const, section: ResumeSection.EDUCATION, orderedIds: ['edu-1'] },
        { op: 'set-summary-variant' as const, summaryVariantId: 'sum-2' },
      ],
      inputsHash: 'x'.repeat(64),
      planHash: 'y'.repeat(64),
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const result = await renderTailoredDocx({ plan, profile });
    const text = (await extractDocxText(result.buffer)).text;

    // Selecionados presentes
    expect(text).toContain('Go');
    expect(text).toContain('TypeScript');
    expect(text).toContain('Beta Ltda');
    expect(text).toContain('Resumo alternativo que não deve aparecer.');
    // Não selecionados ausentes
    expect(text).not.toContain('Node.js'); // skill não selecionada
    expect(text).not.toContain('Acme Corp'); // exp não selecionada
    expect(text).not.toContain('Engenheira de software com foco em backend.'); // summary não escolhida
    // Reorder: Go deve aparecer antes de TypeScript
    expect(text.indexOf('Go')).toBeLessThan(text.indexOf('TypeScript'));
  });

  it('falha quando template não existe', async () => {
    const profile = makeProfile();
    const plan = makePlan(profile);
    await expect(
      renderTailoredDocx({ plan, profile, template: { id: 'missing', version: '1.0.0' } }),
    ).rejects.toMatchObject({ code: 'TEMPLATE_NOT_FOUND' });
  });
});
