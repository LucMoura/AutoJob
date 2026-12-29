/**
 * parseResume — orquestrador determinístico do parsing de currículo (T-0014).
 *
 * Entrada: texto extraído (T-0013) + metadados do arquivo original.
 * Saída: ParsedResume (SPEC-core-resume §2) com SourceRef literal (SR-1),
 * ParseWarnings e needsReview para revisão manual.
 *
 * Sem IA/LLM: apenas regras léxicas determinísticas. Nada é inventado —
 * campo não detectado fica ausente.
 */

import { ErrorCode, ResumeError, ResumeSection } from '@autojob/shared';
import { normalizeExtractedText } from '../normalize.js';
import { extractContact } from './contact.js';
import { compareByStartDateDesc } from './dates.js';
import { detectLanguage } from './detectLanguage.js';
import {
  buildCertifications,
  buildEducations,
  buildExperiences,
  buildLanguages,
  buildProjects,
  buildSkills,
  buildSummary,
  lookupCanonicalName,
  type ItemsContext,
} from './items.js';
import { splitIntoSections } from './sections.js';
import { getLines } from './textLines.js';
import { dedupeWarnings } from './warnings.js';
import type {
  ParsedCertification,
  ParsedEducation,
  ParsedExperience,
  ParsedLanguage,
  ParsedProject,
  ParsedResume,
  ParsedSkill,
  ParseResumeInput,
  ParseResumeOptions,
  ParseWarning,
} from './types.js';

export const RESUME_SCHEMA_VERSION = '1.1.0';
export const PARSER_VERSION = '0.1.0';

export function parseResume(
  input: ParseResumeInput,
  options: ParseResumeOptions = {},
): ParsedResume {
  const normalizeInput = options.normalizeInput ?? true;
  const text = normalizeInput ? normalizeExtractedText(input.text) : input.text;

  if (!text || text.trim().length === 0) {
    throw new ResumeError({
      code: ErrorCode.RESUME_EMPTY,
      message: 'Nenhum conteúdo extraído do currículo.',
      statusCode: 422,
      retryable: false,
      details: { parserVersion: options.parserVersion ?? PARSER_VERSION },
    });
  }

  const dictionary = options.skillDictionary ?? [];
  const ctx: ItemsContext = {
    text,
    resumeOriginalId: input.resumeOriginalId,
    dictionary,
  };

  const lines = getLines(text);
  const language = detectLanguage(text);
  const { preamble, sections, warnings: sectionWarnings } = splitIntoSections(lines);

  const warnings: ParseWarning[] = [...sectionWarnings];

  // --- Contato (preamble + seção de contato) -------------------------------
  const contactSection = sections.find((slice) => slice.section === ResumeSection.CONTACT);
  const contactResult = extractContact({
    text,
    resumeOriginalId: input.resumeOriginalId,
    preambleLines: preamble,
    contactLines: contactSection?.lines ?? [],
  });
  warnings.push(...contactResult.warnings);

  // --- Sumário ---------------------------------------------------------------
  let summary: ParsedResume['summary'];
  for (const slice of sections.filter((s) => s.section === ResumeSection.SUMMARY)) {
    if (summary) break;
    const result = buildSummary(slice, ctx);
    warnings.push(...result.warnings);
    if (result.summary) summary = result.summary;
  }

  // --- Seções de itens (múltiplas seções do mesmo tipo são concatenadas) ----
  const skills: ParsedSkill[] = [];
  const experiences: ParsedExperience[] = [];
  const educations: ParsedEducation[] = [];
  const certifications: ParsedCertification[] = [];
  const languages: ParsedLanguage[] = [];
  const projects: ParsedProject[] = [];

  for (const slice of sections) {
    switch (slice.section) {
      case ResumeSection.SKILLS: {
        const result = buildSkills(slice, ctx);
        skills.push(...result.items);
        warnings.push(...result.warnings);
        break;
      }
      case ResumeSection.EXPERIENCE: {
        const result = buildExperiences(slice, ctx);
        experiences.push(...result.items);
        warnings.push(...result.warnings);
        break;
      }
      case ResumeSection.EDUCATION: {
        const result = buildEducations(slice, ctx);
        educations.push(...result.items);
        warnings.push(...result.warnings);
        break;
      }
      case ResumeSection.CERTIFICATION: {
        const result = buildCertifications(slice, ctx);
        certifications.push(...result.items);
        warnings.push(...result.warnings);
        break;
      }
      case ResumeSection.LANGUAGE: {
        const result = buildLanguages(slice, ctx);
        languages.push(...result.items);
        warnings.push(...result.warnings);
        break;
      }
      case ResumeSection.PROJECT: {
        const result = buildProjects(slice, ctx);
        projects.push(...result.items);
        warnings.push(...result.warnings);
        break;
      }
      default:
        break; // contact/summary/other já tratados
    }
  }

  // N-3 (skills): dedupe final entre seções distintas pelo nameNormalized.
  dedupeSkills(skills, warnings);
  dedupeLanguages(languages, warnings);

  // N-2: canonicalName via dicionário (match exato N-CMP) para todas as skills.
  for (const skill of skills) {
    if (skill.canonicalName === undefined && skill.nameNormalized !== undefined) {
      const canonical = lookupCanonicalName(skill.nameNormalized, dictionary);
      if (canonical !== undefined) skill.canonicalName = canonical;
    }
  }

  // N-4: ordenação por startDate desc (nulls por último), estável.
  experiences.sort(compareByStartDateDesc);
  educations.sort(compareByStartDateDesc);

  // --- Stats -----------------------------------------------------------------
  const wordCount = text.split(/\s+/).filter((word) => word.length > 0).length;
  const sectionCount = new Set(sections.map((slice) => slice.section)).size;

  const allWarnings = dedupeWarnings(warnings);
  const hasLowConfidence = collectConfidences({
    contact: contactResult.contact,
    summary,
    skills,
    experiences,
    educations,
    certifications,
    languages,
    projects,
  }).includes('low');
  const itemNeedsReview = [...experiences, ...educations, ...certifications, ...projects].some(
    (item) => item.needsReview === true,
  );
  const needsReview = allWarnings.length > 0 || hasLowConfidence || itemNeedsReview;

  const parsed: ParsedResume = {
    schemaVersion: RESUME_SCHEMA_VERSION,
    parserVersion: options.parserVersion ?? PARSER_VERSION,
    sourceFile: input.sourceFile,
    parsedAt: options.parsedAt ?? new Date().toISOString(),
    language,
    contact: contactResult.contact,
    skills,
    experiences,
    educations,
    certifications,
    languages,
    projects,
    warnings: allWarnings,
    needsReview,
    stats: {
      wordCount,
      sectionCount,
      ...(input.pageCount !== undefined ? { pageCount: input.pageCount } : {}),
    },
  };
  if (summary) parsed.summary = summary;
  return parsed;
}

