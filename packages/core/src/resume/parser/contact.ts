/**
 * Extração de contato (N-6 — SPEC-core-resume §2.1).
 *
 * email/telefone/URL validados por regex; inválido => ParseWarning + campo NÃO
 * emitido. Cidade/UF ou cidade/país por heurística conservadora. Nada é
 * preenchido quando não detectado.
 */

import { comparisonNormalize } from './comparison.js';
import { findLocationInText } from './locations.js';
import type { TextLine } from './textLines.js';
import type { ParsedContact, ParsedContactLink, ParseWarning, SourceRef } from './types.js';
import { ResumeSection } from '@autojob/shared';

/** Token candidato a email (pode ser inválido — validado depois => warning N-6). */
const EMAIL_TOKEN_RE = /[^\s,;<>()"'[\]:]+@[^\s,;<>()"'[\]:]*/g;
const EMAIL_VALID_RE =
  /^[A-Za-z0-9]+(?:[._%+-][A-Za-z0-9]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

/**
 * Telefone formatado: exige DDD entre parênteses OU separadores entre os
 * grupos (DDD + número). Sequências contíguas como CEP/RA nunca casam aqui.
 */
const PHONE_FORMATTED_RE =
  /(?<![\d])((?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,3}\)[\s.-]?(?:9[\s.-]?)?\d{4,5}[\s.-]\d{4}|\d{2}[\s.-](?:9[\s.-]?)?\d{4,5}[\s.-]\d{4}))(?![\d@/])/g;
/** Telefone internacional agrupado (ex.: "+34 612 345 678") — exige prefixo "+". */
const INTERNATIONAL_PHONE_RE = /(?<![\d])(\+\d{1,3}[\s.-]?\d{2,5}(?:[\s.-]\d{2,5}){1,3})(?!\d)/g;
/** Telefone BR sem formatação: 10..11 dígitos (ou +55/55 + 10..11). */
const PHONE_BARE_RE = /(?<![\d])((?:\+?55)?\d{10,11})(?![\d])/g;
const YEAR_RANGE_RE = /^(?:19|20)\d{2}\s*[-–—/.]\s*(?:19|20)\d{2}$/;
const ISO_DATE_RE = /^\d{4}-\d{1,2}(?:-\d{1,2})?$/;
/** Rótulos que autorizam um número BR sem formatação a ser telefone. */
const PHONE_LABEL_RE =
  /\b(?:tel(?:efone)?|fone|cel(?:ular)?|whatsapp|zap|m[óo]vel|mobile|phone|contacto|contato)\b/i;

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s,;|)\]}<>]+/gi;
const BARE_PROFILE_URL_RE =
  /\b(?:linkedin|github|gitlab|behance|dribbble)\.com\/[A-Za-z0-9._~%\-/]+/gi;

