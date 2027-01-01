/**
 * Extração determinística de requisitos de vaga — SPEC-core-matching §3.
 * Sem IA/LLM/rede. Mesma entrada + mesma taxonomia => mesma saída.
 */

import { createHash } from 'node:crypto';
import {
  findSkillsInText,
  getDefaultSkillsTaxonomy,
  normalizeForMatch,
} from './taxonomy/skills.js';
import type { SkillsTaxonomy } from './taxonomy/skills.js';
import type {
  Confidence,
  ExtractedRequirement,
  MatchWarning,
  RequirementCategory,
  RequirementLevel,
  RequirementOrigin,
} from './types.js';

/** Entrada mínima compatível com NormalizedJob (SPEC-automation §3) + id do job no DB. */
export interface ExtractionJobInput {
  /** Id do job (usado no id determinístico do requisito). */
  id: string;
  title: string;
  descriptionText: string;
  /** Seção de requisitos isolada, quando detectável pelo adaptador. */
  requirementsText?: string;
  location?: string;
  workMode?: string;
  seniorityLevel?: string;
}

export interface ExtractRequirementsOptions {
  /** Taxonomia de skills (default: taxonomia embarcada). */
  taxonomy?: SkillsTaxonomy;
}

export interface ExtractionResult {
  requirements: ExtractedRequirement[];
  /** Avisos não-fatais (ex.: MATCHING_NO_REQUIREMENTS — EX-3). */
  warnings: MatchWarning[];
  /** Senioridade detectada no título (informativa; §3.2). */
  seniorityLevel?: string;
}

interface SectionLine {
  text: string;
  origin: RequirementOrigin;
  level: RequirementLevel;
  /** Índice de linha dentro da origem (para evidência estável). */
  lineIndex: number;
}

interface RuleHit {
  category: RequirementCategory;
  text: string;
  canonicalValue?: string;
  level: RequirementLevel;
  isHardGate: boolean;
  confidence: Confidence;
  origin: RequirementOrigin;
  evidenceExcerpt: string;
  rule: string;
}

const REQUIRED_SECTION_RE =
  /\b(requisitos?|qualificac(?:oes|ões)|obrigat(?:orio|ório)|must\s+have|o\s+que\s+(?:voce|você)\s+precisa|exigencias|exigências)\b/i;
const PREFERRED_SECTION_RE =
  /\b(desejavel|desejável|diferencia(?:l|is)|nice\s+to\s+have|plus|bonus|sera\s+um\s+diferencial|será\s+um\s+diferencial)\b/i;
// Cabeçalhos que encerram uma seção de requisitos (não são requisitos em si).
const NEUTRAL_SECTION_RE =
  /\b(beneficios|benefícios|sobre\s+a\s+empresa|about\s+(?:us|the\s+company)|responsabilidades|activities|atividades|o\s+que\s+oferecemos|what\s+we\s+offer|local|location|salario|salário|remuneracao|remuneração)\b/i;

const BULLET_PREFIX_RE = /^\s*(?:[-*•●▪–—]|\d+[.)]|\([a-zA-Z0-9]+\))\s+/;
const HEADER_LIKE_RE = /^\s*#{0,3}\s*[^.!?]{2,80}:?\s*$/;

function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function makeRequirementId(jobId: string, text: string): string {
  const normalized = normalizeForMatch(text);
  return sha256Hex(`${jobId}|${normalized}`).slice(0, 16);
}

function cleanLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim();
}

function stripBullet(line: string): string {
  return line.replace(BULLET_PREFIX_RE, '').trim();
}

function isHeaderLike(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (BULLET_PREFIX_RE.test(t)) return false;
  if (/:$/.test(t)) return true;
  if (HEADER_LIKE_RE.test(t) && t.length <= 80) return true;
  return false;
}

function detectSectionLevel(line: string): RequirementLevel | 'neutral' | null {
  if (!isHeaderLike(line)) return null;
  if (REQUIRED_SECTION_RE.test(line)) return 'required';
  if (PREFERRED_SECTION_RE.test(line)) return 'preferred';
  if (NEUTRAL_SECTION_RE.test(line)) return 'neutral';
  return null;
}

function splitLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/g, ''));
}

function isMeaningfulLine(line: string): boolean {
  const t = stripBullet(line).trim();
  if (!t) return false;
  // Ignora linhas muito curtas/ruído.
  if (t.length < 2) return false;
  return true;
}

/**
 * Constrói linhas com origem/nível a partir de um bloco de texto.
 * R-SEC: cabeçalhos mudam o nível corrente.
 */
function collectSectionLines(
  text: string | undefined,
  originBase: RequirementOrigin,
  defaultLevel: RequirementLevel,
): SectionLine[] {
  if (!text) return [];
  const lines = splitLines(text);
  const out: SectionLine[] = [];
  let currentLevel: RequirementLevel | 'neutral' = defaultLevel;
  let sawSectionHeader = originBase === 'requirements_section';

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const section = detectSectionLevel(trimmed);
    if (section) {
      currentLevel = section;
      sawSectionHeader = true;
      // Se o header tem conteúdo após ":", processa o conteúdo como linha da seção.
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx >= 0 && colonIdx < trimmed.length - 1) {
        const rest = trimmed.slice(colonIdx + 1).trim();
        if (rest.length >= 3 && currentLevel !== 'neutral') {
          out.push({
            text: cleanLine(rest),
            origin:
              originBase === 'requirements_section' || sawSectionHeader
                ? 'requirements_section'
                : originBase,
            level: currentLevel,
            lineIndex: i,
          });
        }
      }
      continue;
    }

    // Fora de seção de requisitos e sem cabeçalho explícito, linhas no corpo são description.
    // Mas se o originBase já é requirements_section, mantemos.
    const origin: RequirementOrigin =
      originBase === 'requirements_section' || sawSectionHeader
        ? 'requirements_section'
        : originBase;

    // Se estamos numa seção neutral (benefícios etc), não extraímos requisitos.
    if (currentLevel === 'neutral') continue;

    if (!isMeaningfulLine(trimmed)) continue;

    out.push({
      text: cleanLine(trimmed),
      origin,
      level: currentLevel,
      lineIndex: i,
    });
  }
  return out;
}

