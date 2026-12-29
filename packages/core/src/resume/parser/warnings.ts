/**
 * Helpers de warnings (mensagens PT-BR para revisão manual — SPEC §2).
 */

import type { ParseWarning, ParseWarningCode, ResumeSection } from './types.js';

export function makeWarning(
  code: ParseWarningCode,
  message: string,
  section?: ResumeSection,
  rawExcerpt?: string,
): ParseWarning {
  const warning: ParseWarning = { code, message };
  if (section !== undefined) warning.section = section;
  if (rawExcerpt !== undefined) warning.rawExcerpt = rawExcerpt;
  return warning;
}

/** Dedupe de warnings idênticos (code+message+excerpt). */
export function dedupeWarnings(warnings: ParseWarning[]): ParseWarning[] {
  const seen = new Set<string>();
  const result: ParseWarning[] = [];
  for (const warning of warnings) {
    const key = `${warning.code}|${warning.section ?? ''}|${warning.message}|${warning.rawExcerpt ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(warning);
  }
  return result;
}
