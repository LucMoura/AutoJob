/**
 * Construção de itens por seção (experiências, formação, projetos,
 * certificações, idiomas, skills, sumário) — SPEC-core-resume §2.
 *
 * Princípios:
 * - SR-1: todo item carrega SourceRef com rawExcerpt = slice literal do texto.
 * - N-1: datas via parser/dates (nunca inventa mês/dia/ano ausente).
 * - N-3: dedupe por chave N-CMP com warning DUPLICATE_ENTRY_MERGED.
 * - Ambiguidade => confidence 'low' + needsReview + ParseWarning (revisão manual).
 * - Campo não detectado => ausente (undefined), nunca preenchido por inferência.
 */

import { ResumeSection } from '@autojob/shared';
import type { LanguageProficiency, SkillLevel } from '@autojob/shared';
import {
  comparisonNormalize,
  isBulletLine,
  refFromLines,
  stripBulletMarker,
} from './comparison.js';
import { findDateRange, stripDateRange, type DateRangeMatch } from './dates.js';
import { findLocationInText } from './locations.js';
import type { SectionSlice } from './sections.js';
import type { TextLine } from './textLines.js';
import type {
  ParsedCertification,
  ParsedEducation,
  ParsedExperience,
  ParsedLanguage,
  ParsedProject,
  ParsedSkill,
  ParseWarning,
  SkillDictionaryEntry,
  SourceRef,
} from './types.js';

export interface ItemsContext {
  text: string;
  resumeOriginalId: string;
  dictionary: SkillDictionaryEntry[];
}

// ---------------------------------------------------------------------------
// Agrupamento de entradas (uma experiência/formação/projeto = um bloco)
// ---------------------------------------------------------------------------

/**
 * Agrupa linhas de uma seção em entradas:
 * - linha em branco encerra a entrada corrente;
 * - linha com data + texto remanescente, quando a entrada corrente já tem data,
 *   inicia nova entrada (ex.: várias experiências sem linha em branco entre elas).
 */
/** Linha que parece continuação (quebra de linha) de um bullet anterior. */
function isWrappedContinuation(lineText: string): boolean {
  return /^\s*[\p{Ll}]/u.test(lineText);
}

/** Rótulo de conteúdo dentro de uma entrada (ex.: "Responsabilidades:"). */
const CONTENT_LABEL_RE = /^[\p{L}][\p{L}\p{N}\s&/().-]{0,59}:\s*$/u;

function isContentLabelLine(lineText: string): boolean {
  return CONTENT_LABEL_RE.test(lineText.trim());
}

export function groupEntries(lines: TextLine[]): TextLine[][] {
  const groups: TextLine[][] = [];
  let current: TextLine[] = [];
  let currentDate: DateRangeMatch | null = null;
  let hasBullet = false;

  const flush = (): void => {
    if (current.some((line) => line.text.trim().length > 0)) groups.push(current);
    current = [];
    currentDate = null;
    hasBullet = false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.blank) {
      // Não separa um header do seu bloco de bullets/rótulo quando há linha em
      // branco entre eles (comum em extração DOCX). Só se a entrada corrente
      // ainda não tem bullets e a próxima linha não-vazia é bullet ou rótulo.
      if (current.length > 0 && !hasBullet) {
        let nextNonBlank: TextLine | undefined;
        for (let j = i + 1; j < lines.length; j += 1) {
          const candidate = lines[j];
          if (candidate && !candidate.blank) {
            nextNonBlank = candidate;
            break;
          }
        }
        if (
          nextNonBlank &&
          (isBulletLine(nextNonBlank.text) || isContentLabelLine(nextNonBlank.text))
        ) {
          continue;
        }
      }
      flush();
      continue;
    }
    const bullet = isBulletLine(line.text);
    const labelLine = isContentLabelLine(line.text);
    if (current.length > 0 && !bullet && !labelLine) {
      const range = findDateRange(line.text);
      const remainder = stripDateRange(line.text, range);
      const startsNewByDate = Boolean(range) && currentDate !== null && remainder.length > 0;
      const continuation = hasBullet && !startsNewByDate && isWrappedContinuation(line.text);
      if (!continuation && (hasBullet || startsNewByDate)) {
        flush();
      }
    }
    if (bullet) hasBullet = true;
    current.push(line);
    if (labelLine) continue;
    const range = findDateRange(line.text);
    if (range && (range.startDate || range.endDate)) {
      currentDate = currentDate ?? range;
    }
  }
  flush();
  return groups;
}

function findEntryDate(lines: TextLine[]): { range: DateRangeMatch; lineIndex: number } | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || isBulletLine(line.text)) continue;
    const range = findDateRange(line.text);
    if (range && (range.startDate || range.endDate)) return { range, lineIndex: i };
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const range = findDateRange(line.text);
    if (range && (range.startDate || range.endDate)) return { range, lineIndex: i };
  }
  return null;
}

