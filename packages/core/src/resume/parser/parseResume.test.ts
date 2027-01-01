import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ParsedResumeSchema, ResumeSection } from '@autojob/shared';
import { extractDocxText } from '../extractDocx.js';
import { normalizeExtractedText } from '../normalize.js';
import { PARSER_VERSION, RESUME_SCHEMA_VERSION, parseResume } from './parseResume.js';
import {
  FIXTURE_AMBIGUOUS_DATES,
  FIXTURE_CONTACTS,
  FIXTURE_CROSS_SECTION_DEDUPE,
  FIXTURE_DATE_CONNECTORS,
  FIXTURE_DUPLICATE_SKILLS,
  FIXTURE_ES_SIMPLE,
  FIXTURE_INCOMPLETE_ITEMS,
  FIXTURE_LOCATION_IN_EXPERIENCE,
  FIXTURE_NO_CONTACT,
  FIXTURE_OUT_OF_ORDER,
  FIXTURE_PARTIAL_DATES,
  FIXTURE_PT_SIMPLE,
  FIXTURE_RESPONSIBILITIES_LABEL,
  FIXTURE_SINGLE_WORD_ORGS,
  FIXTURE_UNKNOWN_SECTION,
} from './__fixtures__/resumeTexts.js';
import type { ParsedResume, ParseResumeInput, SkillDictionaryEntry, SourceRef } from './types.js';

const DICTIONARY: SkillDictionaryEntry[] = [
  { canonicalName: 'node.js', synonyms: ['nodejs', 'node'] },
  { canonicalName: 'typescript', synonyms: ['ts'] },
  { canonicalName: 'postgresql', synonyms: ['postgres'] },
  { canonicalName: 'docker' },
  { canonicalName: 'rabbitmq' },
  { canonicalName: 'react' },
  { canonicalName: 'python' },
  { canonicalName: 'java' },
  { canonicalName: 'sql' },
  { canonicalName: 'power bi', synonyms: ['powerbi'] },
];

function makeInput(text: string): ParseResumeInput {
  return {
    text,
    resumeOriginalId: 'resume-original-test-id',
    sourceFile: {
      path: 'storage/resumes/original/test.txt',
      hash: 'sha256-test-hash',
      mimeType: 'text/plain',
      sizeBytes: Buffer.byteLength(text, 'utf8'),
    },
  };
}

function parse(text: string, dictionary: SkillDictionaryEntry[] = DICTIONARY): ParsedResume {
  return parseResume(makeInput(text), {
    skillDictionary: dictionary,
    parsedAt: '2026-12-28T00:00:00.000Z',
  });
}

function collectRefs(parsed: ParsedResume): SourceRef[] {
  const refs: SourceRef[] = [...parsed.contact.refs];
  if (parsed.summary) refs.push(parsed.summary.ref);
  for (const item of [
    ...parsed.skills,
    ...parsed.experiences,
    ...parsed.educations,
    ...parsed.certifications,
    ...parsed.languages,
    ...parsed.projects,
  ]) {
    refs.push(...item.refs);
  }
  return refs;
}

/** SR-1: todo SourceRef tem rawExcerpt literal + offsets coerentes. */
function expectSourceRefsLiteral(parsed: ParsedResume, rawText: string): void {
  const text = normalizeExtractedText(rawText);
  const refs = collectRefs(parsed);
  expect(refs.length).toBeGreaterThan(0);
  for (const ref of refs) {
    expect(ref.rawExcerpt.trim().length, 'rawExcerpt não vazio').toBeGreaterThan(0);
    expect(
      text.includes(ref.rawExcerpt),
      `rawExcerpt literal: ${JSON.stringify(ref.rawExcerpt)}`,
    ).toBe(true);
    if (ref.charStart !== undefined && ref.charEnd !== undefined) {
      expect(text.slice(ref.charStart, ref.charEnd)).toBe(ref.rawExcerpt);
    }
    expect(ref.resumeOriginalId).toBe('resume-original-test-id');
    expect(['high', 'medium', 'low']).toContain(ref.confidence);
  }
}

