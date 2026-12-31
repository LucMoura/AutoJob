/**
 * Taxonomia de skills e matching determinístico — SPEC-core-matching §2 (TX-1..TX-3).
 * Dados versionados; sem IA/LLM/rede.
 */

import { createRequire } from 'node:module';
import { AppError, ErrorCode } from '@autojob/shared';
import { TAXONOMY_VERSION } from '../types.js';

export type SkillCategory =
  | 'language'
  | 'framework'
  | 'tool'
  | 'cloud'
  | 'database'
  | 'methodology'
  | 'soft'
  | 'other';

export interface SkillTaxonomyEntry {
  /** Id canônico (lowercase, sem acento). */
  canonical: string;
  /** Label de exibição. */
  label: string;
  category: SkillCategory;
  /** Sinônimos (match case-insensitive, com fronteira de palavra). */
  synonyms: string[];
  /** Regex explícitas opcionais (com \b). */
  aliasesRegex?: string[];
  /** Se true, skill exigida conta como blocker quando missing (default false). */
  blockerIfRequired?: boolean;
  /** Skills relacionadas (usadas apenas em 'partial', máx. 1 salto). */
  related?: string[];
}

export interface SkillsTaxonomy {
  version: string;
  entries: SkillTaxonomyEntry[];
  /** Índice por canonical (normalizado). */
  byCanonical: ReadonlyMap<string, SkillTaxonomyEntry>;
}

export interface SkillMatch {
  entry: SkillTaxonomyEntry;
  /** Como casou: canonical/synonym/alias_regex. */
  matchedBy: 'canonical' | 'synonym' | 'alias_regex';
  /** Token/sinônimo que casou (para evidência). */
  matchedToken: string;
}

const WORD_BOUNDARY_BEFORE = '(?:^|[^a-z0-9+#])';
const WORD_BOUNDARY_AFTER = '(?:$|[^a-z0-9+#])';

/** Normaliza texto para matching (TX-1): lowercase, remove acentos, colapsa espaços. */
export function normalizeForMatch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Escapa string para uso literal em RegExp. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

const ALLOWED_CATEGORIES = new Set<string>([
  'language',
  'framework',
  'tool',
  'cloud',
  'database',
  'methodology',
  'soft',
  'other',
]);

/** Valida e normaliza uma entrada de taxonomia; lança MATCHING_TAXONOMY_INVALID. */
export function validateSkillEntry(raw: unknown, index: number): SkillTaxonomyEntry {
  const ctx = { index, field: 'entry' };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError({
      code: ErrorCode.MATCHING_TAXONOMY_INVALID,
      message: `Taxonomia inválida: entrada ${index} não é um objeto`,
      statusCode: 500,
      retryable: false,
      details: ctx,
    });
  }
  const obj = raw as Record<string, unknown>;
  if (!isNonEmptyString(obj.canonical)) {
    throw invalidTaxonomy(index, 'canonical');
  }
  if (!isNonEmptyString(obj.label)) {
    throw invalidTaxonomy(index, 'label');
  }
  if (!isNonEmptyString(obj.category) || !ALLOWED_CATEGORIES.has(obj.category)) {
    throw invalidTaxonomy(index, 'category');
  }

  const canonical = normalizeForMatch(obj.canonical);
  if (!canonical) throw invalidTaxonomy(index, 'canonical');

  const synonymsRaw = obj.synonyms ?? [];
  if (!Array.isArray(synonymsRaw) || !synonymsRaw.every((s) => typeof s === 'string')) {
    throw invalidTaxonomy(index, 'synonyms');
  }
  const synonyms = synonymsRaw.map((s) => normalizeForMatch(s)).filter((s) => s.length > 0);

  let aliasesRegex: string[] | undefined;
  if (obj.aliasesRegex !== undefined) {
    if (!Array.isArray(obj.aliasesRegex) || !obj.aliasesRegex.every((s) => typeof s === 'string')) {
      throw invalidTaxonomy(index, 'aliasesRegex');
    }
    // Valida compilação da regex.
    aliasesRegex = obj.aliasesRegex.map((p) => {
      try {
        // eslint-disable-next-line no-new
        new RegExp(p, 'i');
      } catch {
        throw new AppError({
          code: ErrorCode.MATCHING_TAXONOMY_INVALID,
          message: `Taxonomia inválida: aliasesRegex inválida na entrada ${index}`,
          statusCode: 500,
          retryable: false,
          details: { index, field: 'aliasesRegex', pattern: p },
        });
      }
      return p;
    });
  }

  let related: string[] | undefined;
  if (obj.related !== undefined) {
    if (!Array.isArray(obj.related) || !obj.related.every((s) => typeof s === 'string')) {
      throw invalidTaxonomy(index, 'related');
    }
    related = obj.related.map((s) => normalizeForMatch(s)).filter((s) => s.length > 0);
  }

  const blockerIfRequired = obj.blockerIfRequired;
  if (blockerIfRequired !== undefined && typeof blockerIfRequired !== 'boolean') {
    throw invalidTaxonomy(index, 'blockerIfRequired');
  }

  return {
    canonical,
    label: obj.label.trim(),
    category: obj.category as SkillCategory,
    synonyms,
    ...(aliasesRegex && aliasesRegex.length > 0 ? { aliasesRegex } : {}),
    ...(blockerIfRequired !== undefined ? { blockerIfRequired } : {}),
    ...(related && related.length > 0 ? { related } : {}),
  };
}

