/**
 * Heurística conservadora de localização (cidade/UF ou cidade/país) usada no
 * contato e em itens (experiência/projeto). Mantém o literal do texto (N-5) e
 * só reconhece territórios conhecidos (UFs brasileiras ou países comuns).
 */

import { comparisonNormalize } from './comparison.js';

const UF_CODES = [
  'ac',
  'al',
  'ap',
  'am',
  'ba',
  'ce',
  'df',
  'es',
  'go',
  'ma',
  'mt',
  'ms',
  'mg',
  'pa',
  'pb',
  'pr',
  'pe',
  'pi',
  'rj',
  'rn',
  'rs',
  'ro',
  'rr',
  'sc',
  'sp',
  'se',
  'to',
];

/** Países em PT/EN/ES (chaves normalizadas N-CMP). */
const COUNTRY_NAMES = [
  'brasil',
  'brazil',
  'espana',
  'spain',
  'portugal',
  'argentina',
  'mexico',
  'chile',
  'colombia',
  'peru',
  'estados unidos',
  'united states',
  'usa',
  'eua',
  'canada',
  'alemanha',
  'germany',
  'franca',
  'france',
  'italia',
  'italy',
  'reino unido',
  'united kingdom',
  'uk',
  'irlanda',
  'ireland',
  'holanda',
  'paises baixos',
  'netherlands',
  'uruguai',
  'uruguay',
  'paraguai',
  'paraguay',
  'bolivia',
  'venezuela',
  'equador',
  'ecuador',
  'australia',
  'japao',
  'japan',
  'china',
  'india',
  'suica',
  'switzerland',
  'suecia',
  'sweden',
  'noruega',
  'norway',
  'dinamarca',
  'denmark',
  'finlandia',
  'finland',
  'polonia',
  'poland',
  'belgica',
  'belgium',
  'austria',
  'nova zelandia',
  'new zealand',
  'africa do sul',
  'south africa',
  'republica tcheca',
  'czech republic',
  'romenia',
  'romania',
  'grecia',
  'greece',
  'turquia',
  'turkey',
  'israel',
  'emirados arabes unidos',
  'united arab emirates',
];

const UF_SET = new Set(UF_CODES);
const COUNTRY_SET = new Set(COUNTRY_NAMES);

function isKnownCountry(raw: string): boolean {
  return COUNTRY_SET.has(comparisonNormalize(raw));
}

function isKnownTerritory(raw: string): boolean {
  const key = comparisonNormalize(raw);
  return UF_SET.has(key) || COUNTRY_SET.has(key);
}

const LOCATION_CANDIDATE_RE =
  /([\p{Lu}][\p{L}'’.-]*(?:\s+[\p{L}'’.-]+){0,4})\s*[-–—/,]\s*([\p{L}][\p{L}'’.-]*(?:\s+[\p{L}][\p{L}'’.-]*){0,2})/gu;

const TRAILING_COUNTRY_RE = /^,\s*([\p{L}][\p{L}'’.-]*)/u;

export interface LocationMatch {
  /** Trecho literal (trim) encontrado no texto. */
  value: string;
  start: number;
  end: number;
}

/**
 * Encontra a primeira localização plausível (Cidade - UF, Cidade/UF,
 * Cidade, País etc.) em `text`. Retorna null se nada for reconhecido.
 */
export function findLocationInText(text: string): LocationMatch | null {
  LOCATION_CANDIDATE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LOCATION_CANDIDATE_RE.exec(text)) !== null) {
    const territory = match[2] ?? '';
    if (isKnownTerritory(territory)) {
      const start = match.index;
      let end = start + match[0].length;
      const extension = TRAILING_COUNTRY_RE.exec(text.slice(end));
      if (extension?.[1] && isKnownCountry(extension[1])) {
        end += extension[0].length;
      }
      return { value: text.slice(start, end).trim(), start, end };
    }
    // Avança um caractere para permitir matches sobrepostos (ex.: "Cargo — Empresa — Campinas - SP").
    LOCATION_CANDIDATE_RE.lastIndex = match.index + 1;
  }
  return null;
}