/** Tokens de data ambíguos em qualquer linha da entrada (ex.: "03/04"). */
function collectAmbiguousTokens(lines: TextLine[]): string[] {
  const tokens: string[] = [];
  for (const line of lines) {
    const range = findDateRange(line.text);
    if (range) tokens.push(...range.ambiguousTokens);
  }
  return tokens;
}

/** Separadores fortes de segmento (após remoção das datas). */
const SEGMENT_SPLIT_RE = /\s*\|\s*|\s*•\s*|\s*·\s*|\s*—\s*|\s+[-–]\s+/;

/** Palavras que, sozinhas, não formam um segmento significativo. */
const SEGMENT_CONNECTOR_ONLY_RE =
  /^(?:de|desde|from|del|do|da|em|en|in|e|and|y|a|to|at[eé]|hasta|o|el|la)$/i;

function isMeaningfulSegment(segment: string): boolean {
  const words = segment
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return false;
  return words.some((word) => !SEGMENT_CONNECTOR_ONLY_RE.test(word));
}

function splitSegments(headerText: string): string[] {
  return headerText
    .split(SEGMENT_SPLIT_RE)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && isMeaningfulSegment(segment));
}

const UF_PATTERN =
  /\b(?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b/;
const LOCATION_SEGMENT_RE = new RegExp(
  `[-–—/,]\\s*(?:${UF_PATTERN.source}|Brasil|Brazil)\\b|\\bremoto\\b|\\bremote\\b`,
  'i',
);

const COMPANY_HINT_RE =
  /\b(s\.?a\.?|s\.?l\.?|ltda|lt\.?da|inc\.?|corp\.?|corporation|llc|gmbh|company|companhia|empresa|grupo|group|banco|bank|universidade|university|instituto|institute|faculdade|college|escola|school|prefeitura|secretaria|governo|government|hospital|startup|labs?|co\.?)\b/i;

const ROLE_HINT_RE =
  /\b(developer|dev|engineer|engenheir\w*|desenvolvedor\w*|desenvolvedora\w*|desarrollador\w*|analyst|analista|manager|gerente|consultant|consultor\w*|designer|architect|arquitet\w*|estagi[áa]ri\w*|intern|cientista|professor\w*|instrutor\w*|lead|[íl]ider|director|diretor\w*|coordinator|coordenador\w*|administrator|administrador\w*|t[ée]cnic\w*|assistant|assistente\w*|especialista|specialist\w*|programador\w*|cientista de dados|product owner|scrum master|pesquisador\w*|redator\w*|jornalista|advogad\w*|contador\w*|enfermeir\w*|m[ée]dic\w*)\b/i;

const EDUCATION_HINT_RE =
  /\b(universidade|university|instituto|institute|faculdade|college|escola|school|fatec|senai|senac|puc|usp|uf[a-z]{2}|un[a-z]{2}|if[a-z]{2,4}|academy|academia|centro universit[áa]rio|funda[çc][ãa]o|universidad)\b/i;

const DEGREE_RE =
  /\b(bacharelado|bacharel|licenciatura|licenciado|tecn[óo]logo|curso t[ée]cnico|t[ée]cnico em|especializa[çc][ãa]o|p[óo]s-?gradua[çc][ãa]o|p[óo]s-?doutorado|mestrado|doutorado|ph\.?\s?d|m\.?\s?b\.?a|ensino m[ée]dio|ensino fundamental|ensino superior|gradua[çc][ãa]o|superior completo|course? superior|associate(?:'s)?|bachelor(?:'s)?|master(?:'s)?|doctorate|degree|high school|undergraduate|postgraduate|grado|m[aá]ster|maestr[ií]a|doctorado|ingenier[ií]a)\b/i;

// ---------------------------------------------------------------------------
// Experiências
// ---------------------------------------------------------------------------

export interface BuildResult<T> {
  items: T[];
  warnings: ParseWarning[];
}

export function buildExperiences(
  section: SectionSlice,
  ctx: ItemsContext,
): BuildResult<ParsedExperience> {
  const items: ParsedExperience[] = [];
  const warnings: ParseWarning[] = [];

  for (const entry of groupEntries(section.lines)) {
    const nonBlank = entry.filter((line) => line.text.trim().length > 0);
    if (nonBlank.length === 0) continue;

    const bullets: string[] = [];
    const headerLines: TextLine[] = [];
    let previousWasBullet = false;
    for (const line of nonBlank) {
      if (isContentLabelLine(line.text)) continue;
      if (isBulletLine(line.text)) {
        const bullet = stripBulletMarker(line.text).trim();
        if (bullet.length > 0) bullets.push(bullet);
        previousWasBullet = true;
        continue;
      }
      if (previousWasBullet && isWrappedContinuation(line.text)) {
        if (bullets.length > 0) {
          bullets[bullets.length - 1] = `${bullets[bullets.length - 1]} ${line.text.trim()}`;
        }
        continue;
      }
      headerLines.push(line);
      previousWasBullet = false;
    }

    const dateInfo = findEntryDate(headerLines.length > 0 ? headerLines : nonBlank);
    const segments: string[] = [];
    let location: string | undefined;
    for (const line of headerLines) {
      const range =
        dateInfo && headerLines[dateInfo.lineIndex] === line
          ? dateInfo.range
          : findDateRange(line.text);
      let remainder = stripDateRange(line.text, range);
      const loc = findLocationInText(remainder);
      if (loc) {
        if (location === undefined) location = loc.value;
        remainder = `${remainder.slice(0, loc.start)} ${remainder.slice(loc.end)}`;
      }
      remainder = remainder.replace(/\s*[-–—|]\s*$/, '').trim();
      if (remainder.length > 0) segments.push(...splitSegments(remainder));
    }

    if (location === undefined) {
      const locationIdx = segments.findIndex((segment) => LOCATION_SEGMENT_RE.test(segment));
      if (locationIdx >= 0) {
        location = segments[locationIdx];
        segments.splice(locationIdx, 1);
      }
    }
    const contentSegments = segments;

    let company = '';
    let role = '';
    let ambiguous = false;

    const companyHintIdx = contentSegments.findIndex((segment) => COMPANY_HINT_RE.test(segment));
    const roleHintIdx = contentSegments.findIndex((segment) => ROLE_HINT_RE.test(segment));
    if (contentSegments.length >= 2) {
      if (roleHintIdx >= 0 && roleHintIdx !== companyHintIdx) {
        role = contentSegments[roleHintIdx] ?? '';
        company =
          companyHintIdx >= 0
            ? (contentSegments[companyHintIdx] ?? '')
            : (contentSegments.find((_, index) => index !== roleHintIdx) ?? '');
        if (companyHintIdx < 0) ambiguous = true;
      } else if (companyHintIdx >= 0 && contentSegments.length >= 2) {
        company = contentSegments[companyHintIdx] ?? '';
        role = contentSegments.find((segment, index) => index !== companyHintIdx) ?? '';
      } else {
        company = contentSegments[0] ?? '';
        role = contentSegments[1] ?? '';
        ambiguous = true;
      }
    } else if (contentSegments.length === 1) {
      const only = contentSegments[0] ?? '';
      if (ROLE_HINT_RE.test(only)) {
        role = only;
      } else {
        company = only;
      }
      ambiguous = true;
    }
    if (company === '' || role === '') ambiguous = true;

    // Bloco órfão (só bullets, sem header/data): continuação evidente da
    // experiência anterior (ex.: linha em branco entre header e bullets no
    // DOCX). Não emitir item inválido (schema exige company/role min 1).
    if (
      (company === '' || role === '') &&
      contentSegments.length === 0 &&
      !dateInfo &&
      bullets.length > 0
    ) {
      const prev = items[items.length - 1];
      const rawExcerpt = ctx.text.slice(
        (nonBlank[0] as TextLine).start,
        (nonBlank[nonBlank.length - 1] as TextLine).end,
      );
      if (prev) {
        prev.bullets.push(...bullets);
        const orphanRef = refFromLines(
          ctx.text,
          entry,
          ctx.resumeOriginalId,
          ResumeSection.EXPERIENCE,
          'low',
        );
        if (orphanRef) prev.refs.push(orphanRef);
        prev.needsReview = true;
        warnings.push({
          code: 'FIELD_AMBIGUOUS',
          message:
            'Bloco de bullets sem empresa/cargo identificado; anexado à experiência anterior. Revise.',
          section: ResumeSection.EXPERIENCE,
          rawExcerpt,
        });
      } else {
        warnings.push({
          code: 'FIELD_AMBIGUOUS',
          message:
            'Bloco de bullets sem empresa/cargo identificado; item descartado para evitar dado inválido.',
          section: ResumeSection.EXPERIENCE,
          rawExcerpt,
        });
      }
      continue;
    }

    // Guarda de schema: company/role são obrigatórios (min 1). Nunca inventar.
    if (company === '' || role === '') {
      warnings.push({
        code: 'FIELD_AMBIGUOUS',
        message:
          'Experiência sem empresa/cargo identificáveis; item descartado para evitar dado inválido. Revise manualmente.',
        section: ResumeSection.EXPERIENCE,
        rawExcerpt: ctx.text.slice(
          (nonBlank[0] as TextLine).start,
          (nonBlank[nonBlank.length - 1] as TextLine).end,
        ),
      });
      continue;
    }

    if (ambiguous) {
      warnings.push({
        code: 'FIELD_AMBIGUOUS',
        message:
          'Empresa/cargo não separados com clareza no texto; interpretação heurística aplicada. Revise.',
        section: ResumeSection.EXPERIENCE,
        rawExcerpt: ctx.text.slice(
          (nonBlank[0] as TextLine).start,
          (nonBlank[nonBlank.length - 1] as TextLine).end,
        ),
      });
    }

    if (!dateInfo) {
      warnings.push({
        code: 'ITEM_WITHOUT_DATES',
        message: 'Experiência sem datas no texto original; período não preenchido.',
        section: ResumeSection.EXPERIENCE,
        rawExcerpt: (nonBlank[0] as TextLine).text,
      });
    }
    for (const token of collectAmbiguousTokens(nonBlank)) {
      warnings.push({
        code: 'DATE_AMBIGUOUS',
        message: `Data ambígua ignorada: '${token}'.`,
        section: ResumeSection.EXPERIENCE,
        rawExcerpt: token,
      });
    }

    const entryText = nonBlank.map((line) => line.text).join('\n');
    const ref = refFromLines(
      ctx.text,
      entry,
      ctx.resumeOriginalId,
      ResumeSection.EXPERIENCE,
      ambiguous ? 'low' : 'high',
    );
    if (!ref) continue;

    const experience: ParsedExperience = {
      company,
      role,
      isCurrent: dateInfo?.range.isCurrent ?? false,
      bullets,
      skillsMentioned: findMentionedSkills(entryText, ctx.dictionary),
      refs: [ref],
    };
    if (location !== undefined) experience.location = location;
    if (dateInfo?.range.startDate) experience.startDate = dateInfo.range.startDate;
    if (dateInfo?.range.endDate) experience.endDate = dateInfo.range.endDate;
    if (ambiguous || company === '' || role === '') experience.needsReview = true;
    items.push(experience);
  }

  return { items, warnings };
}

// ---------------------------------------------------------------------------
// Formação
// ---------------------------------------------------------------------------

export function buildEducations(
  section: SectionSlice,
  ctx: ItemsContext,
): BuildResult<ParsedEducation> {
  const items: ParsedEducation[] = [];
  const warnings: ParseWarning[] = [];

  for (const entry of groupEntries(section.lines)) {
    const nonBlank = entry.filter((line) => line.text.trim().length > 0);
    if (nonBlank.length === 0) continue;

    const dateInfo = findEntryDate(nonBlank);
    const segments: string[] = [];
    for (const line of nonBlank) {
      if (isBulletLine(line.text)) continue;
      const remainder = stripDateRange(line.text, findDateRange(line.text));
      if (remainder.length > 0) segments.push(...splitSegments(remainder));
    }

    let institution: string | undefined;
    let degree: string | undefined;
    let fieldOfStudy: string | undefined;
    let ambiguous = false;

    const degreeIdx = segments.findIndex((segment) => DEGREE_RE.test(segment));
    const hintIdx = segments.findIndex((segment) => EDUCATION_HINT_RE.test(segment));

    if (degreeIdx >= 0) {
      const degreeSegment = segments[degreeIdx] ?? '';
      const splitEm = /\s+(?:em|in|en)\s+/i.exec(degreeSegment);
      if (splitEm && splitEm.index > 0) {
        degree = degreeSegment.slice(0, splitEm.index).trim();
        fieldOfStudy = degreeSegment.slice(splitEm.index + splitEm[0].length).trim();
      } else {
        degree = degreeSegment;
      }
    }

    if (hintIdx >= 0 && hintIdx !== degreeIdx) {
      institution = segments[hintIdx];
    } else {
      institution = segments.find((segment, index) => index !== degreeIdx);
      if (institution === undefined && segments.length > 0 && degreeIdx < 0) {
        institution = segments[0];
      }
    }

    if (institution === undefined || institution === '') {
      ambiguous = true;
      warnings.push({
        code: 'FIELD_AMBIGUOUS',
        message: 'Instituição não identificada no bloco de formação; item marcado para revisão.',
        section: ResumeSection.EDUCATION,
        rawExcerpt: (nonBlank[0] as TextLine).text,
      });
    }
    if (!dateInfo) {
      warnings.push({
        code: 'ITEM_WITHOUT_DATES',
        message: 'Formação sem datas no texto original; período não preenchido.',
        section: ResumeSection.EDUCATION,
        rawExcerpt: (nonBlank[0] as TextLine).text,
      });
    }
    for (const token of collectAmbiguousTokens(nonBlank)) {
      warnings.push({
        code: 'DATE_AMBIGUOUS',
        message: `Data ambígua ignorada: '${token}'.`,
        section: ResumeSection.EDUCATION,
        rawExcerpt: token,
      });
    }

    const ref = refFromLines(
      ctx.text,
      entry,
      ctx.resumeOriginalId,
      ResumeSection.EDUCATION,
      ambiguous ? 'low' : 'high',
    );
    if (!ref) continue;

    const education: ParsedEducation = {
      institution: institution ?? '',
      refs: [ref],
    };
    if (degree !== undefined && degree !== '') education.degree = degree;
    if (fieldOfStudy !== undefined && fieldOfStudy !== '') education.fieldOfStudy = fieldOfStudy;
    if (dateInfo?.range.startDate) education.startDate = dateInfo.range.startDate;
    if (dateInfo?.range.endDate) education.endDate = dateInfo.range.endDate;
    if (ambiguous || !institution) education.needsReview = true;
    items.push(education);
  }

  return { items, warnings };
}

// ---------------------------------------------------------------------------
// Projetos
// ---------------------------------------------------------------------------

const URL_IN_TEXT_RE =
  /\b(?:https?:\/\/|www\.)[^\s,;|)\]}<>]+|\b(?:linkedin|github|gitlab|behance|dribbble)\.com\/[A-Za-z0-9._~%\-/]+/gi;

