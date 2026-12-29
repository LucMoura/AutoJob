/**
 * Detecção de seções por cabeçalhos PT/EN/ES (com sinônimos) — SPEC-core-resume.
 *
 * Conservador: só reconhece cabeçalhos que casam com o dicionário de sinônimos
 * (via N-CMP), com tolerância mínima para truncamento de fim de palavra comum em
 * extrações de PDF. Blocos com cabeçalho não reconhecido são ignorados com
 * warning SECTION_UNRECOGNIZED (nunca inventa seção).
 */

import { ResumeSection } from '@autojob/shared';
import { comparisonNormalize } from './comparison.js';
import { findDateRange } from './dates.js';
import type { TextLine } from './textLines.js';
import type { ParseWarning } from './types.js';

/** Sinônimos de cabeçalho (chaves já em forma N-CMP). */
const HEADER_SYNONYMS: ReadonlyMap<string, ResumeSection> = new Map(
  (
    [
      [
        'contact',
        [
          'contato',
          'contact',
          'contacts',
          'contatos',
          'contacto',
          'contactos',
          'dados de contato',
          'informacoes de contato',
          'informacoes pessoais',
          'dados pessoais',
          'personal information',
          'informacoes de contacto',
          'datos de contacto',
          'datos personales',
          'informacion de contacto',
          'informacion personal',
        ],
      ],
      [
        'summary',
        [
          'resumo',
          'resumo profissional',
          'resumo de qualificacoes',
          'resumo das qualificacoes',
          'objetivo',
          'objetivos',
          'objetivo profissional',
          'objetivos profissionais',
          'sumario',
          'summary',
          'professional summary',
          'career summary',
          'profile',
          'professional profile',
          'perfil',
          'perfil profissional',
          'sobre mim',
          'about me',
          'about',
          'apresentacao',
          'apresentacao pessoal',
          'qualificacoes',
          'resumen',
          'resumen profesional',
          'resumen de calificaciones',
          'perfil profesional',
          'sobre mi',
          'acerca de mi',
          'quien soy',
          'presentacion',
          'presentacion personal',
        ],
      ],
      [
        'experience',
        [
          'experiencia',
          'experiencias',
          'experiencia profissional',
          'experiencias profissionais',
          'experiencia laboral',
          'experiencias laborales',
          'experiencias profesionales',
          'historico profissional',
          'historial profesional',
          'historial laboral',
          'trayectoria profesional',
          'trayectoria laboral',
          'antecedentes laborales',
          'atuacao profissional',
          'vivencia profissional',
          'experiencia de trabalho',
          'experience',
          'work experience',
          'professional experience',
          'professional background',
          'employment',
          'employment history',
          'work history',
          'career history',
        ],
      ],
      [
        'education',
        [
          'formacao',
          'formacoes',
          'formacao academica',
          'formacao educacional',
          'formacao profissional',
          'formacao superior',
          'formacion',
          'formacion academica',
          'formacion profesional',
          'formacion superior',
          'educacao',
          'educacion',
          'educacion superior',
          'nivel academico',
          'escolaridade',
          'instrucao',
          'estudios',
          'estudios realizados',
          'education',
          'academic background',
          'educational background',
          'academic training',
          'academics',
          'studies',
        ],
      ],
      [
        'skills',
        [
          'habilidades',
          'habilidade',
          'competencia',
          'competencias',
          'habilidades tecnicas',
          'competencias tecnicas',
          'competencias profesionales',
          'competencias laborales',
          'competencias comportamentais',
          'competencias comportamentales',
          'competencias socioemocionais',
          'habilidades comportamentais',
          'habilidades socioemocionais',
          'habilidades blandas',
          'tecnologias',
          'conhecimentos',
          'conhecimentos tecnicos',
          'conocimientos',
          'conocimientos tecnicos',
          'herramientas',
          'skills',
          'technical skills',
          'core skills',
          'hard skills',
          'soft skills',
          'ferramentas',
          'tools',
          'stack',
        ],
      ],
      [
        'certification',
        [
          'certificacao',
          'certificacoes',
          'certificado',
          'certificados',
          'cursos e certificacoes',
          'certificacoes e cursos',
          'cursos complementares',
          'cursos',
          'certification',
          'certifications',
          'certificate',
          'certificates',
          'courses and certifications',
          'courses',
          'certificacion',
          'certificaciones',
          'certificaciones y cursos',
          'cursos y certificaciones',
          'formacion complementaria',
          'formacion continua',
          'licencias y certificaciones',
        ],
      ],
      ['language', ['idiomas', 'idioma', 'lenguas', 'lengua', 'languages', 'language']],
      [
        'project',
        [
          'projetos',
          'projeto',
          'projetos pessoais',
          'projects',
          'project',
          'personal projects',
          'portfolio',
          'portifolio',
          'proyectos',
          'proyecto',
          'proyectos personales',
          'portafolio',
        ],
      ],
    ] as [string, string[]][]
  ).flatMap(([section, words]) => words.map((word) => [word, section as ResumeSection] as const)),
);

