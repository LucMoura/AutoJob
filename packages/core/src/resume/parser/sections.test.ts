import { describe, expect, it } from 'vitest';
import { ResumeSection } from '@autojob/shared';
import { getLines } from './textLines.js';
import { isUnknownHeaderCandidate, matchSectionHeader, splitIntoSections } from './sections.js';
import { detectLanguage } from './detectLanguage.js';

describe('matchSectionHeader (PT/EN + sinônimos)', () => {
  const cases: Array<[string, string]> = [
    ['Contato', ResumeSection.CONTACT],
    ['DADOS DE CONTATO', ResumeSection.CONTACT],
    ['Contact', ResumeSection.CONTACT],
    ['Contacto', ResumeSection.CONTACT],
    ['Objetivo', ResumeSection.SUMMARY],
    ['Resumo Profissional', ResumeSection.SUMMARY],
    ['Summary', ResumeSection.SUMMARY],
    ['Resumen', ResumeSection.SUMMARY],
    ['Resumen Profesional', ResumeSection.SUMMARY],
    ['Experiência', ResumeSection.EXPERIENCE],
    ['EXPERIÊNCIA PROFISSIONAL', ResumeSection.EXPERIENCE],
    ['EXPERIÊNCIAS PROFISSIONAIS', ResumeSection.EXPERIENCE],
    ['Work Experience', ResumeSection.EXPERIENCE],
    ['Histórico Profissional', ResumeSection.EXPERIENCE],
    ['Experiencia Laboral', ResumeSection.EXPERIENCE],
    ['Experiencias Profesionales', ResumeSection.EXPERIENCE],
    ['Formação', ResumeSection.EDUCATION],
    ['Formação Acadêmica:', ResumeSection.EDUCATION],
    ['Education', ResumeSection.EDUCATION],
    ['Formación', ResumeSection.EDUCATION],
    ['Formación Académica', ResumeSection.EDUCATION],
    ['Habilidades', ResumeSection.SKILLS],
    ['Competências', ResumeSection.SKILLS],
    ['Competencias comportamentales', ResumeSection.SKILLS],
    ['Habilidades Técnicas', ResumeSection.SKILLS],
    ['Technical Skills', ResumeSection.SKILLS],
    ['Certificações', ResumeSection.CERTIFICATION],
    ['Certificações & Cursos', ResumeSection.CERTIFICATION],
    ['Certificaciones', ResumeSection.CERTIFICATION],
    ['Certificaciones y cursos', ResumeSection.CERTIFICATION],
    ['Certifications', ResumeSection.CERTIFICATION],
    ['Idiomas', ResumeSection.LANGUAGE],
    ['Lenguas', ResumeSection.LANGUAGE],
    ['Languages', ResumeSection.LANGUAGE],
    ['Projetos', ResumeSection.PROJECT],
    ['Proyectos', ResumeSection.PROJECT],
    ['Projects', ResumeSection.PROJECT],
  ];
  it.each(cases)('reconhece "%s"', (line, expected) => {
    expect(matchSectionHeader(line)).toBe(expected);
  });

  it('não reconhece linhas que não são cabeçalho', () => {
    expect(matchSectionHeader('Desenvolvimento de APIs REST em Node.js')).toBeNull();
    expect(matchSectionHeader('joao@example.test — Contato')).toBeNull();
    expect(
      matchSectionHeader(
        'Experiência com liderança de equipes multidisciplinares longas demais para cabeçalho',
      ),
    ).toBeNull();
    expect(matchSectionHeader('2020 - 2023')).toBeNull();
    expect(matchSectionHeader('Voluntariado')).toBeNull(); // fora do dicionário: nunca inventa
  });

  it('aceita cabeçalho truncado no fim (extração de PDF) apenas com prefixo único', () => {
    expect(matchSectionHeader('OBJETIVO PROFISSIONA')).toBe(ResumeSection.SUMMARY);
    expect(matchSectionHeader('Formação Acadêmic')).toBe(ResumeSection.EDUCATION);
    expect(matchSectionHeader('CERTIFICAÇÕES E CURS')).toBe(ResumeSection.CERTIFICATION);
    expect(matchSectionHeader('EXPERIÊNCIAS PROFISSIONAI')).toBe(ResumeSection.EXPERIENCE);
  });
});