export function buildProjects(
  section: SectionSlice,
  ctx: ItemsContext,
): BuildResult<ParsedProject> {
  const items: ParsedProject[] = [];
  const warnings: ParseWarning[] = [];

  for (const entry of groupEntries(section.lines)) {
    const nonBlank = entry.filter((line) => line.text.trim().length > 0);
    if (nonBlank.length === 0) continue;

    const dateInfo = findEntryDate(nonBlank);
    let name: string | undefined;
    let nameLineIdx = -1;

    for (let i = 0; i < nonBlank.length; i += 1) {
      const line = nonBlank[i];
      if (!line || isBulletLine(line.text)) continue;
      const remainder = stripDateRange(line.text, findDateRange(line.text))
        .replace(URL_IN_TEXT_RE, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/\s*[-–—|:,]\s*$/, '')
        .trim();
      if (remainder.length > 0) {
        name = splitSegments(remainder)[0] ?? remainder;
        nameLineIdx = i;
        break;
      }
    }

    if (!name || nameLineIdx < 0) {
      warnings.push({
        code: 'FIELD_WITHOUT_SOURCE',
        message: 'Bloco de projeto sem nome identificável; item descartado.',
        section: ResumeSection.PROJECT,
        rawExcerpt: (nonBlank[0] as TextLine)?.text,
      });
      continue;
    }

    let url: string | undefined;
    for (const line of nonBlank) {
      URL_IN_TEXT_RE.lastIndex = 0;
      const m = URL_IN_TEXT_RE.exec(line.text);
      if (m) {
        url = m[0].replace(/[).,;]+$/, '');
        break;
      }
    }

    // Descrição: linhas após o nome (literal, substring do texto original).
    let description: string | undefined;
    const following = nonBlank.slice(nameLineIdx + 1);
    if (following.length > 0) {
      const firstFollowing = following[0];
      const lastFollowing = following[following.length - 1];
      if (firstFollowing && lastFollowing) {
        const slice = ctx.text.slice(firstFollowing.start, lastFollowing.end).trim();
        if (slice.length > 0) description = slice;
      }
    }

    for (const token of collectAmbiguousTokens(nonBlank)) {
      warnings.push({
        code: 'DATE_AMBIGUOUS',
        message: `Data ambígua ignorada: '${token}'.`,
        section: ResumeSection.PROJECT,
        rawExcerpt: token,
      });
    }

    const entryText = nonBlank.map((line) => line.text).join('\n');
    const ref = refFromLines(ctx.text, entry, ctx.resumeOriginalId, ResumeSection.PROJECT, 'high');
    if (!ref) continue;

    const project: ParsedProject = {
      name,
      skillsMentioned: findMentionedSkills(entryText, ctx.dictionary),
      refs: [ref],
    };
    if (description !== undefined) project.description = description;
    if (url !== undefined) project.url = url;
    if (dateInfo?.range.startDate) project.startDate = dateInfo.range.startDate;
    if (dateInfo?.range.endDate) project.endDate = dateInfo.range.endDate;
    items.push(project);
  }

  return { items, warnings };
}