describe('parseResume — CV PT simples', () => {
  const parsed = parse(FIXTURE_PT_SIMPLE);

  it('metadados e idioma', () => {
    expect(parsed.schemaVersion).toBe(RESUME_SCHEMA_VERSION);
    expect(parsed.parserVersion).toBe(PARSER_VERSION);
    expect(parsed.parsedAt).toBe('2026-12-28T00:00:00.000Z');
    expect(parsed.language).toBe('pt-BR');
    expect(parsed.stats.sectionCount).toBeGreaterThanOrEqual(7);
    expect(parsed.stats.wordCount).toBeGreaterThan(20);
  });

  it('contato extraído (somente o que existe)', () => {
    expect(parsed.contact.fullName).toBe('João da Silva Teste');
    expect(parsed.contact.email).toBe('joao.silva@example.test');
    expect(parsed.contact.phone).toBe('+55 (11) 98765-4321');
    expect(parsed.contact.location).toBe('Campinas - SP');
    expect(parsed.contact.links).toEqual([
      { label: 'LinkedIn', url: 'linkedin.com/in/joaosilvatest' },
    ]);
  });

  it('resumo literal', () => {
    expect(parsed.summary?.text).toContain('Desenvolvedor backend com 5 anos de experiência');
    expect(parsed.summary?.ref.section).toBe(ResumeSection.SUMMARY);
  });

  it('experiências com empresa/cargo/datas/bullets literais', () => {
    expect(parsed.experiences).toHaveLength(2);
    const [recent, older] = parsed.experiences;
    expect(recent?.company).toBe('TechExample Ltda');
    expect(recent?.role).toBe('Desenvolvedor Backend Pleno');
    expect(recent?.startDate).toMatchObject({
      year: 2021,
      month: 1,
      precision: 'month',
      raw: 'jan 2021',
    });
    expect(recent?.endDate).toBeUndefined();
    expect(recent?.isCurrent).toBe(true);
    expect(recent?.bullets).toEqual([
      'Desenvolvimento de APIs REST em Node.js e PostgreSQL',
      'Integração com filas RabbitMQ',
    ]);
    expect(recent?.skillsMentioned.sort()).toEqual(['node.js', 'postgresql', 'rabbitmq']);
    expect(older?.company).toBe('FakeCorp S.A.');
    expect(older?.startDate).toMatchObject({ year: 2018, month: 3 });
    expect(older?.endDate).toMatchObject({ year: 2020, month: 12 });
    expect(older?.isCurrent).toBe(false);
  });

  it('formação com grau e área (split "em"), sem inventar datas', () => {
    expect(parsed.educations).toHaveLength(1);
    const edu = parsed.educations[0];
    expect(edu?.institution).toBe('Universidade Example de Campinas');
    expect(edu?.degree).toBe('Bacharelado');
    expect(edu?.fieldOfStudy).toBe('Ciência da Computação');
    expect(edu?.startDate).toEqual({ year: 2014, precision: 'year', raw: '2014' });
    expect(edu?.endDate).toEqual({ year: 2018, precision: 'year', raw: '2018' });
  });

  it('skills com canonicalName (N-2) e nameNormalized (N-CMP) sem sobrescrever literal', () => {
    const names = parsed.skills.map((s) => s.name);
    expect(names).toEqual(['Node.js', 'TypeScript', 'PostgreSQL', 'Docker', 'RabbitMQ']);
    const node = parsed.skills[0];
    expect(node?.canonicalName).toBe('node.js');
    expect(node?.nameNormalized).toBe('node.js');
    expect(node?.name).toBe('Node.js'); // literal preservado (N-5)
    expect(node?.level).toBeUndefined(); // não afirmado => ausente
  });

  it('idiomas com proficiência explícita', () => {
    expect(parsed.languages.map((l) => [l.language, l.proficiency])).toEqual([
      ['Português', 'native'],
      ['Inglês', 'advanced'],
    ]);
    expect(parsed.languages[0]?.languageNormalized).toBe('portugues');
  });

  it('certificação com emissor via marcador "emitida por"', () => {
    expect(parsed.certifications).toHaveLength(1);
    const cert = parsed.certifications[0];
    expect(cert?.name).toBe('Certificação AWS Developer – Associate');
    expect(cert?.issuer).toBe('Amazon Web Services');
    expect(cert?.issuedAt).toEqual({ year: 2022, precision: 'year', raw: '2022' });
    expect(cert?.credentialId).toBeUndefined();
  });

  it('projeto com nome/datas/descrição literal', () => {
    expect(parsed.projects).toHaveLength(1);
    const project = parsed.projects[0];
    expect(project?.name).toBe('API Example Store');
    expect(project?.startDate).toMatchObject({ year: 2023 });
    expect(project?.description).toContain('E-commerce de exemplo construído com Node.js e React');
    expect(project?.skillsMentioned.sort()).toEqual(['node.js', 'react']);
  });

  it('SR-1: todos os SourceRef são literais no texto', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_PT_SIMPLE);
  });

  it('sem warnings espúrios => needsReview=false', () => {
    expect(parsed.warnings).toEqual([]);
    expect(parsed.needsReview).toBe(false);
  });
});

