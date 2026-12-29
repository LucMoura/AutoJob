/**
 * Tipos do parser determinístico de currículos (T-0014) — SPEC-core-resume §1/§2.
 *
 * Regra de ouro: o parser NUNCA inventa conteúdo. Todo campo estruturado carrega
 * ≥1 SourceRef com rawExcerpt literal encontrado no texto extraído (SR-1).
 * Campos não detectados ficam ausentes (undefined), nunca preenchidos por inferência.
 *
 * Enums compartilhados vêm de @autojob/shared (fonte única). Os campos aditivos
 * (nameNormalized, needsReview, códigos de warning estendidos) seguem §10 da spec
 * (mudanças aditivas = bump minor).
 */

import type {
  Confidence,
  DatePrecision,
  LanguageProficiency,
  ResumeSection,
  SkillLevel,
} from '@autojob/shared';

export type { Confidence, DatePrecision, LanguageProficiency, ResumeSection, SkillLevel };

/** Data parcial normalizada (N-1). `precision` reflete o que o texto original afirmava. */
export interface PartialDate {
  year: number;
  month?: number;
  day?: number;
  precision: DatePrecision;
  /** Trecho original literal, ex.: "mar/2021", "2021". */
  raw: string;
}

/** Procedência de um dado extraído (rastreabilidade anti-invenção, SR-1). */
export interface SourceRef {
  resumeOriginalId: string;
  section: ResumeSection;
  /** Trecho literal do texto extraído (não vazio). */
  rawExcerpt: string;
  /** Offset no texto normalizado usado pelo parser (quando disponível). */
  charStart?: number;
  charEnd?: number;
  confidence: Confidence;
}

/** Códigos de warning definidos na SPEC-core-resume §2. */
export type SpecParseWarningCode =
  | 'SECTION_UNRECOGNIZED'
  | 'DATE_AMBIGUOUS'
  | 'FIELD_WITHOUT_SOURCE'
  | 'DUPLICATE_ENTRY_MERGED'
  | 'ENCODING_FALLBACK';

/**
 * Códigos aditivos (SPEC §10 permite novos códigos via bump minor):
 * - ITEM_WITHOUT_DATES: item de experiência/formação/projeto sem qualquer data.
 * - FIELD_AMBIGUOUS: campo emitido com interpretação ambígua (ex.: empresa/papel
 *   sem separador claro) => exige revisão manual.
 * - INVALID_FIELD_DISCARDED: candidato a campo rejeitado por validação (N-6).
 */
export type ExtendedParseWarningCode =
  'ITEM_WITHOUT_DATES' | 'FIELD_AMBIGUOUS' | 'INVALID_FIELD_DISCARDED';

export type ParseWarningCode = SpecParseWarningCode | ExtendedParseWarningCode;

export interface ParseWarning {
  code: ParseWarningCode;
  /** Mensagem em PT-BR para exibição na revisão. */
  message: string;
  section?: ResumeSection;
  rawExcerpt?: string;
}

export interface ParsedSkill {
  /** Literal como aparece no CV (após N-5). */
  name: string;
  /** Chave derivada N-CMP (dedupe/unique/matching). Nunca substitui o literal. */
  nameNormalized?: string;
  /** Nome canônico SOMENTE via dicionário da taxonomia (N-2). */
  canonicalName?: string;
  /** Só se afirmado explicitamente no texto. */
  level?: SkillLevel;
  refs: SourceRef[];
}

export interface ParsedExperience {
  company: string;
  role: string;
  location?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  /** true apenas se o texto afirma ("atual", "em andamento", "present"). */
  isCurrent: boolean;
  /** Descrições literais (sem reescrita). */
  bullets: string[];
  /** Skills do dicionário (taxonomia) encontradas NESTE texto (N-2). */
  skillsMentioned: string[];
  /** Marcado quando há ambiguidade/confiança baixa (revisão manual, SPEC §2.2). */
  needsReview?: boolean;
  refs: SourceRef[];
}

export interface ParsedEducation {
  institution: string;
  degree?: string;
  fieldOfStudy?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  needsReview?: boolean;
  refs: SourceRef[];
}

export interface ParsedCertification {
  name: string;
  issuer?: string;
  issuedAt?: PartialDate;
  expiresAt?: PartialDate;
  /** Só se literal no texto. */
  credentialId?: string;
  needsReview?: boolean;
  refs: SourceRef[];
}

export interface ParsedLanguage {
  /** Literal, ex.: "Inglês" (N-5). */
  language: string;
  /** Chave derivada N-CMP. */
  languageNormalized?: string;
  /** Só se afirmado explicitamente. */
  proficiency?: LanguageProficiency;
  refs: SourceRef[];
}

export interface ParsedProject {
  name: string;
  /** Literal. */
  description?: string;
  url?: string;
  startDate?: PartialDate;
  endDate?: PartialDate;
  skillsMentioned: string[];
  needsReview?: boolean;
  refs: SourceRef[];
}

export interface ParsedContactLink {
  label?: string;
  url: string;
}

export interface ParsedContact {
  fullName?: string;
  email?: string;
  phone?: string;
  /** Cidade/UF ou país, como no original. */
  location?: string;
  links: ParsedContactLink[];
  refs: SourceRef[];
}

export type ResumeLanguage = 'pt-BR' | 'en' | 'es' | 'unknown';

export type ResumeMimeType =
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'text/plain';

export interface ParsedResumeSourceFile {
  path: string;
  hash: string;
  mimeType: ResumeMimeType;
  sizeBytes: number;
}

export interface ParsedResume {
  schemaVersion: string;
  parserVersion: string;
  sourceFile: ParsedResumeSourceFile;
  /** ISO-8601 UTC. */
  parsedAt: string;
  /** Detectado por heurística determinística de stopwords. */
  language: ResumeLanguage;

  contact: ParsedContact;
  summary?: { text: string; ref: SourceRef };

  skills: ParsedSkill[];
  experiences: ParsedExperience[];
  educations: ParsedEducation[];
  certifications: ParsedCertification[];
  languages: ParsedLanguage[];
  projects: ParsedProject[];

  warnings: ParseWarning[];
  /**
   * Aditivo: true quando há warnings ou qualquer ref com confidence 'low'
   * (SPEC §2.2 — exige confirmação explícita na revisão).
   */
  needsReview: boolean;
  stats: { pageCount?: number; wordCount: number; sectionCount: number };
}

/** Entrada do dicionário de skills (taxonomia) para canonicalName/skillsMentioned (N-2). */
export interface SkillDictionaryEntry {
  canonicalName: string;
  /** Sinônimos comparados via N-CMP (match exato após normalização). */
  synonyms?: string[];
}

export interface ParseResumeInput {
  /** Texto extraído (idealmente já normalizado por normalizeExtractedText). */
  text: string;
  sourceFile: ParsedResumeSourceFile;
  resumeOriginalId: string;
  pageCount?: number;
}

export interface ParseResumeOptions {
  /** Aplica normalizeExtractedText (N-5) antes do parsing. Default: true. */
  normalizeInput?: boolean;
  /** Taxonomia opcional; sem ela, canonicalName/skillsMentioned ficam vazios. */
  skillDictionary?: SkillDictionaryEntry[];
  /** Override do parserVersion (default: PARSER_VERSION). */
  parserVersion?: string;
  /** Override determinístico do parsedAt (testes/reprodutibilidade). */
  parsedAt?: string;
}
