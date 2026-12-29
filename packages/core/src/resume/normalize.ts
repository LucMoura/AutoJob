/**
 * Normalização determinística de texto extraído.
 *
 * Alinhada à regra N-5 da SPEC-core-resume: trim, colapso de espaços e remoção
 * de caracteres de controle. NÃO reescreve, não resume, não corrige gramática.
 */

const CONTROL_CHARS_EXCEPT_LINE_BREAKS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const NBSP = /\u00A0/g;
const MULTI_SPACE = /[ \t]+/g;
const THREE_OR_MORE_NEWLINES = /\n{3,}/g;

/** Normaliza texto preservando quebras de linha significativas. */
export function normalizeExtractedText(input: string): string {
  const normalized = input
    .replace(/\r\n?/g, '\n')
    .replace(NBSP, ' ')
    .replace(CONTROL_CHARS_EXCEPT_LINE_BREAKS, '')
    .split('\n')
    .map((line) => line.replace(MULTI_SPACE, ' ').trim())
    .join('\n')
    .replace(THREE_OR_MORE_NEWLINES, '\n\n')
    .trim();

  return normalized;
}

/** Divide texto normalizado em linhas não vazias. */
export function splitNonEmptyLines(text: string): string[] {
  if (!text) return [];
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Divide texto normalizado em parágrafos/blocos não vazios. */
export function splitParagraphs(text: string): string[] {
  if (!text) return [];
  return text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
}
