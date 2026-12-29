/**
 * Parsing determinístico de datas/períodos (N-1 — SPEC-core-resume §2.1).
 *
 * Formatos suportados:
 * - "2024"                       => precision 'year'
 * - "03/2024", "03-2024"         => precision 'month' (MM/AAAA)
 * - "2024.2", "2024/02"          => precision 'month' (AAAA.MM)
 * - "mar/2024", "março 2024", "janeiro de 2024", "Mar 2024" (PT/EN/ES)
 * - "15/03/2024"                 => precision 'day' (DD/MM/AAAA; MM/DD se mês>12)
 * - "2024-03", "2024-03-15"      => ISO
 * Ranges: "jan 2023 - dez 2024", "2024.2 – Em andamento", "2020 to 2023", "mar/2021 a atual".
 *
 * Regras anti-invenção:
 * - Nunca assume dia=01 ou mês ausente; `precision` reflete apenas o que o texto afirma.
 * - Token numérico sem ano (ex.: "03/04") => ambíguo (DATE_AMBIGUOUS), não emitido.
 * - "atual"/"em andamento"/"present" => isCurrent=true (sem endDate).
 */

import { comparisonNormalize } from './comparison.js';
import type { PartialDate } from './types.js';

/** Meses PT/EN/ES (chave N-CMP => número do mês). */
const MONTH_ENTRIES: ReadonlyArray<readonly [string, number]> = [
  // PT
  ['jan', 1],
  ['janeiro', 1],
  ['fev', 2],
  ['fevereiro', 2],
  ['mar', 3],
  ['marco', 3],
  ['abr', 4],
  ['abril', 4],
  ['mai', 5],
  ['maio', 5],
  ['jun', 6],
  ['junho', 6],
  ['jul', 7],
  ['julho', 7],
  ['ago', 8],
  ['agosto', 8],
  ['set', 9],
  ['setembro', 9],
  ['out', 10],
  ['outubro', 10],
  ['nov', 11],
  ['novembro', 11],
  ['dez', 12],
  ['dezembro', 12],
  // EN
  ['january', 1],
  ['feb', 2],
  ['february', 2],
  ['march', 3],
  ['apr', 4],
  ['april', 4],
  ['may', 5],
  ['june', 6],
  ['july', 7],
  ['aug', 8],
  ['august', 8],
  ['sep', 9],
  ['sept', 9],
  ['september', 9],
  ['oct', 10],
  ['october', 10],
  ['november', 11],
  ['dec', 12],
  ['december', 12],
  // ES
  ['ene', 1],
  ['enero', 1],
  ['febrero', 2],
  ['marzo', 3],
  ['abril', 4],
  ['mayo', 5],
  ['junio', 6],
  ['julio', 7],
  ['agosto', 8],
  ['setiembre', 9],
  ['septiembre', 9],
  ['octubre', 10],
  ['noviembre', 11],
  ['dic', 12],
  ['diciembre', 12],
];
const MONTHS: ReadonlyMap<string, number> = new Map(MONTH_ENTRIES);

const MIN_YEAR = 1900;
const MAX_YEAR = new Date().getFullYear() + 1;

export interface SingleDateParse {
  date?: PartialDate;
  /** true se parece uma data, mas não pôde ser resolvida sem ambiguidade. */
  ambiguous?: boolean;
}

function validYear(year: number): boolean {
  return Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function isValidMonth(month: number): boolean {
  return Number.isInteger(month) && month >= 1 && month <= 12;
}

function isValidDay(year: number, month: number | undefined, day: number): boolean {
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  if (month === undefined) return true;
  const max = month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month - 1] ?? 31);
  return day <= max;
}

function makeDate(
  year: number,
  month: number | undefined,
  day: number | undefined,
  raw: string,
): PartialDate | undefined {
  if (!validYear(year)) return undefined;
  if (month !== undefined && !isValidMonth(month)) return undefined;
  if (day !== undefined && !isValidDay(year, month, day)) return undefined;
  if (month !== undefined && day !== undefined) {
    return { year, month, day, precision: 'day', raw };
  }
  if (month !== undefined) {
    return { year, month, precision: 'month', raw };
  }
  return { year, precision: 'year', raw };
}

