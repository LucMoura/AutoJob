import { describe, expect, it } from 'vitest';
import { extractRequirements, detectSeniorityLevel } from './extraction.js';
import { getDefaultSkillsTaxonomy } from './taxonomy/skills.js';

const JOB_FIXTURE = {
  id: 'job-123',
  title: 'Desenvolvedor Backend Sênior (Node.js)',
  location: 'São Paulo, SP',
  workMode: 'hybrid',
  descriptionText: `
Sobre a empresa
Somos uma fintech em crescimento.

Requisitos
- 5+ anos de experiência com desenvolvimento backend
- TypeScript e Node.js
- Experiência com PostgreSQL
- Inglês avançado
- Superior completo em Ciência da Computação
- Certificação AWS Solutions Architect

Diferenciais
- Conhecimento em Kubernetes
- Terraform

Responsabilidades
- Desenvolver APIs
`.trim(),
};

describe('extractRequirements', () => {
  it('extrai requisitos determinísticos da fixture (R-SKILL/R-YEARS/R-EDU/R-LANG/R-CERT/R-SEC)', () => {
    const r1 = extractRequirements(JOB_FIXTURE);
    const r2 = extractRequirements(JOB_FIXTURE);

    // Determinismo
    expect(r2).toEqual(r1);
    expect(r1.warnings).toEqual([]);
    expect(r1.seniorityLevel).toBe('senior');

    const reqs = r1.requirements;
    expect(reqs.length).toBeGreaterThan(0);

    // IDs determinísticos (16 chars hex)
    for (const req of reqs) {
      expect(req.id).toMatch(/^[a-f0-9]{16}$/);
    }

    const byCategory = (cat: string) => reqs.filter((r) => r.category === cat);
    const byCanonical = (val: string) => reqs.find((r) => r.canonicalValue === val);

    // R-SKILL (título + seção requisitos)
    const ts = byCanonical('typescript');
    expect(ts).toBeDefined();
    expect(ts?.category).toBe('skill');
    expect(ts?.level).toBe('required');
    expect(ts?.confidence).toBe('high');
    expect(ts?.evidence.rule).toContain('R-SKILL');

    const node = byCanonical('nodejs');
    expect(node).toBeDefined();
    expect(node?.category).toBe('skill');

    const pg = byCanonical('postgresql');
    expect(pg).toBeDefined();
    expect(pg?.level).toBe('required');
    expect(pg?.origin).toBe('requirements_section');

    // Preferenciais (Diferenciais)
    const k8s = byCanonical('kubernetes');
    expect(k8s).toBeDefined();
    expect(k8s?.level).toBe('preferred');

    // terraform não está na taxonomia padrão; kubernetes está.
    const k8sOnly = byCanonical('kubernetes');
    expect(k8sOnly).toBeDefined();

    // R-YEARS
    const years = byCategory('experience_years');
    expect(years.length).toBe(1);
    expect(years[0]?.canonicalValue).toBe('5');
    expect(years[0]?.level).toBe('required');
    expect(years[0]?.confidence).toBe('high');
    expect(years[0]?.isHardGate).toBe(false);
    expect(years[0]?.evidence.rule).toContain('R-YEARS');

    // R-EDU
    const edu = byCategory('education');
    expect(edu.length).toBe(1);
    expect(edu[0]?.canonicalValue).toBe('bachelor');
    expect(edu[0]?.isHardGate).toBe(true);
    expect(edu[0]?.level).toBe('required');

    // R-LANG
    const lang = byCategory('language').find((r) => r.canonicalValue?.startsWith('english'));
    expect(lang).toBeDefined();
    expect(lang?.confidence).toBe('high');
    expect(lang?.isHardGate).toBe(true);
    expect(lang?.evidence.rule).toContain('R-LANG');

    // R-CERT
    const cert = byCategory('certification').find((r) => r.canonicalValue === 'aws');
    expect(cert).toBeDefined();
    expect(cert?.isHardGate).toBe(true);
    expect(cert?.level).toBe('required');
    expect(cert?.evidence.rule).toContain('R-CERT');

    // EX-2: texto literal (não inventado)
    for (const req of reqs) {
      expect(req.text.length).toBeGreaterThan(0);
      expect(req.evidence.excerpt.length).toBeGreaterThan(0);
      expect(req.evidence.rule.length).toBeGreaterThan(0);
    }
  });

  it('detecta work mode / location e autorização (R-WORK_MODE/R-LOC/R-AUTH)', () => {
    const res = extractRequirements({
      id: 'job-2',
      title: 'Analista de Dados',
      descriptionText: `
Requisitos
- Inglês fluente
- Autorização de trabalho no Brasil
- Presencial em São Paulo - SP
- Modelo híbrido
`.trim(),
      location: 'São Paulo - SP',
      workMode: 'hybrid',
    });

    const auth = res.requirements.find((r) => r.category === 'authorization');
    expect(auth).toBeDefined();
    expect(auth?.isHardGate).toBe(true);
    expect(auth?.confidence).toBe('high');
    expect(auth?.canonicalValue).toBe('work_authorization');

    const loc = res.requirements.find((r) => r.category === 'location');
    expect(loc).toBeDefined();
    expect(loc?.evidence.rule).toContain('R-LOC');

    // work_mode pode vir do texto ou campo; não deve duplicar de forma inconsistente
    const workModes = res.requirements.filter(
      (r) => r.category === 'work_mode' || r.category === 'location',
    );
    expect(workModes.length).toBeGreaterThan(0);
  });

  it('aplica R-DEF e EX-1 (fallback required => other, low confidence, sem hardGate)', () => {
    const res = extractRequirements({
      id: 'job-3',
      title: 'Gerente de Projetos',
      descriptionText: `
Requisitos
- Capacidade de liderar rituais com stakeholders internacionais
`.trim(),
    });

    const other = res.requirements.find((r) => r.category === 'other');
    expect(other).toBeDefined();
    expect(other?.level).toBe('required');
    expect(other?.confidence).toBe('low');
    expect(other?.isHardGate).toBe(false); // EX-1
    expect(other?.evidence.rule).toBe('R-DEF:fallback_unclassified_required');
    expect(other?.text).toContain('Capacidade de liderar rituais');
  });

  it('EX-3: sem requisitos => warning MATCHING_NO_REQUIREMENTS e lista vazia', () => {
    const res = extractRequirements({
      id: 'job-4',
      title: '',
      descriptionText: '   \n\n',
    });

    expect(res.requirements).toEqual([]);
    expect(res.warnings).toEqual([
      {
        code: 'MATCHING_NO_REQUIREMENTS',
        message: 'Nenhum requisito foi extraído da vaga; resultado exige revisão humana.',
      },
    ]);
  });

  it('detecta senioridade no título (informativo)', () => {
    expect(detectSeniorityLevel('Engenheiro de Software Júnior')).toBe('junior');
    expect(detectSeniorityLevel('Desenvolvedor Pleno')).toBe('mid');
    expect(detectSeniorityLevel('Backend Senior Engineer')).toBe('senior');
    expect(detectSeniorityLevel('Tech Lead')).toBe('lead');
    expect(detectSeniorityLevel('Estágio em Dados')).toBe('intern');
    expect(detectSeniorityLevel('Software Engineer')).toBeUndefined();
  });

  it('não duplica skill repetida e mantém ids estáveis', () => {
    const res = extractRequirements({
      id: 'job-5',
      title: 'Dev React',
      descriptionText: `
Requisitos
- React
- Experiência com React
`.trim(),
    });

    const reacts = res.requirements.filter((r) => r.canonicalValue === 'react');
    expect(reacts.length).toBe(1);
    expect(reacts[0]?.id).toMatch(/^[a-f0-9]{16}$/);
  });

  it('aceita taxonomia injetada (determinismo isolado)', () => {
    const taxonomy = getDefaultSkillsTaxonomy();
    const res = extractRequirements(
      {
        id: 'job-6',
        title: 'Python Developer',
        descriptionText: 'Requisitos\n- Python\n- Docker',
      },
      { taxonomy },
    );

    expect(res.requirements.some((r) => r.canonicalValue === 'python')).toBe(true);
    expect(res.requirements.some((r) => r.canonicalValue === 'docker')).toBe(true);
  });
});