const MAX_HEADER_LENGTH = 60;

const HEADER_KEYS_BY_LENGTH = [...HEADER_SYNONYMS.entries()].sort(
  (a, b) => b[0].length - a[0].length,
);

/** Limpa uma linha candidata a cabeçalho (bullets, numeração, pontuação final). */
function cleanHeaderCandidate(line: string): string {
  return line
    .replace(/^\s*(?:[-•·*◦▪●○]|\d+[.)])\s+/, '')
    .replace(/\s*[:：]\s*$/, '')
    .trim();
}

/** Normaliza candidato a cabeçalho: N-CMP + "&" como "e" + espaços simples. */
function headerKey(cleaned: string): string {
  return comparisonNormalize(cleaned)
    .replace(/\s*&\s*/g, ' e ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tolerância conservadora para cabeçalhos truncados no fim (comum em PDF):
 * só aceita se o candidato for prefixo de UM único sinônimo faltando até 2 chars.
 */
function matchTruncatedHeader(key: string): ResumeSection | null {
  if (key.length < 12) return null;
  const matches = new Set<ResumeSection>();
  for (const [synonym, section] of HEADER_KEYS_BY_LENGTH) {
    if (
      synonym.length > key.length &&
      synonym.length - key.length <= 2 &&
      synonym.startsWith(key)
    ) {
      matches.add(section);
    }
  }
  if (matches.size !== 1) return null;
  return [...matches][0] ?? null;
}

/**
 * Retorna a seção se a linha é um cabeçalho reconhecido; null caso contrário.
 * Linhas com email/URL/data nunca são cabeçalho (evita falsos positivos).
 */
export function matchSectionHeader(lineText: string): ResumeSection | null {
  const cleaned = cleanHeaderCandidate(lineText);
  if (!cleaned || cleaned.length > MAX_HEADER_LENGTH) return null;
  if (/@|https?:\/\/|www\./i.test(cleaned)) return null;
  if (findDateRange(cleaned)) return null;
  const key = headerKey(cleaned);
  return HEADER_SYNONYMS.get(key) ?? matchTruncatedHeader(key);
}

export interface UnknownHeaderContext {
  /** Linha anterior é em branco (false no início do texto). */
  prevBlank?: boolean;
  /** Linha seguinte é em branco (ou fim do texto). */
  nextBlank?: boolean;
  /** Seção corrente no momento da avaliação (ajuda a evitar conteúdo em listas). */
  currentSection?: ResumeSection | null;
}

const TITLE_WORD = String.raw`\p{Lu}[\p{Ll}'’]+`;
const SINGLE_TITLE_WORD_RE = new RegExp(`^${TITLE_WORD}$`, 'u');

const HAS_HEADER_PUNCTUATION_RE = /[.!?,;:|·•/]/;

function looksLikeUppercaseHeader(line: string): boolean {
  const letters = line.replace(/[^\p{L}]/gu, '');
  if (letters.length < 4) return false;
  if (line !== line.toUpperCase() || letters !== letters.toUpperCase()) return false;
  if (!/[A-ZÀ-Ý]{2,}/.test(line)) return false;
  if (HAS_HEADER_PUNCTUATION_RE.test(line)) return false;
  const words = line.split(/\s+/);
  return words.length >= 2;
}

function looksLikeTitleCaseHeader(line: string): boolean {
  if (!SINGLE_TITLE_WORD_RE.test(line)) return false;
  const letters = line.replace(/[^\p{L}]/gu, '');
  return letters.length >= 4;
}

/**
 * Seções cujo conteúdo são entradas/blocos (empresa, instituição, certificado,
 * projeto). Nomes de uma palavra ("Nubank", "Unicamp", "Azure") e rótulos de
 * conteúdo ("Responsabilidades:") não podem ser tratados como cabeçalho
 * desconhecido aqui.
 */
const ITEM_SECTIONS: ReadonlySet<ResumeSection> = new Set([
  ResumeSection.EXPERIENCE,
  ResumeSection.EDUCATION,
  ResumeSection.CERTIFICATION,
  ResumeSection.PROJECT,
]);

/**
 * Heurística conservadora para "cabeçalho desconhecido":
 * linha curta terminada em ':' OU em MAIÚSCULAS (>= 2 palavras) OU palavra
 * única Title Case (ex.: "Voluntariado"), sem email/URL/data/bullet.
 * Usada para emitir SECTION_UNRECOGNIZED e ignorar o bloco.
 *
 * Em seções de itens a heurística é mais restrita: só cabeçalhos em MAIÚSCULAS
 * (>= 2 palavras) são reconhecidos; empresas/instituições de uma palavra e
 * rótulos como "Responsabilidades:" fazem parte do conteúdo da entrada.
 */
export function isUnknownHeaderCandidate(
  lineText: string,
  context?: UnknownHeaderContext,
): boolean {
  const line = lineText.trim();
  if (!line || line.length > 50) return false;
  if (/@|https?:\/\/|www\./i.test(line)) return false;
  if (/^\s*(?:[-•·*◦▪●○]|\d+[.)])\s+/.test(line)) return false;
  if (findDateRange(line)) return false;
  const withoutColon = line.replace(/\s*:\s*$/, '');
  const inItemSection =
    context?.currentSection !== undefined &&
    context.currentSection !== null &&
    ITEM_SECTIONS.has(context.currentSection);

  if (/\s*:\s*$/.test(line) && withoutColon.length <= 50 && !/\d/.test(withoutColon)) {
    // Em seções de itens, "Responsabilidades:" é rótulo de conteúdo; apenas
    // cabeçalhos em MAIÚSCULAS (ex.: "PRÊMIOS E BOLSAS:") são isolados.
    if (inItemSection) return looksLikeUppercaseHeader(withoutColon);
    return true;
  }

  // Listas de habilidades (ex.: "OWASP · CWE") não são cabeçalhos.
  if (/[·•|]/.test(withoutColon)) return false;

  if (looksLikeUppercaseHeader(withoutColon)) return true;

  if (looksLikeTitleCaseHeader(withoutColon)) {
    if (inItemSection) return false;
    if (!context) return true;
    // Em skills/idiomas, palavras isoladas são itens de lista.
    if (context.currentSection === 'skills' || context.currentSection === 'language') {
      return false;
    }
    // No preamble (antes de qualquer seção), só é cabeçalho se estiver isolado
    // por linha em branco; a primeira linha costuma ser o nome da pessoa.
    if (context.currentSection === null) return context.prevBlank === true;
    return true;
  }

  return false;
}

export interface SectionSlice {
  section: ResumeSection;
  /** Linha de cabeçalho (quando detectada). */
  header?: TextLine;
  /** Linhas do conteúdo (inclui linhas em branco como separadores de item). */
  lines: TextLine[];
}

export interface SectioningResult {
  /** Linhas antes do primeiro cabeçalho (nome/contato no topo do CV). */
  preamble: TextLine[];
  sections: SectionSlice[];
  warnings: ParseWarning[];
}

/** Divide o texto em seções a partir dos cabeçalhos detectados. */
export function splitIntoSections(lines: TextLine[]): SectioningResult {
  const warnings: ParseWarning[] = [];
  const sections: SectionSlice[] = [];
  const preamble: TextLine[] = [];

  let current: SectionSlice | null = null;
  let skippingUnrecognized = false;
  let lastUnknownHeader: TextLine | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    if (line.blank) {
      // O descarte do bloco desconhecido termina na linha em branco: o restante
      // da seção anterior (se houver) é preservado em vez de descartado.
      if (skippingUnrecognized) {
        skippingUnrecognized = false;
        lastUnknownHeader = null;
        continue;
      }
      if (current) current.lines.push(line);
      continue;
    }

    const section = matchSectionHeader(line.text);
    if (section) {
      current = { section, header: line, lines: [] };
      sections.push(current);
      skippingUnrecognized = false;
      lastUnknownHeader = null;
      continue;
    }

    const prevBlank = i > 0 && (lines[i - 1]?.blank ?? true);
    const nextBlank = i === lines.length - 1 || (lines[i + 1]?.blank ?? true);
    if (
      isUnknownHeaderCandidate(line.text, {
        prevBlank,
        nextBlank,
        currentSection: current?.section ?? null,
      })
    ) {
      // Inicia bloco desconhecido: conteúdo do bloco é ignorado + warning.
      // `current` é preservado para que apenas o bloco seja descartado.
      if (lastUnknownHeader !== line) {
        warnings.push({
          code: 'SECTION_UNRECOGNIZED',
          message: `Seção '${line.text.trim().replace(/:\s*$/, '')}' não mapeada; conteúdo ignorado.`,
          rawExcerpt: line.text,
        });
      }
      lastUnknownHeader = line;
      skippingUnrecognized = true;
      continue;
    }

    if (skippingUnrecognized) continue;
    if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }

  // Remove linhas em branco nas bordas de cada seção.
  for (const slice of sections) {
    while (slice.lines.length > 0 && slice.lines[0]?.blank) slice.lines.shift();
    while (slice.lines.length > 0 && slice.lines[slice.lines.length - 1]?.blank) slice.lines.pop();
  }

  return { preamble, sections, warnings };
}
