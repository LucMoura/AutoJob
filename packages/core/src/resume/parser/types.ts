/**
 * Tipos do parser determinístico de currículos (T-0014) — SPEC-core-resume §1/§2.
 *
 * Fonte única (PR-3 / SPEC-core-resume v1.1.0): os tipos CV são definidos em
 * `@autojob/shared` e re-exportados aqui para manter compatibilidade dos imports
 * públicos do parser/core. Não duplicar definições aqui.
 *
 * Regra de ouro: o parser NUNCA inventa conteúdo. Todo campo estruturado carrega
 * ≥1 SourceRef com rawExcerpt literal encontrado no texto extraído (SR-1).
 */

export type {
  Confidence,
  DatePrecision,
  ExtendedParseWarningCode,
  LanguageProficiency,
  ParsedCertification,
  ParsedContact,
  ParsedContactLink,
  ParsedEducation,
  ParsedExperience,
  ParsedLanguage,
  ParsedProject,
  ParsedResume,
  ParsedResumeSourceFile,
  ParsedSkill,
  ParseResumeInput,
  ParseResumeOptions,
  ParseWarning,
  ParseWarningCode,
  PartialDate,
  ResumeLanguage,
  ResumeMimeType,
  ResumeSection,
  SkillDictionaryEntry,
  SkillLevel,
  SourceRef,
  SpecParseWarningCode,
} from '@autojob/shared';