function dedupeSkills(skills: ParsedSkill[], warnings: ParseWarning[]): void {
  const byKey = new Map<string, ParsedSkill>();
  const kept: ParsedSkill[] = [];
  for (const skill of skills) {
    const key = skill.canonicalName ?? skill.nameNormalized ?? skill.name;
    const existing = byKey.get(key);
    if (existing) {
      // M5: preserva o primeiro literal; refs seguintes são anexadas em ordem.
      existing.refs.push(...skill.refs);
      if (existing.level === undefined && skill.level !== undefined) {
        existing.level = skill.level;
      }
      warnings.push({
        code: 'DUPLICATE_ENTRY_MERGED',
        message: `Skill duplicada mesclada: '${skill.name}'.`,
        section: ResumeSection.SKILLS,
        rawExcerpt: skill.refs[0]?.rawExcerpt,
      });
    } else {
      byKey.set(key, skill);
      kept.push(skill);
    }
  }
  skills.length = 0;
  skills.push(...kept);
}

function dedupeLanguages(languages: ParsedLanguage[], warnings: ParseWarning[]): void {
  const byKey = new Map<string, ParsedLanguage>();
  const kept: ParsedLanguage[] = [];
  for (const language of languages) {
    const key = language.languageNormalized ?? language.language;
    const existing = byKey.get(key);
    if (existing) {
      // M5: preserva o primeiro literal; refs seguintes são anexadas em ordem.
      existing.refs.push(...language.refs);
      if (existing.proficiency === undefined && language.proficiency !== undefined) {
        existing.proficiency = language.proficiency;
      }
      warnings.push({
        code: 'DUPLICATE_ENTRY_MERGED',
        message: `Idioma duplicado mesclado: '${language.language}'.`,
        section: ResumeSection.LANGUAGE,
        rawExcerpt: language.refs[0]?.rawExcerpt,
      });
    } else {
      byKey.set(key, language);
      kept.push(language);
    }
  }
  languages.length = 0;
  languages.push(...kept);
}

function collectConfidences(parsed: {
  contact: ParsedResume['contact'];
  summary?: ParsedResume['summary'];
  skills: ParsedSkill[];
  experiences: ParsedExperience[];
  educations: ParsedEducation[];
  certifications: ParsedCertification[];
  languages: ParsedLanguage[];
  projects: ParsedProject[];
}): string[] {
  const confidences: string[] = [];
  const pushRefs = (refs: { confidence: string }[]): void => {
    for (const ref of refs) confidences.push(ref.confidence);
  };
  pushRefs(parsed.contact.refs);
  if (parsed.summary) pushRefs([parsed.summary.ref]);
  for (const item of [
    ...parsed.skills,
    ...parsed.experiences,
    ...parsed.educations,
    ...parsed.certifications,
    ...parsed.languages,
    ...parsed.projects,
  ]) {
    pushRefs(item.refs);
  }
  return confidences;
}