describe('parseResume — datas parciais', () => {
  const parsed = parse(FIXTURE_PARTIAL_DATES);

  it('"2024.2 – Em andamento" => month precision + isCurrent', () => {
    const datacorp = parsed.experiences.find((e) => e.company === 'DataCorp');
    expect(datacorp?.startDate).toEqual({
      year: 2024,
      month: 2,
      precision: 'month',
      raw: '2024.2',
    });
    expect(datacorp?.isCurrent).toBe(true);
    expect(datacorp?.endDate).toBeUndefined();
  });

  it('"jan 2023 - dez 2024" => range com meses', () => {
    const sample = parsed.experiences.find((e) => e.company === 'Sample Analytics');
    expect(sample?.startDate).toMatchObject({ year: 2023, month: 1, precision: 'month' });
    expect(sample?.endDate).toMatchObject({ year: 2024, month: 12, precision: 'month' });
    expect(sample?.isCurrent).toBe(false);
  });

  it('entrada sem empresa/cargo identificáveis não é emitida (evita item inválido de schema)', () => {
    const consultoria = parsed.experiences.find((e) => e.role === 'Consultoria Independente');
    expect(consultoria).toBeUndefined();
    expect(
      parsed.warnings.some(
        (w) =>
          w.code === 'FIELD_AMBIGUOUS' &&
          w.section === 'experience' &&
          /sem empresa\/cargo identificáveis/i.test(w.message),
      ),
    ).toBe(true);
  });

  it('N-4: ordenação startDate desc (nulls por último)', () => {
    const years = parsed.experiences.map((e) => e.startDate?.year);
    expect(years).toEqual([2024, 2023]);
  });

  it('formação técnica com datas MM/AAAA', () => {
    const edu = parsed.educations[0];
    expect(edu?.institution).toBe('Instituto Federal Example');
    expect(edu?.degree).toBe('Curso Técnico');
    expect(edu?.fieldOfStudy).toBe('Desenvolvimento de Sistemas');
    expect(edu?.startDate).toMatchObject({ year: 2015, month: 3, precision: 'month' });
    expect(edu?.endDate).toMatchObject({ year: 2017, month: 7, precision: 'month' });
  });

  it('ambiguidade => warnings + needsReview', () => {
    expect(parsed.warnings.some((w) => w.code === 'FIELD_AMBIGUOUS')).toBe(true);
    expect(parsed.needsReview).toBe(true);
    expectSourceRefsLiteral(parsed, FIXTURE_PARTIAL_DATES);
  });
});

