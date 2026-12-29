import { describe, expect, it } from 'vitest';
import { normalizeExtractedText, splitNonEmptyLines, splitParagraphs } from './normalize.js';

describe('normalizeExtractedText', () => {
  it('normaliza quebras de linha, espaços e remove controles', () => {
    const input = '  Jane\u00A0Doe  \r\n\r\n\tSoftware   Engineer\u0000 \r\n';
    expect(normalizeExtractedText(input)).toBe('Jane Doe\n\nSoftware Engineer');
  });

  it('colapsa 3+ quebras em 2 (preserva parágrafo)', () => {
    expect(normalizeExtractedText('A\n\n\n\nB')).toBe('A\n\nB');
  });

  it('retorna string vazia para entrada vazia', () => {
    expect(normalizeExtractedText('   \n  ')).toBe('');
  });
});

describe('splitNonEmptyLines', () => {
  it('retorna linhas não vazias', () => {
    expect(splitNonEmptyLines('A\n\n B \n')).toEqual(['A', 'B']);
  });
});

describe('splitParagraphs', () => {
  it('retorna blocos separados por linha em branco', () => {
    expect(splitParagraphs('A\nB\n\nC')).toEqual(['A\nB', 'C']);
  });
});