/** Interpreta um token de data isolado (sem range). */
export function parseSingleDate(rawToken: string): SingleDateParse {
  const token = rawToken.trim().replace(/[.,;]$/, '');
  if (!token) return {};
  const key = comparisonNormalize(token);

  // AAAA-MM-DD (ISO completo)
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(key);
  if (m) {
    const date = makeDate(Number(m[1]), Number(m[2]), Number(m[3]), token);
    return date ? { date } : { ambiguous: true };
  }

  // AAAA-MM / AAAA.MM / AAAA/MM (ano.semestre|mes)
  m = /^(\d{4})[/.-](\d{1,2})$/.exec(key);
  if (m) {
    const second = Number(m[2]);
    if (second >= 1 && second <= 12) {
      const date = makeDate(Number(m[1]), second, undefined, token);
      return date ? { date } : { ambiguous: true };
    }
    return { ambiguous: true };
  }

  // DD/MM/AAAA ou MM/DD/AAAA (só distinguível se um componente > 12)
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(key);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let day = a;
    let month = b;
    if (a > 12 && b <= 12) {
      day = a;
      month = b;
    } else if (b > 12 && a <= 12) {
      day = b;
      month = a;
    } else if (a > 12 && b > 12) {
      return { ambiguous: true };
    }
    // ambos <= 12: assume DD/MM (convenção PT-BR, determinística)
    if (month < 1 || month > 12 || day < 1 || day > 31) return { ambiguous: true };
    const date = makeDate(Number(m[3]), month, day, token);
    return date ? { date } : { ambiguous: true };
  }

  // MM/AAAA
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(key);
  if (m) {
    const month = Number(m[1]);
    if (month >= 1 && month <= 12) {
      const date = makeDate(Number(m[2]), month, undefined, token);
      return date ? { date } : { ambiguous: true };
    }
    return { ambiguous: true };
  }

  // DD/MM ou MM/DD sem ano => ambíguo (ex.: "03/04")
  m = /^\d{1,2}[/.-]\d{1,2}$/.exec(key);
  if (m) return { ambiguous: true };

  // mes AAAA / mes/AAAA / mes de AAAA / mes, AAAA / mes. AAAA
  m = /^([a-zà-ÿ]{3,10})\.?\s*(?:de\s+|del\s+|,)?\s*[/.-]?\s*(\d{4})$/.exec(key);
  if (m) {
    const month = MONTHS.get(m[1] ?? '');
    if (month !== undefined) {
      const date = makeDate(Number(m[2]), month, undefined, token);
      return date ? { date } : { ambiguous: true };
    }
    return {}; // palavra desconhecida antes do ano: não é data (ex.: "Projeto de 2023")
  }

  // AAAA isolado
  m = /^\d{4}$/.exec(key);
  if (m) {
    const date = makeDate(Number(m[0]), undefined, undefined, token);
    return date ? { date } : {};
  }

  return {};
}

/**
 * Formas "mes (de) AAAA" — a palavra só é aceita se estiver no dicionário de
 * meses (evita consumir "Developer - 2020" como data).
 */
const MONTH_WORD_RE = /\b([a-zà-ÿ]{3,10})\.?(?:\s*(?:de|del)\s+|\s*,?\s*[/.-]\s*|\s+)(\d{4})\b/gi;

/** Formas numéricas (mais longas primeiro). Aceita DD-MM-AAAA também. */
const NUMERIC_DATE_RE =
  /\b\d{4}-\d{1,2}(?:-\d{1,2})?\b|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b|\b\d{1,2}[/.-]\d{4}\b|\b\d{4}[/.]\d{1,2}\b|\b(?:19|20)\d{2}\b/g;

/** Token ambíguo sem ano (ex.: "03/04"). */
const AMBIGUOUS_NO_YEAR_RE = /(?<![\d/.-])\d{1,2}[/.]\d{1,2}(?![\d/.-])/g;

/**
 * Palavras de "período atual" (match por palavra/frase).
 * Usa fronteiras Unicode (não `\b`, que é ASCII e quebra em palavras acentuadas).
 */
const CURRENT_TOKEN_RE =
  /(?<![\p{L}\p{N}])(?:atual(?:idade|mente)?|(?:em|en)\s+(?:andamento|curso|andamiento|marcha)|presente?|hoje|corrente|at[eé]\s+(?:o\s+)?(?:momento|hoje|a\s+data)|present|current|now|today|ongoing|at\s+the\s+moment|actual(?:idad|mente)?|hasta\s+(?:la\s+(?:fecha|actualidad)|el\s+momento|hoy)|a\s+la\s+(?:fecha|actualidad))(?=$|[^\p{L}\p{N}])/iu;

