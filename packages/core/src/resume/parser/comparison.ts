/**
 * Normalização de comparação N-CMP (SPEC-core-resume §2.1) e utilitários de
 * texto/offset usados pelo parser.
 *
 * N-CMP: casefold + remoção de acentos/diacríticos + N-5 (trim/colapso/controles).
 * Usada para dedupe, chaves normalizadas e matching de identidade.
 * NUNCA substitui o literal armazenado.
 */

import type { Confidence, ResumeSection } from '@autojob/shared';
import type { SourceRef } from './types.js';
import type { TextLine } from './textLines.js';

const DIACRITICS = /[\u0300-\u036f]/g;
// Mesma justificativa de normalize.ts (N-5): remoção intencional de caracteres de controle.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const MULTI_SPACE = /[ \t]+/g;

/** N-CMP: normalização determinística para comparação/chaves. */
export function comparisonNormalize(input: string): string {
  return input
    .normalize('NFD')
    .replace(DIACRITICS, '')
    .toLowerCase()
    .replace(CONTROL_CHARS, '')
    .replace(MULTI_SPACE, ' ')
    .trim();
}

/** Marcações de linha "bullet" comuns em CVs. */
export const BULLET_MARKER_RE = /^\s*(?:[-•·*◦▪●○‣⁃]|\u2013|\u2014)\s+/;

/** Remove o marcador de bullet preservando o restante literal. */
export function stripBulletMarker(line: string): string {
  return line.replace(BULLET_MARKER_RE, '');
}

export function isBulletLine(line: string): boolean {
  return BULLET_MARKER_RE.test(line);
}

/**
 * Remove de `line` o trecho [matchStart, matchEnd) (offsets relativos à linha),
 * preservando o resto literal (trim/colapso de espaços resultantes).
 */
export function removeSubstring(line: string, matchStart: number, matchEnd: number): string {
  const result = `${line.slice(0, matchStart)}${line.slice(matchEnd)}`;
  return result
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([-–—|•·])\s*$/, '')
    .trim();
}

/** Cria um SourceRef cobrindo um intervalo de linhas (rawExcerpt = slice literal). */
export function refFromLines(
  text: string,
  lines: TextLine[],
  resumeOriginalId: string,
  section: ResumeSection,
  confidence: Confidence,
): SourceRef | null {
  const nonBlank = lines.filter((line) => line.text.trim().length > 0);
  const first = nonBlank[0];
  const last = nonBlank[nonBlank.length - 1];
  if (!first || !last) return null;
  const rawExcerpt = text.slice(first.start, last.end);
  if (!rawExcerpt.trim()) return null;
  return {
    resumeOriginalId,
    section,
    rawExcerpt,
    charStart: first.start,
    charEnd: last.end,
    confidence,
  };
}