// ---------------------------------------------------------------------------
// Certificações
// ---------------------------------------------------------------------------

const ISSUER_MARKER_RE =
  /\b(?:emitid[oa]\s+por|concedid[oa]\s+por|expedid[oa]\s+por|publicad[oa]\s+por|por|by|issuer|emissor|entidade)\s*[:–—-]?\s+(.+)$/i;
const CREDENTIAL_ID_RE =
  /\b(?:credential\s+id|id(?:entificador)?|c[óo]digo|code)\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9-]{3,})\b/i;

/** Separa entradas de certificação quando o texto usa um bullet por certificado. */
function splitCertificationEntries(entry: TextLine[]): TextLine[][] {
  const bulletCount = entry.filter((line) => isBulletLine(line.text)).length;
  if (bulletCount <= 1) return [entry];
  const result: TextLine[][] = [];
  let current: TextLine[] = [];
  for (const line of entry) {
    if (isBulletLine(line.text) && current.length > 0) {
      result.push(current);
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) result.push(current);
  return result;
}

export function buildCertifications(
  section: SectionSlice,
  ctx: ItemsContext,
): BuildResult<ParsedCertification> {
  const items: ParsedCertification[] = [];
  const warnings: ParseWarning[] = [];

  const entries = groupEntries(section.lines).flatMap((entry) => splitCertificationEntries(entry));
  for (const entry of entries) {
    const nonBlank = entry.filter((line) => line.text.trim().length > 0);
    if (nonBlank.length === 0) continue;

    const dateInfo = findEntryDate(nonBlank);
    const firstLine = nonBlank[0] as TextLine;
    const firstLineText = stripBulletMarker(firstLine.text);
    const cleaned = stripDateRange(firstLineText, findDateRange(firstLineText));
    if (cleaned.length === 0) continue;

    let name = cleaned;
    let issuer: string | undefined;
    let ambiguous = false;

    const markerMatch = ISSUER_MARKER_RE.exec(cleaned);
    if (markerMatch && markerMatch.index > 0 && markerMatch[1]) {
      name = cleaned
        .slice(0, markerMatch.index)
        .replace(/\s*[-–—|:]\s*$/, '')
        .trim();
      issuer = markerMatch[1].trim();
    } else {
      const segments = splitSegments(cleaned);
      if (segments.length >= 2) {
        name = segments[0] ?? cleaned;
        issuer = segments[1];
        ambiguous = true;
      }
    }
    if (!name) continue;

    const credentialMatch = CREDENTIAL_ID_RE.exec(cleaned);
    const credentialId = credentialMatch?.[1];

    const range = dateInfo?.range;
    const issuedAt = range?.startDate;
    let expiresAt = range?.endDate;
    if (range && !range.endDate && range.isCurrent) expiresAt = undefined;

    for (const token of collectAmbiguousTokens(nonBlank)) {
      warnings.push({
        code: 'DATE_AMBIGUOUS',
        message: `Data ambígua ignorada: '${token}'.`,
        section: ResumeSection.CERTIFICATION,
        rawExcerpt: token,
      });
    }
    if (ambiguous) {
      warnings.push({
        code: 'FIELD_AMBIGUOUS',
        message: 'Nome/emissor da certificação separados por heurística; revise.',
        section: ResumeSection.CERTIFICATION,
        rawExcerpt: firstLine.text,
      });
    }

    const ref = refFromLines(
      ctx.text,
      entry,
      ctx.resumeOriginalId,
      ResumeSection.CERTIFICATION,
      ambiguous ? 'low' : 'high',
    );
    if (!ref) continue;

    const certification: ParsedCertification = { name, refs: [ref] };
    if (issuer !== undefined && issuer.length > 0) certification.issuer = issuer;
    if (issuedAt !== undefined) certification.issuedAt = issuedAt;
    if (expiresAt !== undefined) certification.expiresAt = expiresAt;
    if (credentialId !== undefined) certification.credentialId = credentialId;
    if (ambiguous) certification.needsReview = true;
    items.push(certification);
  }

  return { items, warnings };
}

// ---------------------------------------------------------------------------
// Idiomas
// ---------------------------------------------------------------------------

const PROFICIENCY_MAP: ReadonlyMap<string, LanguageProficiency> = new Map([
  ['basico', 'basic'],
  ['basic', 'basic'],
  ['elementar', 'basic'],
  ['elementary', 'basic'],
  ['a1', 'basic'],
  ['a2', 'basic'],
  ['intermediario', 'intermediate'],
  ['intermedio', 'intermediate'],
  ['intermediate', 'intermediate'],
  ['medio', 'intermediate'],
  ['b1', 'intermediate'],
  ['b2', 'intermediate'],
  ['avancado', 'advanced'],
  ['avanzado', 'advanced'],
  ['advanced', 'advanced'],
  ['superior', 'advanced'],
  ['proficient', 'advanced'],
  ['proficiente', 'advanced'],
  ['c1', 'advanced'],
  ['c2', 'advanced'],
  ['fluente', 'fluent'],
  ['fluido', 'fluent'],
  ['fluent', 'fluent'],
  ['fluencia completa', 'fluent'],
  ['nativo', 'native'],
  ['nativa', 'native'],
  ['native', 'native'],
  ['mother tongue', 'native'],
  ['lingua materna', 'native'],
]);

const PROFICIENCY_WORDS_PATTERN = Array.from(PROFICIENCY_MAP.keys())
  .sort((a, b) => b.length - a.length)
  .map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');

function detectProficiency(part: string): LanguageProficiency | undefined {
  const key = comparisonNormalize(part);
  if (PROFICIENCY_MAP.has(key)) return PROFICIENCY_MAP.get(key);
  const parenMatch = /\(([^)]{2,30})\)/.exec(part);
  if (parenMatch?.[1]) {
    const inner = comparisonNormalize(parenMatch[1]);
    if (PROFICIENCY_MAP.has(inner)) return PROFICIENCY_MAP.get(inner);
  }
  const wordMatch = new RegExp(`\\b(${PROFICIENCY_WORDS_PATTERN})\\b`, 'i').exec(key);
  if (wordMatch?.[1]) return PROFICIENCY_MAP.get(wordMatch[1]);
  return undefined;
}