export interface DateRangeMatch {
  startDate?: PartialDate;
  endDate?: PartialDate;
  isCurrent: boolean;
  /** Trecho literal coberto pelo range (dates + palavra "atual"). */
  raw?: string;
  /** Offsets do trecho `raw` dentro da linha analisada. */
  rawStart?: number;
  rawEnd?: number;
  /** Tokens que pareciam data mas eram ambíguos (=> DATE_AMBIGUOUS). */
  ambiguousTokens: string[];
}

/**
 * Separador entre duas datas/palavra "atual". Casado contra o trecho inteiro
 * entre tokens, então não precisa de `\b` (que quebraria "até" acentuado).
 */
const RANGE_JOIN_RE =
  /^\s*(?:[-–—~]|(?:a|até|ate|to|through|until|till|hasta)(?:\s+(?:o|a|el))?)\s*$/iu;

interface CandidateToken {
  raw: string;
  start: number;
  end: number;
  parsed: SingleDateParse;
}

/**
 * Coleta tokens de data na linha (determinístico, em ordem de aparição):
 * 1) formas "mes (de) AAAA" validadas contra o dicionário de meses;
 * 2) formas numéricas que não sobreponham as anteriores.
 */
function collectDateTokens(line: string): CandidateToken[] {
  const tokens: CandidateToken[] = [];
  const taken: Array<[number, number]> = [];
  const overlaps = (start: number, end: number): boolean =>
    taken.some(([ts, te]) => start < te && end > ts);

  MONTH_WORD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MONTH_WORD_RE.exec(line)) !== null) {
    const wordKey = comparisonNormalize(match[1] ?? '');
    if (!MONTHS.has(wordKey)) continue;
    const start = match.index;
    const end = start + match[0].length;
    if (overlaps(start, end)) continue;
    taken.push([start, end]);
    tokens.push({ raw: match[0], start, end, parsed: parseSingleDate(match[0]) });
  }

  NUMERIC_DATE_RE.lastIndex = 0;
  while ((match = NUMERIC_DATE_RE.exec(line)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (overlaps(start, end)) continue;
    taken.push([start, end]);
    tokens.push({ raw: match[0], start, end, parsed: parseSingleDate(match[0]) });
  }

  return tokens.sort((a, b) => a.start - b.start);
}

/**
 * Localiza o primeiro período/data em `line`.
 * Determinístico: tokens na ordem do texto; separadores "a/até/-/to" entre datas.
 */
export function findDateRange(line: string): DateRangeMatch | null {
  const tokens = collectDateTokens(line).filter(
    (token) => token.parsed.date !== undefined || token.parsed.ambiguous === true,
  );

  const ambiguousTokens: string[] = [];

  if (tokens.length === 0) {
    AMBIGUOUS_NO_YEAR_RE.lastIndex = 0;
    const amb = AMBIGUOUS_NO_YEAR_RE.exec(line);
    if (amb) {
      return {
        isCurrent: false,
        ambiguousTokens: [amb[0]],
        raw: amb[0],
        rawStart: amb.index,
        rawEnd: amb.index + amb[0].length,
      };
    }
    return null;
  }

  for (const token of tokens) {
    if (token.parsed.ambiguous && !token.parsed.date) ambiguousTokens.push(token.raw);
  }

  const resolved = tokens.filter((t) => t.parsed.date !== undefined);
  if (resolved.length === 0) {
    return { isCurrent: false, ambiguousTokens };
  }

  const first = resolved[0];
  if (!first) return null;

  let result: DateRangeMatch;

  if (resolved.length >= 2) {
    const second = resolved[1];
    if (!second) return null;
    const between = line.slice(first.end, second.start);
    // Só é range se o que está entre os tokens é um separador plausível.
    if (
      between.length <= 20 &&
      (RANGE_JOIN_RE.test(between) || /^\s*[-–—~,]\s*$/.test(between) || between.trim() === '')
    ) {
      result = {
        startDate: first.parsed.date,
        endDate: second.parsed.date,
        isCurrent: false,
        ambiguousTokens,
      };
      result.raw = line.slice(first.start, second.end);
      result.rawStart = first.start;
      result.rawEnd = second.end;
    } else {
      result = singleTokenResult(first, line, ambiguousTokens);
    }
  } else {
    result = singleTokenResult(first, line, ambiguousTokens);
  }

  return result;
}