describe('parseResume — seções fora de ordem', () => {
  const parsed = parse(FIXTURE_OUT_OF_ORDER);

  it('todas as seções são detectadas independentemente da ordem', () => {
    expect(parsed.projects).toHaveLength(1);
    expect(parsed.languages).toHaveLength(2);
    expect(parsed.educations).toHaveLength(1);
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.skills.map((s) => s.name)).toEqual(['Python', 'Java', 'SQL']);
  });

  it('contato no meio do documento é encontrado; fullName do topo', () => {
    expect(parsed.contact.fullName).toBe('Pedro Teste Souza');
    expect(parsed.contact.email).toBe('pedro.souza@example.test');
    expect(parsed.contact.phone).toBe('(21) 91234-5678');
    expect(parsed.contact.location).toBe('Rio de Janeiro/RJ');
    expect(parsed.contact.links).toEqual([{ label: 'GitHub', url: 'github.com/pedrotestexample' }]);
  });

  it('"até o momento" => isCurrent', () => {
    expect(parsed.experiences[0]?.isCurrent).toBe(true);
    expect(parsed.experiences[0]?.startDate).toMatchObject({ year: 2021, month: 2 });
  });

  it('SR-1 literal', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_OUT_OF_ORDER);
  });
});

describe('parseResume — contatos ricos', () => {
  const parsed = parse(FIXTURE_CONTACTS);

  it('labels de links conhecidos; domínio próprio sem label', () => {
    expect(parsed.contact.links).toEqual([
      { label: 'LinkedIn', url: 'https://linkedin.com/in/anaexemplo' },
      { label: 'GitHub', url: 'https://github.com/anaexemplo' },
      { url: 'https://anaexemplo.dev' },
    ]);
    expect(parsed.contact.email).toBe('ana.exemplo@example.test');
    expect(parsed.contact.phone).toBe('+55 31 99876-5432');
    expect(parsed.contact.location).toBe('Belo Horizonte/MG');
  });

  it('"present" => isCurrent', () => {
    expect(parsed.experiences[0]?.isCurrent).toBe(true);
    expect(parsed.experiences[0]?.role).toBe('Desenvolvedora Frontend');
  });
});

describe('parseResume — sem contato', () => {
  const parsed = parse(FIXTURE_NO_CONTACT);

  it('não inventa campos de contato', () => {
    expect(parsed.contact.fullName).toBeUndefined();
    expect(parsed.contact.email).toBeUndefined();
    expect(parsed.contact.phone).toBeUndefined();
    expect(parsed.contact.location).toBeUndefined();
    expect(parsed.contact.links).toEqual([]);
  });

  it('detecta idioma EN e experiência em inglês', () => {
    expect(parsed.language).toBe('en');
    expect(parsed.experiences[0]).toMatchObject({
      company: 'Sample Company Inc',
      role: 'Software Engineer',
      startDate: { year: 2021, precision: 'year', raw: '2021' },
      endDate: { year: 2024, precision: 'year', raw: '2024' },
      isCurrent: false,
    });
    expect(parsed.educations[0]).toMatchObject({
      institution: 'Example University',
      degree: 'Bachelor',
      fieldOfStudy: 'Computer Science',
    });
    expectSourceRefsLiteral(parsed, FIXTURE_NO_CONTACT);
  });
});

describe('parseResume — skills/idiomas duplicados (N-3)', () => {
  const parsed = parse(FIXTURE_DUPLICATE_SKILLS);

  it('mescla duplicadas preservando o primeiro literal e unindo refs', () => {
    const names = parsed.skills.map((s) => s.name);
    expect(names).toContain('Node.js');
    expect(names.filter((n) => n.toLowerCase() === 'typescript')).toEqual(['typescript']);
    expect(names.filter((n) => n.toLowerCase() === 'node.js')).toEqual(['Node.js']);
    const ts = parsed.skills.find((s) => s.nameNormalized === 'typescript');
    expect(ts?.refs.length).toBe(2);
    const node = parsed.skills.find((s) => s.nameNormalized === 'node.js');
    expect(node?.refs.length).toBe(2);
    expect(node?.level).toBe('advanced'); // afirmado na 2ª ocorrência
  });

  it('prefixo de categoria não vira skill', () => {
    expect(parsed.skills.map((s) => s.name)).toEqual([
      'Node.js',
      'typescript',
      'PostgreSQL',
      'Docker',
      'Java',
      'Kotlin',
    ]);
  });

  it('idioma duplicado mesclado com warning', () => {
    expect(parsed.languages).toHaveLength(1);
    expect(parsed.languages[0]?.language).toBe('Inglês');
    expect(parsed.languages[0]?.refs).toHaveLength(2);
    expect(
      parsed.warnings.filter(
        (w) => w.code === 'DUPLICATE_ENTRY_MERGED' && w.section === 'language',
      ),
    ).toHaveLength(1);
    expect(parsed.needsReview).toBe(true);
  });

  it('SR-1 literal', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_DUPLICATE_SKILLS);
  });
});