describe('isUnknownHeaderCandidate', () => {
  it('detecta cabeçalhos fora do dicionário (conservador)', () => {
    expect(isUnknownHeaderCandidate('Voluntariado:')).toBe(true);
    expect(isUnknownHeaderCandidate('Voluntariado')).toBe(true);
    expect(isUnknownHeaderCandidate('PRÊMIOS E HONRAS')).toBe(true);
  });
  it('não detecta linhas comuns', () => {
    expect(isUnknownHeaderCandidate('- Desenvolvimento de APIs')).toBe(false);
    expect(isUnknownHeaderCandidate('Node.js, Docker')).toBe(false);
    expect(isUnknownHeaderCandidate('OWASP · CWE')).toBe(false);
    expect(isUnknownHeaderCandidate('jan 2021 - atual')).toBe(false);
    expect(isUnknownHeaderCandidate('joao@example.test')).toBe(false);
    expect(isUnknownHeaderCandidate('Frase normal que termina em dois pontos: ok? não')).toBe(
      false,
    );
  });
  it('não confunde nome no preamble nem item de skills/idiomas com cabeçalho', () => {
    expect(isUnknownHeaderCandidate('Carlos Exemplo', { currentSection: null })).toBe(false);
    expect(isUnknownHeaderCandidate('Node.js', { currentSection: 'skills' })).toBe(false);
    expect(isUnknownHeaderCandidate('Português', { currentSection: 'language' })).toBe(false);
    expect(isUnknownHeaderCandidate('Voluntariado', { currentSection: 'contact' })).toBe(true);
    expect(
      isUnknownHeaderCandidate('Voluntariado', { currentSection: null, prevBlank: true }),
    ).toBe(true);
    expect(
      isUnknownHeaderCandidate('Voluntariado', { currentSection: null, prevBlank: false }),
    ).toBe(false);
  });

  it('B5: não trata empresa/instituição de uma palavra nem rótulo como cabeçalho em seções de itens', () => {
    expect(
      isUnknownHeaderCandidate('Nubank', { currentSection: 'experience', prevBlank: false }),
    ).toBe(false);
    expect(
      isUnknownHeaderCandidate('Unicamp', { currentSection: 'education', prevBlank: true }),
    ).toBe(false);
    expect(
      isUnknownHeaderCandidate('Azure', { currentSection: 'certification', prevBlank: true }),
    ).toBe(false);
    expect(
      isUnknownHeaderCandidate('Responsabilidades:', {
        currentSection: 'experience',
        prevBlank: true,
      }),
    ).toBe(false);
    expect(
      isUnknownHeaderCandidate('PRÊMIOS E BOLSAS:', {
        currentSection: 'experience',
        prevBlank: true,
      }),
    ).toBe(true);
  });
});