function cleanLanguageName(part: string): string {
  let name = part.replace(/\([^)]*\)/g, ' ').split(/[-–—:]/)[0] ?? '';
  name = name.replace(new RegExp(`\\s*\\b(?:${PROFICIENCY_WORDS_PATTERN})\\b\\s*$`, 'i'), '');
  return name.replace(/\s{2,}/g, ' ').trim();
}

/**
 * SourceRef recortado no token dentro da linha (ex.: skill "Node.js" na linha
 * "Node.js, Docker"). rawExcerpt permanece literal (SR-1); se o token não for
 * localizado, cai para o ref da linha inteira.
 */
function refFromTokenInLine(
  ctx: ItemsContext,
  line: TextLine,
  token: string,
  section: SourceRef['section'],
  confidence: SourceRef['confidence'],
): SourceRef | null {
  const idx = line.text.indexOf(token);
  if (idx >= 0) {
    return {
      resumeOriginalId: ctx.resumeOriginalId,
      section,
      rawExcerpt: ctx.text.slice(line.start + idx, line.start + idx + token.length),
      charStart: line.start + idx,
      charEnd: line.start + idx + token.length,
      confidence,
    };
  }
  return refFromLines(ctx.text, [line], ctx.resumeOriginalId, section, confidence);
}

export function buildLanguages(
  section: SectionSlice,
  ctx: ItemsContext,
): BuildResult<ParsedLanguage> {
  const items: ParsedLanguage[] = [];
  const warnings: ParseWarning[] = [];
  const byKey = new Map<string, ParsedLanguage>();

  for (const line of section.lines) {
    if (line.blank) continue;
    const content = stripBulletMarker(line.text).trim();
    if (!content || content.length > 120) continue;

    // Linha lista ("Português (nativo), Inglês (avançado)") => separa por vírgula.
    const commaParts = content
      .split(',')
      .map((part) => part.trim())
      .filter((p) => p.length > 0);
    const parts =
      commaParts.length >= 2 && commaParts.every((p) => p.split(/\s+/).length <= 6)
        ? commaParts
        : [content];

    for (const part of parts) {
      const proficiency = detectProficiency(part);
      const language = cleanLanguageName(part);
      if (!language || language.length > 60) continue;
      if (/\d/.test(language)) continue;

      const ref = refFromTokenInLine(
        ctx,
        line,
        language,
        ResumeSection.LANGUAGE,
        proficiency ? 'high' : 'medium',
      );
      if (!ref) continue;

      const key = comparisonNormalize(language);
      const existing = byKey.get(key);
      if (existing) {
        // N-3: mescla refs + warning único por chave duplicada.
        existing.refs.push(ref);
        if (
          !warnings.some((w) => w.code === 'DUPLICATE_ENTRY_MERGED' && w.rawExcerpt === line.text)
        ) {
          warnings.push({
            code: 'DUPLICATE_ENTRY_MERGED',
            message: `Idioma duplicado mesclado: '${language}'.`,
            section: ResumeSection.LANGUAGE,
            rawExcerpt: line.text,
          });
        }
        if (existing.proficiency === undefined && proficiency !== undefined) {
          existing.proficiency = proficiency;
        }
        continue;
      }

      const item: ParsedLanguage = {
        language,
        languageNormalized: key,
        refs: [ref],
      };
      if (proficiency !== undefined) item.proficiency = proficiency;
      byKey.set(key, item);
      items.push(item);
    }
  }

  return { items, warnings };
}

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