describe('parseResume — seção não reconhecida', () => {
  const parsed = parse(FIXTURE_UNKNOWN_SECTION);

  it('emite SECTION_UNRECOGNIZED e ignora o conteúdo do bloco', () => {
    const warning = parsed.warnings.find((w) => w.code === 'SECTION_UNRECOGNIZED');
    expect(warning).toBeDefined();
    expect(warning?.message).toContain('Voluntariado');
    expect(parsed.needsReview).toBe(true);
    // Conteúdo do bloco desconhecido não vazou para outras seções.
    expect(JSON.stringify(parsed.experiences)).not.toContain('limpeza de praças');
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.contact.email).toBe('carlos.nunes@example.test');
  });

  it('cabeçalho desconhecido de uma palavra (Title Case) sem ":" também é isolado', () => {
    const parsed = parse(
      [
        'Carlos Exemplo Nunes',
        '',
        'Contato',
        'carlos.nunes@example.test',
        '',
        'Voluntariado',
        'Membro do grupo de exemplo de limpeza de praças',
        '',
        'Experiência',
        'ExampleOrg — Assistente Administrativo',
        '2019 - 2022',
        '- Atendimento ao público',
      ].join('\n'),
    );
    expect(
      parsed.warnings.some(
        (w) => w.code === 'SECTION_UNRECOGNIZED' && w.message.includes('Voluntariado'),
      ),
    ).toBe(true);
    expect(parsed.experiences).toHaveLength(1);
    expect(JSON.stringify(parsed.experiences)).not.toContain('limpeza de praças');
    expect(parsed.contact.email).toBe('carlos.nunes@example.test');
    expect(parsed.needsReview).toBe(true);
  });
});

describe('parseResume — datas ambíguas', () => {
  const parsed = parse(FIXTURE_AMBIGUOUS_DATES);

  it('"03/04" => DATE_AMBIGUOUS + ITEM_WITHOUT_DATES, sem data emitida', () => {
    const sample = parsed.experiences.find((e) => e.company === 'SampleCo');
    expect(sample?.startDate).toBeUndefined();
    expect(sample?.endDate).toBeUndefined();
    expect(
      parsed.warnings.some((w) => w.code === 'DATE_AMBIGUOUS' && w.rawExcerpt === '03/04'),
    ).toBe(true);
    expect(parsed.warnings.some((w) => w.code === 'ITEM_WITHOUT_DATES')).toBe(true);
    const other = parsed.experiences.find((e) => e.company === 'OtherCo');
    expect(other?.startDate).toMatchObject({ year: 2018 });
    expect(other?.isCurrent).toBe(true);
  });

  it('N-4: item sem data vai para o fim', () => {
    expect(parsed.experiences.map((e) => e.company)).toEqual(['OtherCo', 'SampleCo']);
  });
});

