import { createHash } from 'node:crypto';

/** Colapsa whitespace (inclui quebras de linha) e aplica trim. */
export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

/** Remove diacríticos (acentos) de forma determinística. */
export function stripAccents(input: string): string {
  return input.normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

/**
 * Normalização determinística de texto livre.
 * - remove tags HTML
 * - decodifica entidades básicas
 * - colapsa whitespace e faz trim
 * Sem I/O, puro.
 */
export function normalizeText(input: string): string {
  const withoutTags = input
    // Quebras de bloco viram espaço antes de remover tags (evita colar palavras).
    .replace(/<\s*br\s*\/?>/gi, ' ')
    .replace(/<\s*\/(p|div|li|ul|ol|h[1-6]|tr|td|th|section|article)\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  const decoded = decodeBasicEntities(withoutTags);
  return normalizeWhitespace(decoded);
}

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

const DEFAULT_TRACKING_PARAMS = new Set(['gclid', 'fbclid', 'igshid', 'ref', 'source']);

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith('utm_') || DEFAULT_TRACKING_PARAMS.has(lower);
}

export interface CanonicalizeUrlOptions {
  /** Params extras a remover (além dos tracking params globais). Comparação case-insensitive. */
  stripParams?: string[];
}

/**
 * Canonicaliza URL de vaga de forma determinística (SPEC-automation-contracts §5.1).
 *
 * 1. parse URL; scheme/host → lowercase; remover porta default
 * 2. remover fragmento (#…)
 * 3. remover query params de tracking: utm_*, gclid, fbclid, igshid, ref, source (allowlist negativa global)
 * 4. adaptador pode declarar stripParams extras
 * 5. ordenar params restantes por chave; re-montar
 * 6. remover trailing slash do path (exceto path "/")
 */
export function canonicalizeUrl(url: string, options: CanonicalizeUrlOptions = {}): string {
  const parsed = new URL(url);

  // 1. scheme/host lowercase (URL já normaliza) + remover porta default
  parsed.protocol = parsed.protocol.toLowerCase();
  parsed.hostname = parsed.hostname.toLowerCase();
  if (
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443')
  ) {
    parsed.port = '';
  }

  // 2. remover fragmento
  parsed.hash = '';

  // 3/4. remover tracking params + extras do adaptador
  const extra = new Set((options.stripParams ?? []).map((p) => p.toLowerCase()));
  const kept: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (isTrackingParam(lower) || extra.has(lower)) continue;
    kept.push([key, value]);
  }

  // 5. ordenar params restantes por chave (estável; preserve ordem relativa em empates)
  kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  parsed.search = '';
  for (const [key, value] of kept) {
    parsed.searchParams.append(key, value);
  }

  // 6. remover trailing slash do path (exceto "/")
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    if (parsed.pathname === '') parsed.pathname = '/';
  }

  // URL pode reintroduzir porta vazia; toString é estável.
  return parsed.toString();
}

/** sha256 hex de uma string UTF-8. */
export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * Fingerprint primário (URL) — SPEC-automation-contracts §5.2.
 * fingerprint = sha256("url|" + sourceId + "|" + urlCanonical)
 */
export function computeFingerprint(sourceId: string, urlCanonical: string): string {
  return sha256Hex(`url|${sourceId}|${urlCanonical}`);
}

export interface ContentFingerprintInput {
  title: string;
  company: string;
  /** ISO ou texto; só a data (primeiros 10 chars) é usada quando presente. */
  postedAt?: string | null;
}

/**
 * Fingerprint de conteúdo (cross-fonte / URL instável) — SPEC-automation-contracts §5.3.
 * contentFingerprint = sha256("content|" + lower(stripAccents(title)) + "|"
 *   + lower(stripAccents(company)) + "|" + (postedAt?.slice(0,10) ?? ""))
 */
export function computeContentFingerprint(input: ContentFingerprintInput): string {
  const title = stripAccents(normalizeWhitespace(input.title)).toLowerCase();
  const company = stripAccents(normalizeWhitespace(input.company)).toLowerCase();
  const postedDate = input.postedAt ? input.postedAt.slice(0, 10) : '';
  return sha256Hex(`content|${title}|${company}|${postedDate}`);
}