function invalidTaxonomy(index: number, field: string): AppError {
  return new AppError({
    code: ErrorCode.MATCHING_TAXONOMY_INVALID,
    message: `Taxonomia inválida: campo '${field}' na entrada ${index}`,
    statusCode: 500,
    retryable: false,
    details: { index, field },
  });
}

/** Carrega/valida uma taxonomia a partir de dados brutos (array). */
export function loadSkillsTaxonomy(data: unknown, version: string = TAXONOMY_VERSION): SkillsTaxonomy {
  if (!Array.isArray(data)) {
    throw new AppError({
      code: ErrorCode.MATCHING_TAXONOMY_INVALID,
      message: 'Taxonomia inválida: raiz deve ser um array',
      statusCode: 500,
      retryable: false,
    });
  }
  const entries = data.map((entry, index) => validateSkillEntry(entry, index));
  const byCanonical = new Map<string, SkillTaxonomyEntry>();
  for (const entry of entries) {
    if (byCanonical.has(entry.canonical)) {
      throw new AppError({
        code: ErrorCode.MATCHING_TAXONOMY_INVALID,
        message: `Taxonomia inválida: canonical duplicado '${entry.canonical}'`,
        statusCode: 500,
        retryable: false,
        details: { canonical: entry.canonical },
      });
    }
    byCanonical.set(entry.canonical, entry);
  }
  return { version, entries, byCanonical: byCanonical };
}

function tokenToBoundaryRegex(token: string): RegExp {
  // Token já normalizado; escapamos para regex literal e aplicamos fronteira.
  const escaped = escapeRegExp(token);
  return new RegExp(`${WORD_BOUNDARY_BEFORE}${escaped}${WORD_BOUNDARY_AFTER}`, 'i');
}

/** Verifica se um token normalizado aparece no texto normalizado com fronteira de palavra. */
export function containsTokenNormalized(normalizedText: string, normalizedToken: string): boolean {
  if (!normalizedToken) return false;
  return tokenToBoundaryRegex(normalizedToken).test(normalizedText);
}

/**
 * Tenta casar uma entrada da taxonomia contra um texto.
 * TX-1: normaliza (lowercase, remove acentos, colapsa espaços) e procura canonical/synonyms
 * com fronteira de palavra, ou aliasesRegex.
 */
export function matchSkillEntryInText(text: string, entry: SkillTaxonomyEntry): SkillMatch | null {
  const normalizedText = normalizeForMatch(text);
  if (!normalizedText) return null;

  if (containsTokenNormalized(normalizedText, entry.canonical)) {
    return { entry, matchedBy: 'canonical', matchedToken: entry.canonical };
  }
  for (const synonym of entry.synonyms) {
    if (containsTokenNormalized(normalizedText, synonym)) {
      return { entry, matchedBy: 'synonym', matchedToken: synonym };
    }
  }
  if (entry.aliasesRegex) {
    for (const pattern of entry.aliasesRegex) {
      const re = new RegExp(pattern, 'i');
      if (re.test(text)) {
        return { entry, matchedBy: 'alias_regex', matchedToken: pattern };
      }
    }
  }
  return null;
}

/** Retorna todas as skills da taxonomia encontradas no texto (sem duplicatas). */
export function findSkillsInText(text: string, taxonomy: SkillsTaxonomy): SkillMatch[] {
  const matches: SkillMatch[] = [];
  for (const entry of taxonomy.entries) {
    const match = matchSkillEntryInText(text, entry);
    if (match) matches.push(match);
  }
  return matches;
}

/** Busca entrada por canonical (normaliza o input). */
export function getSkillByCanonical(taxonomy: SkillsTaxonomy, canonical: string): SkillTaxonomyEntry | undefined {
  return taxonomy.byCanonical.get(normalizeForMatch(canonical));
}

/** Verifica se duas skills são relacionadas (1 salto, bidirecional pela declaração). */
export function areSkillsRelated(
  taxonomy: SkillsTaxonomy,
  aCanonical: string,
  bCanonical: string,
): boolean {
  const a = normalizeForMatch(aCanonical);
  const b = normalizeForMatch(bCanonical);
  if (!a || !b || a === b) return false;
  const entryA = taxonomy.byCanonical.get(a);
  const entryB = taxonomy.byCanonical.get(b);
  if (entryA?.related?.includes(b)) return true;
  if (entryB?.related?.includes(a)) return true;
  return false;
}

let _defaultTaxonomy: SkillsTaxonomy | null = null;

/** Carrega a taxonomia padrão embarcada (skills.json). Resultado cacheado (dados imutáveis). */
export function getDefaultSkillsTaxonomy(): SkillsTaxonomy {
  if (_defaultTaxonomy) return _defaultTaxonomy;
  // Carrega JSON de forma compatível com dist (copiado pelo build) e com vitest (src).
  const require = createRequire(import.meta.url);
  const data = require('./skills.json') as unknown;
  _defaultTaxonomy = loadSkillsTaxonomy(data, TAXONOMY_VERSION);
  return _defaultTaxonomy;
}

/** Reseta cache (útil para testes). */
export function _resetDefaultSkillsTaxonomyCache(): void {
  _defaultTaxonomy = null;
}