describe('parseResume — comportamento geral', () => {
  it('texto vazio => RESUME_EMPTY', () => {
    expect(() => parse('   \n  ')).toThrowError(expect.objectContaining({ code: 'RESUME_EMPTY' }));
  });

  it('sem dicionário => canonicalName/skillsMentioned vazios (nunca adivinha)', () => {
    const parsed = parse(FIXTURE_PT_SIMPLE, []);
    expect(parsed.skills.every((s) => s.canonicalName === undefined)).toBe(true);
    expect(parsed.experiences.every((e) => e.skillsMentioned.length === 0)).toBe(true);
  });

  it('determinístico: mesmas entradas => mesma saída (exceto parsedAt)', () => {
    const a = parse(FIXTURE_PT_SIMPLE);
    const b = parse(FIXTURE_PT_SIMPLE);
    expect(a).toEqual(b);
  });

  it('parserVersion/schemaVersion fixos para reprodutibilidade', () => {
    const parsed = parse(FIXTURE_PT_SIMPLE);
    expect(parsed.parserVersion).toBe('0.1.0');
    expect(parsed.schemaVersion).toBe('1.1.0');
    expect(RESUME_SCHEMA_VERSION).toBe('1.1.0');
    expect(parsed.sourceFile.path).toBe('storage/resumes/original/test.txt');
  });

  it('datas ISO fora de faixa => DATE_AMBIGUOUS sem PartialDate inválido', () => {
    const parsed = parse(
      [
        'Pessoa Teste',
        '',
        'Experiência',
        'Empresa Exemplo — Analista',
        '2024-13-45',
        '- Atividades',
      ].join('\n'),
    );
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.experiences[0]?.startDate).toBeUndefined();
    expect(parsed.experiences[0]?.endDate).toBeUndefined();
    expect(
      parsed.warnings.some((w) => w.code === 'DATE_AMBIGUOUS' && w.rawExcerpt === '2024-13-45'),
    ).toBe(true);
    expect(parsed.needsReview).toBe(true);
  });

  it('email inválido gera INVALID_FIELD_DISCARDED e não é emitido', () => {
    const parsed = parse('Pessoa Teste\nE-mail: pessoa@invalido\n');
    expect(parsed.contact.email).toBeUndefined();
    expect(parsed.warnings.some((w) => w.code === 'INVALID_FIELD_DISCARDED')).toBe(true);
    expect(parsed.needsReview).toBe(true);
  });
});

describe('parseResume — CV em espanhol (B1)', () => {
  const parsed = parse(FIXTURE_ES_SIMPLE);

  it('detecta idioma ES e todas as seções sem vazamento de bloco', () => {
    expect(parsed.language).toBe('es');
    expect(parsed.stats.sectionCount).toBeGreaterThanOrEqual(6);
    expect(parsed.summary?.text).toContain('Desarrolladora backend');
    expect(parsed.summary?.text).not.toContain('ExampleTech');
    expect(parsed.summary?.text).not.toContain('APIs REST con Node.js');
  });

  it('contato ES com localização, telefone e email', () => {
    expect(parsed.contact.fullName).toBe('Lucía Ejemplo García');
    expect(parsed.contact.email).toBe('lucia.ejemplo@example.test');
    expect(parsed.contact.phone).toBe('+34 612 345 678');
    expect(parsed.contact.location).toBe('Madrid, España');
  });

  it('experiências com meses ES e ranges hasta/actualidad', () => {
    expect(parsed.experiences).toHaveLength(2);
    const [recent, older] = parsed.experiences;
    expect(recent).toMatchObject({
      company: 'ExampleTech S.L.',
      role: 'Desarrolladora Backend',
      isCurrent: true,
    });
    expect(recent?.startDate).toMatchObject({ year: 2021, month: 3, precision: 'month' });
    expect(recent?.endDate).toBeUndefined();
    expect(older).toMatchObject({
      company: 'Analytics Ejemplo S.A.',
      role: 'Analista de Datos',
      isCurrent: false,
    });
    expect(older?.startDate).toMatchObject({ year: 2019, month: 1 });
    expect(older?.endDate).toMatchObject({ year: 2020, month: 12 });
  });

  it('formação, skills, certificações e idiomas ES', () => {
    expect(parsed.educations[0]).toMatchObject({
      institution: 'Universidad Ejemplo de Madrid',
      degree: 'Grado',
      fieldOfStudy: 'Ingeniería Informática',
    });
    expect(parsed.skills.map((s) => s.name)).toEqual([
      'Node.js',
      'TypeScript',
      'PostgreSQL',
      'Docker',
    ]);
    expect(parsed.certifications[0]).toMatchObject({
      name: 'Certificación Ejemplo Cloud',
      issuer: 'Example Cloud',
    });
    expect(parsed.certifications[0]?.issuedAt).toMatchObject({ year: 2022 });
    expect(parsed.languages.map((l) => l.language)).toEqual(['Español', 'Inglés']);
    expect(parsed.projects[0]?.name).toBe('API Ejemplo Store');
  });

  it('SR-1 literal no CV ES', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_ES_SIMPLE);
  });
});