const SKILL_CATEGORY_PREFIXES = new Set([
  'linguagem',
  'linguagens',
  'language',
  'languages',
  'framework',
  'frameworks',
  'ferramenta',
  'ferramentas',
  'tool',
  'tools',
  'banco de dados',
  'bancos de dados',
  'database',
  'databases',
  'tecnologia',
  'tecnologias',
  'technology',
  'technologies',
  'metodologia',
  'metodologias',
  'methodology',
  'biblioteca',
  'bibliotecas',
  'library',
  'libraries',
  'plataforma',
  'plataformas',
  'platform',
  'platforms',
  'cloud',
  'devops',
  'infraestrutura',
  'infra',
  'outros',
  'other',
  'others',
  'principais',
  'principais tecnologias',
]);

const SKILL_LEVEL_MAP: ReadonlyMap<string, SkillLevel> = new Map([
  ['basico', 'basic'],
  ['basic', 'basic'],
  ['intermediario', 'intermediate'],
  ['intermediate', 'intermediate'],
  ['avancado', 'advanced'],
  ['advanced', 'advanced'],
  ['expert', 'expert'],
  ['especialista', 'expert'],
]);

const LEVEL_SUFFIX_RE = /\s*[([]\s*([A-Za-zÀ-ÿ]+)\s*[)\]]\s*$/;
const LEVEL_DASH_RE = /\s+[-–—]\s+(?:n[ií]vel\s+)?([A-Za-zÀ-ÿ]+)\s*$/;