const NAME_LINE_RE = /^[\p{L}][\p{L}'’.\-\s]*$/u;

export interface ContactExtractionInput {
  text: string;
  resumeOriginalId: string;
  /** Linhas do preamble (topo do CV, antes da primeira seção). */
  preambleLines: TextLine[];
  /** Linhas da seção "contato", quando existir. */
  contactLines: TextLine[];
}

export interface ContactExtractionResult {
  contact: ParsedContact;
  warnings: ParseWarning[];
}

function makeRef(
  text: string,
  line: TextLine,
  resumeOriginalId: string,
  confidence: SourceRef['confidence'],
): SourceRef {
  return {
    resumeOriginalId,
    section: ResumeSection.CONTACT,
    rawExcerpt: text.slice(line.start, line.end),
    charStart: line.start,
    charEnd: line.end,
    confidence,
  };
}

/** Heurística conservadora: linha parece um nome de pessoa (sem dígitos/URLs). */
export function looksLikeFullName(lineText: string): boolean {
  const line = lineText.trim();
  if (!line || line.length > 80) return false;
  if (/\d|@|https?:|www\./i.test(line)) return false;
  if (!NAME_LINE_RE.test(line)) return false;
  const words = line.split(/\s+/).filter((w) => w.replace(/[^-\p{L}'’]/gu, '').length > 0);
  if (words.length < 2 || words.length > 6) return false;
  // Cada palavra relevante deve ter >= 1 letra; ao menos 2 palavras com >= 2 letras.
  const substantial = words.filter((w) => w.replace(/[^-\p{L}'’]/gu, '').length >= 2);
  if (substantial.length < 2) return false;
  // Evita frases: nenhuma palavra "curta de conexão" no início além de partículas.
  const particles = new Set(['de', 'da', 'do', 'das', 'dos', 'del', 'la', 'van', 'von', 'e']);
  if (particles.has(comparisonNormalize(words[0] ?? ''))) return false;
  if (words.some((w) => w.length > 25)) return false;
  return true;
}

function isDateLikePhoneCandidate(candidate: string): boolean {
  return YEAR_RANGE_RE.test(candidate) || ISO_DATE_RE.test(candidate);
}

function isValidBareBrazilianPhone(raw: string): boolean {
  if (!/^\+?\d+$/.test(raw)) return false;
  let digits = raw.replace(/\D/g, '');
  if ((raw.startsWith('+') || digits.length > 11) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  if (digits.length !== 10 && digits.length !== 11) return false;
  const ddd = Number(digits.slice(0, 2));
  if (!Number.isInteger(ddd) || ddd < 11 || ddd > 99) return false;
  if (digits.length === 11) return digits[2] === '9';
  return true;
}

/**
 * Contexto para número BR sem formatação: rótulo de telefone na linha ou
 * linha composta apenas pelo próprio número. Evita CEP/matrícula/protocolo.
 */
function hasBarePhoneContext(lineText: string, raw: string): boolean {
  if (lineText.trim() === raw.trim()) return true;
  return PHONE_LABEL_RE.test(lineText);
}

interface PhoneCandidate {
  raw: string;
  start: number;
  kind: 'formatted' | 'bare';
}

function collectPhoneCandidates(line: string): PhoneCandidate[] {
  const candidates: PhoneCandidate[] = [];
  const taken: Array<[number, number]> = [];
  const overlaps = (start: number, end: number): boolean =>
    taken.some(([ts, te]) => start < te && end > ts);

  const collectFormatted = (re: RegExp): void => {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(line)) !== null) {
      const raw = (match[1] ?? match[0]).trim();
      const start = match.index;
      const end = start + match[0].length;
      if (overlaps(start, end)) continue;
      taken.push([start, end]);
      candidates.push({ raw, start, kind: 'formatted' });
    }
  };
  collectFormatted(PHONE_FORMATTED_RE);
  collectFormatted(INTERNATIONAL_PHONE_RE);

  PHONE_BARE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PHONE_BARE_RE.exec(line)) !== null) {
    const raw = (match[1] ?? match[0]).trim();
    const start = match.index;
    const end = start + match[0].length;
    if (overlaps(start, end)) continue;
    taken.push([start, end]);
    candidates.push({ raw, start, kind: 'bare' });
  }

  return candidates.sort((a, b) => a.start - b.start);
}

/** Extrai contato do preamble + seção de contato (o que existir). */
export function extractContact(input: ContactExtractionInput): ContactExtractionResult {
  const { text, resumeOriginalId } = input;
  const warnings: ParseWarning[] = [];
  const refs: SourceRef[] = [];
  const scopeLines = [...input.preambleLines, ...input.contactLines];

  let fullName: string | undefined;
  let email: string | undefined;
  let phone: string | undefined;
  let location: string | undefined;
  const links: ParsedContactLink[] = [];
  const seenUrls = new Set<string>();

  // fullName: primeira linha não vazia do escopo, se parecer nome.
  const firstNonBlank = scopeLines.find((line) => line.text.trim().length > 0);
  if (firstNonBlank && looksLikeFullName(firstNonBlank.text)) {
    fullName = firstNonBlank.text.trim();
    refs.push(makeRef(text, firstNonBlank, resumeOriginalId, 'medium'));
  }

  for (const line of scopeLines) {
    // Email (N-6: validação; inválido => warning e não emitido; primeiro válido vence).
    EMAIL_TOKEN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = EMAIL_TOKEN_RE.exec(line.text)) !== null) {
      const candidate = m[0].replace(/[.,;:]+$/, '');
      if (!candidate || candidate === '@') continue;
      if (!EMAIL_VALID_RE.test(candidate)) {
        warnings.push({
          code: 'INVALID_FIELD_DISCARDED',
          message: `Email inválido descartado: '${candidate}'.`,
          section: ResumeSection.CONTACT,
          rawExcerpt: line.text,
        });
        continue;
      }
      if (email === undefined) {
        email = candidate;
        refs.push(makeRef(text, line, resumeOriginalId, 'high'));
      } else if (email !== candidate) {
        warnings.push({
          code: 'FIELD_AMBIGUOUS',
          message: 'Mais de um email encontrado; o primeiro foi mantido. Revise.',
          section: ResumeSection.CONTACT,
          rawExcerpt: line.text,
        });
      }
    }

    // Telefone (N-6: 10..13 dígitos; ignora ranges de ano/datas).
    for (const candidate of collectPhoneCandidates(line.text)) {
      if (isDateLikePhoneCandidate(candidate.raw)) continue;
      if (candidate.kind === 'bare') {
        if (!isValidBareBrazilianPhone(candidate.raw)) continue;
        if (!hasBarePhoneContext(line.text, candidate.raw)) continue;
      }
      const digits = candidate.raw.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 13) {
        if (candidate.kind === 'formatted') {
          warnings.push({
            code: 'INVALID_FIELD_DISCARDED',
            message: 'Telefone inválido descartado (dígitos fora da faixa 10-13).',
            section: ResumeSection.CONTACT,
            rawExcerpt: line.text,
          });
        }
        continue;
      }
      if (phone === undefined) {
        phone = candidate.raw;
        refs.push(makeRef(text, line, resumeOriginalId, 'high'));
      }
    }

    // Links (URLs explícitas + perfis bare).
    const urlMatches: string[] = [];
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(line.text)) !== null) urlMatches.push(m[0]);
    BARE_PROFILE_URL_RE.lastIndex = 0;
    while ((m = BARE_PROFILE_URL_RE.exec(line.text)) !== null) urlMatches.push(m[0]);
    for (const rawUrl of urlMatches) {
      const url = rawUrl.replace(/[).,;]+$/, '');
      const key = comparisonNormalize(url.replace(/^https?:\/\//, '').replace(/^www\./, ''));
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      const label = linkLabel(key);
      const link: ParsedContactLink = label ? { label, url } : { url };
      links.push(link);
      refs.push(makeRef(text, line, resumeOriginalId, 'high'));
    }

    // Cidade/UF ou cidade/país (heurística conservadora).
    if (location === undefined) {
      const locMatch = findLocationInText(line.text);
      if (locMatch) {
        location = locMatch.value;
        refs.push(makeRef(text, line, resumeOriginalId, 'medium'));
      }
    }
  }

  const contact: ParsedContact = { links, refs };
  if (fullName !== undefined) contact.fullName = fullName;
  if (email !== undefined) contact.email = email;
  if (phone !== undefined) contact.phone = phone;
  if (location !== undefined) contact.location = location;

  return { contact, warnings };
}

function linkLabel(normalizedUrlKey: string): string | undefined {
  if (normalizedUrlKey.includes('linkedin.')) return 'LinkedIn';
  if (normalizedUrlKey.includes('github.')) return 'GitHub';
  if (normalizedUrlKey.includes('gitlab.')) return 'GitLab';
  if (
    normalizedUrlKey.includes('behance.') ||
    normalizedUrlKey.includes('dribbble.') ||
    normalizedUrlKey.includes('lattes.')
  ) {
    return 'Portfólio';
  }
  return undefined;
}