describe('parseResume — dedupe cross-section (M5)', () => {
  const parsed = parse(FIXTURE_CROSS_SECTION_DEDUPE);

  it('preserva o primeiro literal de skills com refs em ordem e warning', () => {
    expect(parsed.skills.map((s) => s.name)).toEqual(['Node.js', 'TypeScript']);
    const node = parsed.skills.find((s) => s.name === 'Node.js');
    expect(node?.refs).toHaveLength(2);
    expect(node?.refs[0]?.rawExcerpt).toBe('Node.js');
    expect(node?.refs[1]?.rawExcerpt).toBe('node.js');
    const ts = parsed.skills.find((s) => s.name === 'TypeScript');
    expect(ts?.refs).toHaveLength(2);
    expect(ts?.refs[0]?.rawExcerpt).toBe('TypeScript');
    expect(ts?.refs[1]?.rawExcerpt).toBe('TYPESCRIPT');
    expect(
      parsed.warnings.filter((w) => w.code === 'DUPLICATE_ENTRY_MERGED' && w.section === 'skills'),
    ).toHaveLength(2);
  });

  it('preserva o primeiro literal de idiomas com refs em ordem e warning', () => {
    expect(parsed.languages).toHaveLength(1);
    const english = parsed.languages[0];
    expect(english?.language).toBe('Inglês');
    expect(english?.refs).toHaveLength(2);
    expect(english?.refs[0]?.rawExcerpt).toBe('Inglês');
    expect(english?.refs[1]?.rawExcerpt).toBe('inglês');
    expect(
      parsed.warnings.filter(
        (w) => w.code === 'DUPLICATE_ENTRY_MERGED' && w.section === 'language',
      ),
    ).toHaveLength(1);
  });

  it('SR-1 literal', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_CROSS_SECTION_DEDUPE);
  });
});

describe('parseResume — bloco incompleto (M2)', () => {
  const parsed = parse(FIXTURE_INCOMPLETE_ITEMS);

  it('não emite experiência com empresa/cargo vazios (schema); sinaliza e descarta', () => {
    expect(parsed.experiences).toHaveLength(0);
    expect(
      parsed.warnings.some(
        (w) =>
          w.code === 'FIELD_AMBIGUOUS' &&
          w.section === 'experience' &&
          /descartado|anexado/i.test(w.message),
      ),
    ).toBe(true);
  });

  it('formação sem instituição fica em revisão com ref low', () => {
    expect(parsed.educations).toHaveLength(1);
    const edu = parsed.educations[0];
    expect(edu?.institution).toBe('');
    expect(edu?.needsReview).toBe(true);
    expect(edu?.refs[0]?.confidence).toBe('low');
    expect(
      parsed.warnings.some((w) => w.code === 'FIELD_AMBIGUOUS' && w.section === 'education'),
    ).toBe(true);
  });

  it('ParsedResume.needsReview reflete itens/warnings', () => {
    expect(parsed.needsReview).toBe(true);
  });

  it('SR-1 literal', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_INCOMPLETE_ITEMS);
  });
});

describe('parseResume — localização em experiência (M3/M8)', () => {
  const parsed = parse(FIXTURE_LOCATION_IN_EXPERIENCE);

  it('preserva localização no formato "Cargo — Empresa — Cidade - UF"', () => {
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.experiences[0]).toMatchObject({
      company: 'Empresa Exemplo Ltda',
      role: 'Desenvolvedora Backend',
      location: 'Campinas - SP',
    });
    expect(parsed.experiences[0]?.needsReview).toBeUndefined();
    expect(parsed.experiences[0]?.startDate).toMatchObject({ year: 2021 });
    expect(parsed.experiences[0]?.endDate).toMatchObject({ year: 2023 });
  });

  it('SR-1 literal', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_LOCATION_IN_EXPERIENCE);
  });
});

