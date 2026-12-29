export { extractPdfText } from './extractPdf.js';
export { extractDocxText } from './extractDocx.js';
export { normalizeExtractedText, splitNonEmptyLines, splitParagraphs } from './normalize.js';
export type {
  DocxExtractionResult,
  ExtractionOptions,
  PdfExtractionMetadata,
  PdfExtractionResult,
  PdfPageExtraction,
  ResumeBinaryInput,
  ResumeExtractionResult,
  ResumeFileInput,
} from './types.js';

// Parser determinístico (T-0014) — SPEC-core-resume.
export * from './parser/index.js';