const MAX_SKILL_TOKEN_LENGTH = 80;

export function buildSkills(section: SectionSlice, ctx: ItemsContext): BuildResult<ParsedSkill> {
  const items: ParsedSkill[] = [];
  const warnings: ParseWarning[] = [];
  const byKey = new Map<string, ParsedSkill>();

  for (const line of section.lines) {
    if (line.blank) continue;
    let content = stripBulletMarker(line.text).trim();
    if (!content) continue;

    // Prefixo de categoria ("Linguagens: Java, Python") não é skill.
    const colonIdx = content.indexOf(':');
    if (colonIdx > 0 && colonIdx <= 60) {
      const prefixKey = comparisonNormalize(content.slice(0, colonIdx));
      if (SKILL_CATEGORY_PREFIXES.has(prefixKey)) {
        content = content.slice(colonIdx + 1).trim();
      }
    }
    if (!content) continue;

    const tokens = content
      .split(/[,;•|·]/)
      .map((token) => token.trim().replace(/^[&]+/, '').replace(/[&]+$/, '').trim())
      .filter((token) => token.length > 0 && token.length <= MAX_SKILL_TOKEN_LENGTH);

    for (const token of tokens) {
      let name = token;
      let level: SkillLevel | undefined;

      const suffixMatch = LEVEL_SUFFIX_RE.exec(name) ?? LEVEL_DASH_RE.exec(name);
      if (suffixMatch?.[1]) {
        const mapped = SKILL_LEVEL_MAP.get(comparisonNormalize(suffixMatch[1]));
        if (mapped) {
          level = mapped;
          name = name.slice(0, suffixMatch.index).trim();
        }
      }
      if (!name) continue;

      const key = comparisonNormalize(name);
      if (!key) continue;

      const ref = refFromTokenInLine(ctx, line, name, ResumeSection.SKILLS, 'high');
      if (!ref) continue;

      const existing = byKey.get(key);
      if (existing) {
        // N-3: dedupe interna mesclando refs + warning DUPLICATE_ENTRY_MERGED.
        existing.refs.push(ref);
        if (
          !warnings.some(
            (w) =>
              w.code === 'DUPLICATE_ENTRY_MERGED' &&
              w.section === ResumeSection.SKILLS &&
              w.message.includes(name),
          )
        ) {
          warnings.push({
            code: 'DUPLICATE_ENTRY_MERGED',
            message: `Skill duplicada mesclada: '${name}'.`,
            section: ResumeSection.SKILLS,
            rawExcerpt: line.text,
          });
        }
        if (existing.level === undefined && level !== undefined) existing.level = level;
        continue;
      }

      const skill: ParsedSkill = { name, nameNormalized: key, refs: [ref] };
      if (level !== undefined) skill.level = level;
      const canonical = lookupCanonicalName(key, ctx.dictionary);
      if (canonical !== undefined) skill.canonicalName = canonical;
      byKey.set(key, skill);
      items.push(skill);
    }
  }

  return { items, warnings };
}

