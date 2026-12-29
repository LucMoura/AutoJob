/** Versão do contrato compartilhado (SPEC-shared-types-and-events §8). */
export const SCHEMA_VERSION = '1.0.0' as const;

/** Constantes fixas da Fase 1 (SPEC-api-profile-resume §1.6 / SPEC-shared v1.1.0). */
export const MAX_RESUME_FILE_BYTES = 5 * 1024 * 1024; // 5_242_880
export const MAX_JSON_BODY_BYTES = 1 * 1024 * 1024; // 1_048_576
export const MAX_RESUME_PDF_PAGES = 200;
export const MAX_DOCX_ENTRIES = 500;
export const MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MiB
export const MAX_DOCX_COMPRESSION_RATIO = 100;
export const MAX_REVIEW_OPERATIONS = 100;
export const SSE_BUFFER_SIZE = 500;
export const RESUME_DRAFT_SCHEMA_VERSION = '1.0.0' as const;

// Aliases (nomes usados no prompt/contratos)
export const DOCX_MAX_ENTRIES = MAX_DOCX_ENTRIES;
export const DOCX_MAX_ENTRY_BYTES = MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES;
export const DOCX_MAX_TOTAL_BYTES = MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES;
export const DOCX_MAX_COMPRESSION_RATIO = MAX_DOCX_COMPRESSION_RATIO;


export const ALLOWED_RESUME_EXTENSIONS = ['.pdf', '.docx'] as const;
export type AllowedResumeExtension = (typeof ALLOWED_RESUME_EXTENSIONS)[number];

export const ALLOWED_RESUME_MIME_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const;

export { PROFILE_LINK_DOMAINS } from './links.js';
export type { ProfileLinkDomain } from './links.js';
