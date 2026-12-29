/**
 * Representação de linhas do texto com offsets absolutos (charStart/charEnd),
 * permitindo SourceRef rastreável (SR-1) com localização exata.
 */

export interface TextLine {
  /** Índice 0-based da linha no texto. */
  index: number;
  /** Conteúdo literal da linha (sem o '\n'). */
  text: string;
  /** Offset absoluto do primeiro caractere no texto completo. */
  start: number;
  /** Offset absoluto logo após o último caractere da linha. */
  end: number;
  blank: boolean;
}

/** Divide o texto em linhas preservando offsets absolutos. */
export function getLines(text: string): TextLine[] {
  const lines: TextLine[] = [];
  let pos = 0;
  for (const raw of text.split('\n')) {
    lines.push({
      index: lines.length,
      text: raw,
      start: pos,
      end: pos + raw.length,
      blank: raw.trim().length === 0,
    });
    pos += raw.length + 1; // +1 do '\n'
  }
  return lines;
}

/** Intervalo [start,end) coberto por um conjunto de linhas (first.start..last.end). */
export function linesSpan(lines: TextLine[]): { start: number; end: number } | null {
  if (lines.length === 0) return null;
  const first = lines[0];
  const last = lines[lines.length - 1];
  if (!first || !last) return null;
  return { start: first.start, end: last.end };
}