describe('parseResume — organizações de uma palavra e rótulos (B5)', () => {
  const parsed = parse(FIXTURE_SINGLE_WORD_ORGS);

  it('não descarta experiência/formação/certificação com nome de uma palavra', () => {
    expect(
      parsed.warnings.some(
        (w) => w.code === 'SECTION_UNRECOGNIZED' && /Nubank|Unicamp|Azure/.test(w.rawExcerpt ?? ''),
      ),
    ).toBe(false);
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.experiences[0]).toMatchObject({
      company: 'Nubank',
      role: 'Analista de Dados',
    });
    expect(parsed.educations).toHaveLength(1);
    expect(parsed.educations[0]).toMatchObject({
      institution: 'Unicamp',
      degree: 'Bacharelado',
      fieldOfStudy: 'Ciência da Computação',
    });
    expect(parsed.certifications).toHaveLength(1);
    expect(parsed.certifications[0]).toMatchObject({
      name: 'Azure',
      issuedAt: { year: 2022, precision: 'year', raw: '2022' },
    });
  });

  it('SR-1 literal', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_SINGLE_WORD_ORGS);
  });
});

describe('parseResume — rótulo "Responsabilidades:" dentro de experiência (B5)', () => {
  const parsed = parse(FIXTURE_RESPONSIBILITIES_LABEL);

  it('não dispara SECTION_UNRECOGNIZED nem descarta as linhas seguintes', () => {
    expect(parsed.warnings.some((w) => w.code === 'SECTION_UNRECOGNIZED')).toBe(false);
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.experiences[0]).toMatchObject({
      company: 'Empresa Exemplo',
      role: 'Analista de Dados',
    });
    expect(parsed.experiences[0]?.bullets).toEqual([
      'Primeira atividade',
      'Segunda atividade',
      'Terceira atividade',
    ]);
  });

  it('SR-1 literal', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_RESPONSIBILITIES_LABEL);
  });
});

describe('parseResume — conectores/parênteses no período (M11)', () => {
  const parsed = parse(FIXTURE_DATE_CONNECTORS);

  it('não deixa "de"/"()" vazando em empresa/nome de formação', () => {
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.experiences[0]).toMatchObject({
      company: 'Empresa Exemplo',
      role: 'Analista de Dados',
      startDate: { year: 2020 },
      endDate: { year: 2022 },
    });
    expect(parsed.educations).toHaveLength(1);
    expect(parsed.educations[0]).toMatchObject({
      institution: 'Unicamp',
      degree: 'Bacharelado',
      fieldOfStudy: 'Ciência da Computação',
      startDate: { year: 2015 },
      endDate: { year: 2019 },
    });
  });

  it('SR-1 literal', () => {
    expectSourceRefsLiteral(parsed, FIXTURE_DATE_CONNECTORS);
  });
});

describe('parseResume — regressão DOCX (A2): bullet após linha em branco não gera experiência inválida', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const fixturePath = path.join(here, '..', '__fixtures__', 'sample-resume.docx');

  it('parseia o DOCX de fixture com shape válido e preserva a experiência', async () => {
    const bytes = await readFile(fixturePath);
    const extracted = await extractDocxText(bytes);
    const parsed = parseResume(
      {
        text: extracted.text,
        resumeOriginalId: '11111111-1111-4111-8111-111111111111',
        sourceFile: {
          path: 'storage/resumes/original/sample-resume.docx',
          hash: 'sha256-sample-resume-docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          sizeBytes: bytes.length,
        },
      },
      { parsedAt: '2026-12-28T00:00:00.000Z' },
    );

    // Shape deve ser válido para o contrato compartilhado.
    const validation = ParsedResumeSchema.safeParse(parsed);
    expect(
      validation.success,
      JSON.stringify(validation.success ? [] : validation.error.issues),
    ).toBe(true);

    // Nenhuma experiência com company/role vazios.
    for (const exp of parsed.experiences) {
      expect(exp.company.trim().length).toBeGreaterThan(0);
      expect(exp.role.trim().length).toBeGreaterThan(0);
    }

    // Experiência real preservada.
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.experiences[0]).toMatchObject({
      company: 'Acme Corp',
      role: 'Developer',
      isCurrent: false,
      startDate: { year: 2020, precision: 'year', raw: '2020' },
      endDate: { year: 2023, precision: 'year', raw: '2023' },
      bullets: ['Built APIs and services.'],
    });
  });
});