export function lookupCanonicalName(
  nameNormalized: string,
  dictionary: SkillDictionaryEntry[],
): string | undefined {
  for (const entry of dictionary) {
    const candidates = [entry.canonicalName, ...(entry.synonyms ?? [])];
    for (const candidate of candidates) {
      if (comparisonNormalize(candidate) === nameNormalized) return entry.canonicalName;
    }
  }
  return undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Skills do dicionário (taxonomia) citadas num texto (N-2: somente match exato
 * via N-CMP com fronteira de palavra; sem adivinhação).
 */
export function findMentionedSkills(rawText: string, dictionary: SkillDictionaryEntry[]): string[] {
  if (dictionary.length === 0) return [];
  const haystack = comparisonNormalize(rawText);
  const mentioned: string[] = [];
  const seen = new Set<string>();

  const entries = [...dictionary].sort((a, b) => b.canonicalName.length - a.canonicalName.length);
  for (const entry of entries) {
    if (seen.has(entry.canonicalName)) continue;
    const candidates = [entry.canonicalName, ...(entry.synonyms ?? [])];
    for (const candidate of candidates) {
      const key = comparisonNormalize(candidate);
      if (!key) continue;
      const re = new RegExp(`(^|[^a-z0-9])${escapeRegExp(key)}([^a-z0-9]|$)`);
      if (re.test(haystack)) {
        mentioned.push(entry.canonicalName);
        seen.add(entry.canonicalName);
        break;
      }
    }
  }
  return mentioned;
}

// ---------------------------------------------------------------------------
// Sumário
// ---------------------------------------------------------------------------

export function buildSummary(
  section: SectionSlice,
  ctx: ItemsContext,
): { summary?: { text: string; ref: SourceRef }; warnings: ParseWarning[] } {
  const nonBlank = section.lines.filter((line) => line.text.trim().length > 0);
  if (nonBlank.length === 0) return { warnings: [] };
  const first = nonBlank[0] as TextLine;
  const last = nonBlank[nonBlank.length - 1] as TextLine;
  const text = ctx.text.slice(first.start, last.end);
  if (!text.trim()) return { warnings: [] };
  return {
    summary: {
      text,
      ref: {
        resumeOriginalId: ctx.resumeOriginalId,
        section: ResumeSection.SUMMARY,
        rawExcerpt: text,
        charStart: first.start,
        charEnd: last.end,
        confidence: 'high',
      },
    },
    warnings: [],
  };
}
