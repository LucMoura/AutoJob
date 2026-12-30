/**
 * @autojob/automation — adaptadores de discovery (sources/) e apply (Playwright).
 * Framework base de JobSourceAdapter (discovery) + utils determinísticos (normalize/dedupe).
 * Playwright NÃO é dependência ainda; ApplyAdapter/fluxo de apply virão em tarefas próprias.
 */

export const AUTOMATION_PACKAGE = 'autojob:automation';

/** Placeholder até os adaptadores existirem. */
export function hasAdapters(): boolean {
  return false;
}

export type {
  DiscoverCriteria,
  JobDetailPatch,
  JobSourceAdapter,
  Logger,
  NormalizedJob,
  RawJob,
  SourceContext,
} from './types.js';

export type { CanonicalizeUrlOptions, ContentFingerprintInput } from './normalize.js';

export {
  canonicalizeUrl,
  computeContentFingerprint,
  computeFingerprint,
  normalizeText,
  normalizeWhitespace,
  sha256Hex,
  stripAccents,
} from './normalize.js';