function excerpt(line: string, max = 160): string {
  const t = cleanLine(stripBullet(line));
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

const SENIORITY_PATTERNS: Array<{ level: string; re: RegExp }> = [
  { level: 'intern', re: /\b(estagi(?:[aá]rio|[aá]ria|o)|est[áa]gio|intern(?:ship)?|trainee)\b/i },
  { level: 'junior', re: /\b(j[uú]nior|junior|jr\.?)\b/i },
  { level: 'mid', re: /\b(pleno|mid[\s-]?level|pl\b)\b/i },
  { level: 'senior', re: /\b(s[eê]nior|senior|sr\.?)\b/i },
  { level: 'lead', re: /\b(tech\s*lead|lead|lider|líder)\b/i },
  { level: 'staff', re: /\bstaff\b/i },
  { level: 'principal', re: /\bprincipal\b/i },
];

/** Detecta senioridade no título (informativo; §3.2). */
export function detectSeniorityLevel(title: string): string | undefined {
  for (const { level, re } of SENIORITY_PATTERNS) {
    if (re.test(title)) return level;
  }
  return undefined;
}

const YEARS_PATTERNS: Array<{ re: RegExp; group: number; rule: string }> = [
  {
    // "5+ anos de experiência", "3 anos de experiencia em X"
    re: /(\d+)\s*\+?\s*(?:anos?|years?)\s+(?:de\s+)?(?:experi[eê]ncia|experience)\b/i,
    group: 1,
    rule: 'R-YEARS:years_before_experience',
  },
  {
    // "experiência de 5 anos", "experience of 3+ years", "experiência mínima de 2 anos"
    re: /(?:experi[eê]ncia|experience)\s+(?:de\s+|com\s+|of\s+|:?\s*)(?:m[ií]nim[oa]\s+(?:de\s+)?)?(?:at\s+least\s+)?(\d+)\s*\+?\s*(?:anos?|years?)\b/i,
    group: 1,
    rule: 'R-YEARS:experience_before_years',
  },
  {
    // "mínimo de 5 anos" (common PT) — only when "experiência" appears somewhere in line
    re: /(?:m[ií]nim[oa]\s+de\s+|at\s+least\s+)(\d+)\s*\+?\s*(?:anos?|years?)\b/i,
    group: 1,
    rule: 'R-YEARS:min_years',
  },
];

function extractYears(line: SectionLine): RuleHit | null {
  const text = line.text;
  const hasExperienceWord = /(?:experi[eê]ncia|experience)/i.test(text);
  for (const p of YEARS_PATTERNS) {
    // The "min years" pattern is too loose without experience context.
    if (p.rule === 'R-YEARS:min_years' && !hasExperienceWord) continue;
    const m = p.re.exec(text);
    if (!m) continue;
    const rawNum = m[p.group];
    if (!rawNum) continue;
    const years = Number.parseInt(rawNum, 10);
    if (!Number.isFinite(years) || years < 0 || years > 60) continue;
    return {
      category: 'experience_years',
      text: cleanLine(stripBullet(text)),
      canonicalValue: String(years),
      level: line.level,
      isHardGate: false, // not listed as hardGate by spec (scored via dimension)
      confidence: 'high',
      origin: line.origin,
      evidenceExcerpt: excerpt(text),
      rule: p.rule,
    };
  }
  return null;
}

const EDUCATION_PATTERNS: Array<{ re: RegExp; canonical: string }> = [
  { re: /\b(doutorado|ph\.?\s*d|doctorate)\b/i, canonical: 'phd' },
  { re: /\b(mestrado|master'?s?\s+degree|master)\b/i, canonical: 'master' },
  { re: /\b(mba)\b/i, canonical: 'mba' },
  {
    re: /\b(p[oó]s[\s-]?gradua[cç][aã]o|post[\s-]?graduat(?:e|ion)|speciali[sz]ation)\b/i,
    canonical: 'postgraduate',
  },
  {
    re: /\b(bacharel(?:ado)?|gradua[cç][aã]o|licenciatura|tecn[oó]logo|superior\s+completo|ensino\s+superior|bachelor'?s?\s+degree|bachelor|college\s+degree|university\s+degree|degree)\b/i,
    canonical: 'bachelor',
  },
  {
    re: /\b(t[eé]cnico|technical\s+degree|ensino\s+m[eé]dio\s+t[eé]cnico)\b/i,
    canonical: 'technical',
  },
];

function extractEducation(line: SectionLine): RuleHit | null {
  const text = line.text;
  // Avoid matching "degree" in unrelated contexts like "360 degrees" — require education-ish context or known PT terms.
  const hasEducationContext =
    /\b(forma[cç][aã]o|escolaridade|curso|gradua|superior|bacharel|mestrado|doutorado|mba|t[eé]cnico|licenciatura|tecn[oó]logo|degree|education|diploma|phd|bachelor|master)\b/i.test(
      text,
    );
  if (!hasEducationContext) return null;

  for (const p of EDUCATION_PATTERNS) {
    if (p.re.test(text)) {
      return {
        category: 'education',
        text: cleanLine(stripBullet(text)),
        canonicalValue: p.canonical,
        level: line.level,
        isHardGate: line.level === 'required' && line.origin === 'requirements_section',
        confidence: 'high',
        origin: line.origin,
        evidenceExcerpt: excerpt(text),
        rule: 'R-EDU:degree_keyword',
      };
    }
  }
  return null;
}

interface LanguageDef {
  canonical: string;
  re: RegExp;
}

const LANGUAGE_DEFS: LanguageDef[] = [
  { canonical: 'english', re: /\b(ingl[eê]s|english)\b/i },
  { canonical: 'spanish', re: /\b(espanhol|spanish|castelhano)\b/i },
  { canonical: 'portuguese', re: /\b(portugu[eê]s|portuguese)\b/i },
  { canonical: 'french', re: /\b(franc[eê]s|french)\b/i },
  { canonical: 'german', re: /\b(alem[aã]o|german)\b/i },
  { canonical: 'italian', re: /\b(italiano|italian)\b/i },
  { canonical: 'mandarin', re: /\b(mandarim|mandarin|chinese|chin[eê]s)\b/i },
  { canonical: 'japanese', re: /\b(japon[eê]s|japanese)\b/i },
];

const PROFICIENCY_RE =
  /\b(fluente|fluent|avan[cç]ado|advanced|intermedi[aá]rio|intermediate|b[aá]sico|basic|nativo|native|proficient|proficiency)\b/i;

function extractLanguages(line: SectionLine): RuleHit[] {
  const text = line.text;
  const hasProficiency = PROFICIENCY_RE.test(text);
  const hasLanguageContext =
    hasProficiency ||
    /\b(idioma|language|l[ií]ngua)\b/i.test(text) ||
    line.origin === 'requirements_section';

  if (!hasLanguageContext) return [];

  const hits: RuleHit[] = [];
  for (const def of LANGUAGE_DEFS) {
    if (!def.re.test(text)) continue;
    // Avoid false positive: "português" alone in a generic PT description line (not in requirements section, no proficiency).
    if (def.canonical === 'portuguese' && !hasProficiency && line.origin !== 'requirements_section')
      continue;

    const proficiencyMatch = text.match(PROFICIENCY_RE);
    const canonicalValue = proficiencyMatch
      ? `${def.canonical}:${normalizeForMatch(proficiencyMatch[0])}`
      : def.canonical;
    const confidence: Confidence = hasProficiency ? 'high' : 'medium';
    // R-LANG: hardGate quando required; EX-1 aplicado em makeRequirement.
    const hardGate = line.level === 'required';
    hits.push({
      category: 'language',
      text: cleanLine(stripBullet(text)),
      canonicalValue,
      level: line.level,
      isHardGate: hardGate,
      confidence,
      origin: line.origin,
      evidenceExcerpt: excerpt(text),
      rule: hasProficiency ? 'R-LANG:language_with_proficiency' : 'R-LANG:language_in_context',
    });
  }
  return hits;
}

const CERT_PATTERNS: Array<{ re: RegExp; canonical: string; label: string }> = [
  {
    re: /\bAWS\s+(?:Certified\s+)?(?:Solutions\s+Architect|SAA|Developer|SysOps|Cloud\s+Practitioner)[^,;\n]*/i,
    canonical: 'aws',
    label: 'AWS',
  },
  { re: /\bAZ-\d{2,4}\b/i, canonical: 'azure', label: 'Azure' },
  {
    re: /\bMicrosoft\s+Certified\b[^,;\n]*/i,
    canonical: 'microsoft',
    label: 'Microsoft Certified',
  },
  {
    re: /\b(GCP|Google\s+Cloud\s+(?:Certified|Professional|Associate))\b[^,;\n]*/i,
    canonical: 'gcp',
    label: 'GCP',
  },
  { re: /\bPMP\b/i, canonical: 'pmp', label: 'PMP' },
  {
    re: /\b(PSM\s*[I1]|PSPO\s*[I1]|CSM|CSPO|Scrum\s+Master\s+Certified)\b/i,
    canonical: 'scrum',
    label: 'Scrum',
  },
  { re: /\bITIL\b(?:\s*v?\d)?/i, canonical: 'itil', label: 'ITIL' },
  {
    re: /\b(CISSP|CISM|CompTIA\s+Security\+)\b/i,
    canonical: 'security-cert',
    label: 'Security Cert',
  },
  { re: /\b(CCNA|CCNP)\b/i, canonical: 'cisco', label: 'Cisco' },
  { re: /\b(OCP|Oracle\s+Certified)\b[^,;\n]*/i, canonical: 'oracle', label: 'Oracle' },
  { re: /\b(CKA|CKAD|CKS)\b/i, canonical: 'kubernetes-cert', label: 'Kubernetes Cert' },
  {
    re: /\bTerraform\s+Associate\b/i,
    canonical: 'terraform-associate',
    label: 'Terraform Associate',
  },
  { re: /\b(CFA|CPA-?\s*(?:10|20))\b/i, canonical: 'finance-cert', label: 'Finance Cert' },
  { re: /\b(ISO\s*27001)\b/i, canonical: 'iso-27001', label: 'ISO 27001' },
];

const GENERIC_CERT_RE = /\b(certifica[cç][aã]o|certification|certificate|credencial|credential)\b/i;

function extractCertifications(line: SectionLine): RuleHit[] {
  const text = line.text;
  const hits: RuleHit[] = [];
  const seen = new Set<string>();

  for (const p of CERT_PATTERNS) {
    const m = p.re.exec(text);
    if (!m) continue;
    if (seen.has(p.canonical)) continue;
    seen.add(p.canonical);
    hits.push({
      category: 'certification',
      text: cleanLine(stripBullet(text)),
      canonicalValue: p.canonical,
      level: line.level,
      isHardGate: line.level === 'required',
      confidence: 'high',
      origin: line.origin,
      evidenceExcerpt: excerpt(text),
      rule: 'R-CERT:known_cert',
    });
  }

  // Generic cert mention (only if no known cert matched to avoid duplicates/noise).
  if (hits.length === 0 && GENERIC_CERT_RE.test(text)) {
    hits.push({
      category: 'certification',
      text: cleanLine(stripBullet(text)),
      canonicalValue: undefined,
      level: line.level,
      isHardGate: line.level === 'required',
      confidence: 'medium',
      origin: line.origin,
      evidenceExcerpt: excerpt(text),
      rule: 'R-CERT:generic_cert_keyword',
    });
  }

  return hits;
}

const AUTH_RE =
  /\b(autoriza[cç][aã]o\s+de\s+trabalho|work\s+authorization|work\s+permit|eleg[ií]vel\s+para\s+trabalhar|eligible\s+to\s+work|autorizad[oa]\s+a\s+trabalhar|right\s+to\s+work|visto\s+de\s+trabalho)\b/i;

function extractAuthorization(line: SectionLine): RuleHit | null {
  const text = line.text;
  if (!AUTH_RE.test(text)) return null;
  return {
    category: 'authorization',
    text: cleanLine(stripBullet(text)),
    canonicalValue: 'work_authorization',
    level: line.level,
    isHardGate: true,
    confidence: 'high',
    origin: line.origin,
    evidenceExcerpt: excerpt(text),
    rule: 'R-AUTH:work_authorization',
  };
}

const WORK_MODE_PATTERNS: Array<{ re: RegExp; canonical: string }> = [
  { re: /\b(remoto|remote|home\s*office|trabalho\s+remoto|100%\s*remoto)\b/i, canonical: 'remote' },
  { re: /\b(h[ií]brido|hybrid)\b/i, canonical: 'hybrid' },
  {
    re: /\b(presencial|on[\s-]?site|in[\s-]?office|trabalho\s+presencial)\b/i,
    canonical: 'onsite',
  },
];

const LOCATION_CONSTRAINT_RE =
  /\b(presencial\s+em|h[ií]brido\s+em|baseado\s+em|residir\s+em|morar\s+em|localizado\s+em|located\s+in|based\s+in|onsite\s+in|on-site\s+in)\b/i;

function extractLocationOrWorkMode(line: SectionLine): RuleHit | null {
  const text = line.text;

  // Location constraint (explicit "em <lugar>") => location
  if (LOCATION_CONSTRAINT_RE.test(text)) {
    const mode = WORK_MODE_PATTERNS.find((p) => p.re.test(text));
    return {
      category: 'location',
      text: cleanLine(stripBullet(text)),
      canonicalValue: mode ? mode.canonical : undefined,
      level: line.level,
      isHardGate: line.level === 'required' && line.origin === 'requirements_section',
      confidence: 'high',
      origin: line.origin,
      evidenceExcerpt: excerpt(text),
      rule: 'R-LOC:location_constraint',
    };
  }

  // Pure work mode mention
  for (const p of WORK_MODE_PATTERNS) {
    if (p.re.test(text)) {
      // Only emit when it looks like a requirement/constraint (not just "we offer remote work" in benefits which is filtered)
      // If it's in description and not in requirements section, be conservative: only emit for explicit constraints.
      const isConstraint =
        line.origin === 'requirements_section' ||
        /\b(modelo|modalidade|regime|formato|trabalho)\b/i.test(text) ||
        /\b(must|required|obrigat)\b/i.test(text);
      if (!isConstraint) return null;
      return {
        category: 'work_mode',
        text: cleanLine(stripBullet(text)),
        canonicalValue: p.canonical,
        level: line.level,
        isHardGate: false,
        confidence: line.origin === 'requirements_section' ? 'high' : 'medium',
        origin: line.origin,
        evidenceExcerpt: excerpt(text),
        rule: 'R-WORK_MODE:work_mode_keyword',
      };
    }
  }

  return null;
}

function shouldSkipAsOther(text: string): boolean {
  const t = stripBullet(text).trim();
  if (t.length < 8) return true;
  // Skip lines that are just a URL/email/number
  if (/^https?:\/\//i.test(t)) return true;
  if (/^[\W\d]+$/.test(t)) return true;
  // Skip likely section leftovers (explicit header marker)
  if (/:\s*$/.test(t)) return true;
  if (/^#{1,6}\s+/.test(t)) return true;
  return false;
}

function makeRequirement(hit: RuleHit, jobId: string): ExtractedRequirement {
  const confidence = hit.confidence;
  // EX-1: requisitos de confidence='low' NÃO geram hardGate.
  const isHardGate = confidence === 'low' ? false : hit.isHardGate;
  return {
    id: makeRequirementId(jobId, hit.text),
    category: hit.category,
    text: hit.text,
    ...(hit.canonicalValue ? { canonicalValue: hit.canonicalValue } : {}),
    level: hit.level,
    isHardGate,
    confidence,
    origin: hit.origin,
    evidence: {
      excerpt: hit.evidenceExcerpt,
      rule: hit.rule,
    },
  };
}

function pushUnique(
  out: ExtractedRequirement[],
  seen: Set<string>,
  req: ExtractedRequirement,
): void {
  // Dedupe by id (deterministic from jobId + normalized text). Also guard by category+canonical.
  const key = `${req.id}|${req.category}|${req.canonicalValue ?? ''}`;
  if (seen.has(key)) return;

  const idKey = `id:${req.id}`;
  if (seen.has(idKey)) {
    // Same normalized text produced a different requirement (ex.: mesma string casou 2 categorias).
    // Desambigua de forma determinística incluindo categoria/canonical no hash.
    const disambiguated = sha256Hex(`${req.id}|${req.category}|${req.canonicalValue ?? ''}`).slice(
      0,
      16,
    );
    const next = { ...req, id: disambiguated };
    const disKey = `${next.id}|${next.category}|${next.canonicalValue ?? ''}`;
    const disIdKey = `id:${next.id}`;
    if (seen.has(disKey) || seen.has(disIdKey)) return;
    seen.add(disKey);
    seen.add(disIdKey);
    out.push(next);
    return;
  }

  seen.add(key);
  seen.add(idKey);
  out.push(req);
}

function collectSkillHits(
  text: string,
  origin: RequirementOrigin,
  level: RequirementLevel,
  taxonomy: SkillsTaxonomy,
): RuleHit[] {
  const matches = findSkillsInText(text, taxonomy);
  return matches.map((m) => ({
    category: 'skill' as const,
    text: cleanLine(stripBullet(text)),
    canonicalValue: m.entry.canonical,
    level,
    isHardGate: level === 'required' && m.entry.blockerIfRequired === true,
    confidence: 'high' as const,
    origin,
    evidenceExcerpt: excerpt(text),
    rule: `R-SKILL:${m.matchedBy}:${m.matchedToken}`,
  }));
}

function ruleCategoryPresent(hits: RuleHit[], category: RequirementCategory): boolean {
  return hits.some((h) => h.category === category);
}

/**
 * Extrai requisitos determinísticos de uma vaga.
 * - R-SKILL: taxonomia no título/seção de requisitos.
 * - R-YEARS, R-EDU, R-LANG, R-CERT, R-AUTH, R-LOC/R-WORK_MODE: regras textuais.
 * - R-DEF: fallback para linha required sem categoria (confidence low, sem hardGate).
 * - EX-1: confidence low não gera hardGate.
 * - EX-2: text é trecho literal (limpo) do anúncio.
 * - EX-3: zero requisitos => warning MATCHING_NO_REQUIREMENTS.
 */
export function extractRequirements(
  job: ExtractionJobInput,
  options?: ExtractRequirementsOptions,
): ExtractionResult {
  const taxonomy = options?.taxonomy ?? getDefaultSkillsTaxonomy();
  const warnings: MatchWarning[] = [];
  const requirements: ExtractedRequirement[] = [];
  const seen = new Set<string>();

  const title = (job.title ?? '').trim();
  const descriptionText = job.descriptionText ?? '';
  const requirementsText = job.requirementsText;

  // Title lines: only used for skill scan and seniority; not R-DEF.
  const titleLines: SectionLine[] = title
    ? [{ text: title, origin: 'title', level: 'required', lineIndex: 0 }]
    : [];

  // Requirements section (explicit) defaults to required.
  const reqLines = collectSectionLines(requirementsText, 'requirements_section', 'required');
  // Description lines carry section detection (R-SEC).
  const descLines = collectSectionLines(descriptionText, 'description', 'required');

  // Avoid reprocessing requirementsText if it is already included verbatim in descriptionText.
  // (common case: requirementsText is a slice; we still prefer its explicit origin when provided)
  const allBodyLines = [...reqLines, ...descLines];

  // R-SKILL: scan title + requirements section lines (per spec §3.1 R-SKILL).
  const hasExplicitReqSection =
    reqLines.length > 0 || descLines.some((l) => l.origin === 'requirements_section');
  const skillScanLines: SectionLine[] = [
    ...titleLines,
    ...reqLines,
    // Also scan description lines that are inside a detected requirements section.
    ...descLines.filter((l) => l.origin === 'requirements_section'),
    // Fallback pragmático: sem seção explícita, varre descrição inteira (ainda determinístico).
    ...(hasExplicitReqSection ? [] : descLines),
  ];
  // Dedupe skill scan: uma entrada por skill canônica (mantém primeira ocorrência; ordem estável).
  const seenSkillOnLine = new Set<string>();
  const seenSkillCanonical = new Set<string>();
  for (const line of skillScanLines) {
    const hits = collectSkillHits(line.text, line.origin, line.level, taxonomy);
    for (const hit of hits) {
      const canonical = hit.canonicalValue ?? '';
      if (seenSkillCanonical.has(canonical)) continue;
      const lineKey = `${canonical}|${normalizeForMatch(line.text)}|${hit.origin}`;
      if (seenSkillOnLine.has(lineKey)) continue;
      seenSkillOnLine.add(lineKey);
      seenSkillCanonical.add(canonical);
      pushUnique(requirements, seen, makeRequirement(hit, job.id));
    }
  }

  // Other rules over body lines (and title for years/lang? title rarely has them, but safe).
  const ruleLines: SectionLine[] = [...titleLines, ...allBodyLines];
  // Track which lines produced any non-skill categorized hit (for R-DEF).
  const lineProducedCategory = new Map<string, boolean>();

  for (const line of ruleLines) {
    const lineKey = `${line.origin}:${line.lineIndex}:${normalizeForMatch(line.text)}`;
    const hits: RuleHit[] = [];

    const years = extractYears(line);
    if (years) hits.push(years);

    const edu = extractEducation(line);
    if (edu) hits.push(edu);

    const langs = extractLanguages(line);
    hits.push(...langs);

    const certs = extractCertifications(line);
    hits.push(...certs);

    const auth = extractAuthorization(line);
    if (auth) hits.push(auth);

    const loc = extractLocationOrWorkMode(line);
    if (loc) hits.push(loc);

    if (hits.length > 0) {
      lineProducedCategory.set(lineKey, true);
      for (const hit of hits) {
        pushUnique(requirements, seen, makeRequirement(hit, job.id));
      }
    } else if (!lineProducedCategory.has(lineKey)) {
      lineProducedCategory.set(lineKey, false);
    }
  }

  // R-DEF: fallback for required-section lines with no category and no skill match.
  // Only for explicit requirements section lines (not generic description) to avoid noise.
  const defCandidateLines = [
    ...reqLines,
    ...descLines.filter((l) => l.origin === 'requirements_section'),
  ];
  for (const line of defCandidateLines) {
    if (line.level !== 'required') continue;
    if (line.origin !== 'requirements_section') continue;
    const lineKey = `${line.origin}:${line.lineIndex}:${normalizeForMatch(line.text)}`;
    if (lineProducedCategory.get(lineKey)) continue;
    // Also skip if a skill was found on this exact line text.
    const hasSkill = findSkillsInText(line.text, taxonomy).length > 0;
    if (hasSkill) continue;
    // Skip if any other rule matched by checking the emitted requirements evidence excerpt/text.
    const normalizedLine = normalizeForMatch(stripBullet(line.text));
    const alreadyCovered = requirements.some(
      (r) =>
        normalizeForMatch(r.text) === normalizedLine ||
        normalizeForMatch(r.evidence.excerpt) === normalizeForMatch(excerpt(line.text)),
    );
    if (alreadyCovered) continue;
    if (shouldSkipAsOther(line.text)) continue;

    const hit: RuleHit = {
      category: 'other',
      text: cleanLine(stripBullet(line.text)),
      level: 'required',
      isHardGate: false, // EX-1/low confidence will also enforce
      confidence: 'low',
      origin: line.origin,
      evidenceExcerpt: excerpt(line.text),
      rule: 'R-DEF:fallback_unclassified_required',
    };
    pushUnique(requirements, seen, makeRequirement(hit, job.id));
  }

  // Sinal estruturado: workMode/location do job (quando não extraído do texto).
  const hasWorkModeReq = requirements.some(
    (r) => r.category === 'work_mode' || r.category === 'location',
  );
  const jobWorkMode = (job.workMode ?? '').toString().trim().toLowerCase();
  if (!hasWorkModeReq && jobWorkMode && jobWorkMode !== 'unknown') {
    const wmMap: Record<string, string> = { remote: 'remote', hybrid: 'hybrid', onsite: 'onsite' };
    const canonical = wmMap[jobWorkMode];
    if (canonical) {
      pushUnique(
        requirements,
        seen,
        makeRequirement(
          {
            category: 'work_mode',
            text: `Modalidade: ${canonical}`,
            canonicalValue: canonical,
            level: 'required',
            isHardGate: false,
            confidence: 'medium',
            origin: 'description',
            evidenceExcerpt: `job.workMode=${canonical}`,
            rule: 'R-WORK_MODE:job_field',
          },
          job.id,
        ),
      );
    }
  }
  const jobLocation = (job.location ?? '').toString().trim();
  if (jobLocation && !requirements.some((r) => r.category === 'location')) {
    pushUnique(
      requirements,
      seen,
      makeRequirement(
        {
          category: 'location',
          text: `Local: ${jobLocation}`,
          canonicalValue: normalizeForMatch(jobLocation),
          level: 'required',
          isHardGate: false,
          confidence: 'medium',
          origin: 'description',
          evidenceExcerpt: `job.location=${jobLocation}`,
          rule: 'R-LOC:job_field',
        },
        job.id,
      ),
    );
  }

  // EX-3: zero requisitos => warning.
  if (requirements.length === 0) {
    warnings.push({
      code: 'MATCHING_NO_REQUIREMENTS',
      message: 'Nenhum requisito foi extraído da vaga; resultado exige revisão humana.',
    });
  }

  const seniorityLevel = detectSeniorityLevel(title) ?? job.seniorityLevel;

  return {
    requirements,
    warnings,
    ...(seniorityLevel ? { seniorityLevel } : {}),
  };
}
