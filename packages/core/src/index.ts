/**
 * @autojob/core — resume parsing, matching, domain (ARCHITECTURE.md).
 * Bootstrap T-0010: placeholder que importa @autojob/shared para provar
 * o wiring entre packages (build com project references + teste com alias).
 */
import { APP_NAME } from '@autojob/shared';

export const CORE_PACKAGE = `${APP_NAME}:core`;

export {
  extractDocxText,
  extractPdfText,
  normalizeExtractedText,
  splitNonEmptyLines,
  splitParagraphs,
} from './resume/index.js';

export type {
  DocxExtractionResult,
  ExtractionOptions,
  PdfExtractionMetadata,
  PdfExtractionResult,
  PdfPageExtraction,
  ResumeBinaryInput,
  ResumeExtractionResult,
  ResumeFileInput,
} from './resume/index.js';