function singleTokenResult(
  token: CandidateToken,
  line: string,
  ambiguousTokens: string[],
): DateRangeMatch {
  const tail = line.slice(token.end);
  const head = line.slice(0, token.start);
  const currentAfter = CURRENT_TOKEN_RE.exec(tail);
  const betweenAfter = currentAfter ? tail.slice(0, currentAfter.index) : '';
  const joinedByRange =
    currentAfter !== null &&
    currentAfter.index <= 25 &&
    (betweenAfter.trim() === '' || RANGE_JOIN_RE.test(betweenAfter));
  const currentBefore = CURRENT_TOKEN_RE.exec(head);
  const joinedBefore =
    currentBefore !== null &&
    RANGE_JOIN_RE.test(head.slice(currentBefore.index + currentBefore[0].length));

  if (joinedByRange && currentAfter) {
    return {
      startDate: token.parsed.date,
      isCurrent: true,
      raw: line.slice(token.start, token.end + currentAfter.index + currentAfter[0].length),
      rawStart: token.start,
      rawEnd: token.end + currentAfter.index + currentAfter[0].length,
      ambiguousTokens,
    };
  }

  if (joinedBefore && currentBefore) {
    return {
      endDate: token.parsed.date,
      isCurrent: false,
      raw: line.slice(currentBefore.index, token.end),
      rawStart: currentBefore.index,
      rawEnd: token.end,
      ambiguousTokens,
    };
  }

  // Data isolada: emitida como startDate (o texto afirma UMA data; nada mais é inferido).
  return {
    startDate: token.parsed.date,
    isCurrent: false,
    raw: token.raw,
    rawStart: token.start,
    rawEnd: token.end,
    ambiguousTokens,
  };
}

const EDGE_JOIN = '(?:[-–—~]|(?:a|até|ate|to|through|until|till|hasta|de|desde|from))';

const EMPTY_RANGE_PARENS_RE =
  /\(\s*(?:(?:de|desde|from|del|do|da|em|en|in)\s*)?\)|\[\s*(?:(?:de|desde|from|del|do|da|em|en|in)\s*)?\]/gi;

/**
 * Remove o trecho de datas de uma linha (usado para isolar cabeçalho de item),
 * preservando o restante literal. Consome conectores iniciais/finais
 * (de/desde/from/até/...) e parênteses/colchetes que envolviam apenas o período.
 */
export function stripDateRange(line: string, range: DateRangeMatch | null): string {
  if (!range || range.rawStart === undefined || range.rawEnd === undefined) return line.trim();
  let left = line.slice(0, range.rawStart);
  let right = line.slice(range.rawEnd);

  // Parênteses/colchetes imediatamente ao redor do trecho de datas.
  if (/\(\s*$/.test(left) && /^\s*\)/.test(right)) {
    left = left.replace(/\(\s*$/, '');
    right = right.replace(/^\s*\)/, '');
  } else if (/\[\s*$/.test(left) && /^\s*\]/.test(right)) {
    left = left.replace(/\[\s*$/, '');
    right = right.replace(/^\s*\]/, '');
  }

  let result = `${left}${right}`;
  // Ex.: "Cargo (de 2020 até 2022)" => após remover o range sobra "(de )".
  result = result.replace(EMPTY_RANGE_PARENS_RE, ' ');
  for (let i = 0; i < 3; i += 1) {
    const next = stripLeadingJoin(stripTrailingJoin(result));
    if (next === result) break;
    result = next;
  }
  return result.replace(/\s{2,}/g, ' ').trim();
}

function stripTrailingJoin(text: string): string {
  const match = new RegExp(`(?:^|\\s)${EDGE_JOIN}\\s*$`, 'iu').exec(text);
  if (!match) return text;
  return text.slice(0, match.index).trimEnd();
}

function stripLeadingJoin(text: string): string {
  const match = new RegExp(`^\\s*${EDGE_JOIN}(?=\\s|$)`, 'iu').exec(text);
  if (!match) return text;
  return text.slice(match[0].length).trimStart();
}

/** Ordenação N-4: por startDate desc (nulls por último), estável. */
export function compareByStartDateDesc(
  a: { startDate?: PartialDate },
  b: { startDate?: PartialDate },
): number {
  const av = dateSortValue(a.startDate);
  const bv = dateSortValue(b.startDate);
  if (av === null && bv === null) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  return bv - av;
}

function dateSortValue(date?: PartialDate): number | null {
  if (!date) return null;
  return date.year * 10000 + (date.month ?? 0) * 100 + (date.day ?? 0);
}