describe('splitIntoSections', () => {
  it('separa preamble, seções reconhecidas e emite SECTION_UNRECOGNIZED', () => {
    const text = [
      'Nome Exemplo Teste',
      '',
      'Contato',
      'nome@example.test',
      '',
      'Voluntariado:',
      'Trabalho voluntário em grupo de exemplo',
      '',
      'Experiência',
      'Empresa X — Dev',
      '2020 - 2023',
    ].join('\n');
    const result = splitIntoSections(getLines(text));
    expect(result.preamble.map((l) => l.text)).toEqual(['Nome Exemplo Teste']);
    expect(result.sections.map((s) => s.section)).toEqual([
      ResumeSection.CONTACT,
      ResumeSection.EXPERIENCE,
    ]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.code).toBe('SECTION_UNRECOGNIZED');
    expect(result.warnings[0]?.message).toContain('Voluntariado');
    const experience = result.sections[1];
    expect(experience?.lines.map((l) => l.text)).toEqual(['Empresa X — Dev', '2020 - 2023']);
  });

  it('aceita seções fora de ordem sem reordenar conteúdo', () => {
    const text = ['Projetos', 'P1', '2022', '', 'Idiomas', 'Inglês'].join('\n');
    const result = splitIntoSections(getLines(text));
    expect(result.sections.map((s) => s.section)).toEqual([
      ResumeSection.PROJECT,
      ResumeSection.LANGUAGE,
    ]);
  });

  it('cabeçalho desconhecido de uma palavra (Title Case) isolado como bloco', () => {
    const text = [
      'Carlos Exemplo',
      '',
      'Contato',
      'carlos@example.test',
      '',
      'Voluntariado',
      'Membro do grupo de limpeza de praças',
      '',
      'Experiência',
      'Empresa X — Assistente',
      '2019 - 2022',
    ].join('\n');
    const result = splitIntoSections(getLines(text));
    expect(result.sections.map((s) => s.section)).toEqual([
      ResumeSection.CONTACT,
      ResumeSection.EXPERIENCE,
    ]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({ code: 'SECTION_UNRECOGNIZED' });
    expect(result.warnings[0]?.message).toContain('Voluntariado');
    expect(JSON.stringify(result.sections)).not.toContain('limpeza de praças');
  });

  it('bloco ES é isolado na própria seção (sem vazamento para a anterior)', () => {
    const text = [
      'Lucía Ejemplo',
      '',
      'Resumen',
      'Perfil profesional de ejemplo en desarrollo de software.',
      '',
      'Experiencia Laboral',
      'Empresa Ejemplo — Desarrolladora',
      'marzo 2021 - actualidad',
      '- Desarrollo de APIs',
      '',
      'Formación',
      'Universidad Ejemplo',
      'Grado en Informática',
      '2015 - 2019',
    ].join('\n');
    const result = splitIntoSections(getLines(text));
    expect(result.sections.map((s) => s.section)).toEqual([
      ResumeSection.SUMMARY,
      ResumeSection.EXPERIENCE,
      ResumeSection.EDUCATION,
    ]);
    const summary = result.sections[0];
    expect(summary?.lines.map((l) => l.text)).toEqual([
      'Perfil profesional de ejemplo en desarrollo de software.',
    ]);
    const experience = result.sections[1];
    expect(experience?.lines.map((l) => l.text)).toEqual([
      'Empresa Ejemplo — Desarrolladora',
      'marzo 2021 - actualidad',
      '- Desarrollo de APIs',
    ]);
  });

  it('linha de idioma de uma palavra não é tratada como cabeçalho desconhecido', () => {
    const text = ['Idiomas', 'Português', 'Inglês'].join('\n');
    const result = splitIntoSections(getLines(text));
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0]?.section).toBe(ResumeSection.LANGUAGE);
    expect(result.sections[0]?.lines.map((l) => l.text)).toEqual(['Português', 'Inglês']);
    expect(result.warnings).toEqual([]);
  });

  it('B5: descarta apenas o bloco desconhecido, preservando o restante da seção', () => {
    const text = [
      'Pessoa Exemplo',
      '',
      'Experiência',
      'Empresa A — Analista',
      '2020 - 2022',
      '',
      'PRÊMIOS E BOLSAS',
      'Prêmio exemplo',
      '',
      'Empresa B — Assistente',
      '2021 - 2023',
    ].join('\n');
    const result = splitIntoSections(getLines(text));
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.code).toBe('SECTION_UNRECOGNIZED');
    const exp = result.sections.find((s) => s.section === ResumeSection.EXPERIENCE);
    const texts = exp?.lines.map((l) => l.text) ?? [];
    expect(texts).toContain('Empresa A — Analista');
    expect(texts).toContain('Empresa B — Assistente');
    expect(texts).not.toContain('Prêmio exemplo');
  });
});

describe('detectLanguage (stopwords, determinístico)', () => {
  it('detecta pt-BR', () => {
    expect(
      detectLanguage(
        'Experiência profissional com desenvolvimento de sistemas em equipe, para projetos de tecnologia da empresa.',
      ),
    ).toBe('pt-BR');
  });
  it('detecta en', () => {
    expect(
      detectLanguage(
        'Work experience with the team, developed systems for the company and projects from university.',
      ),
    ).toBe('en');
  });
  it('detecta es', () => {
    expect(
      detectLanguage(
        'Desarrolladora backend con experiencia en APIs y proyectos para la empresa con idiomas y certificaciones.',
      ),
    ).toBe('es');
  });
  it('texto vazio/sem pistas => unknown', () => {
    expect(detectLanguage('')).toBe('unknown');
    expect(detectLanguage('zzz qxx kkk')).toBe('unknown');
  });
});
