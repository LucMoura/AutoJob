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

// Tailoring determinístico (T-0017 PR-2).
export * from './tailoring/index.js';

// Template + render DOCX (T-0017 PR-3).
export * from './template/index.js';
export * from './render/index.js';

// Integrity check (T-0017 PR-4).
export * from './integrity/index.js';
