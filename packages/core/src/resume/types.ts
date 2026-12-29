/**
 * Tipos da camada de extração de texto de currículos (PDF/DOCX).
 * Esta camada NÃO faz parsing semântico (isso é etapa posterior) — apenas extrai
 * texto bruto de forma determinística para alimentar o parser.
 */

export type ResumeBinaryInput = Uint8Array | ArrayBuffer;

export type ResumeFileInput = string | ResumeBinaryInput;

export interface PdfPageExtraction {
  /** Número da página (1-based). */
  pageNumber: number;
  /** Texto normalizado da página. */
  text: string;
  /** Linhas não vazias da página (após normalização). */
  lines: string[];
}

export interface PdfExtractionMetadata {
  title?: string;
  author?: string;
}

export interface PdfExtractionResult {
  kind: 'pdf';
  /** Texto completo normalizado (todas as páginas). */
  text: string;
  /** Páginas extraídas em ordem. */
  pages: PdfPageExtraction[];
  /** Quantidade de páginas. */
  pageCount: number;
  /** Avisos não fatais (ex.: página sem texto, metadados ausentes). */
  warnings: string[];
  /** Metadados básicos do documento, quando disponíveis. */
  metadata: PdfExtractionMetadata;
}

export interface DocxExtractionResult {
  kind: 'docx';
  /** Texto completo normalizado. */
  text: string;
  /** Linhas não vazias (após normalização). */
  lines: string[];
  /** Parágrafos/blocos não vazios preservando quebras relevantes. */
  paragraphs: string[];
  /** Avisos não fatais emitidos pelo extrator. */
  warnings: string[];
}

export type ResumeExtractionResult = PdfExtractionResult | DocxExtractionResult;

export interface ExtractionOptions {
  /**
   * Limite máximo de páginas para PDF (proteção contra arquivos absurdos).
   * Default: 200.
   */
  maxPdfPages?: number;
}
