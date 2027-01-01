/**
 * IntegrityCheck anti-invenção (T-0017 PR-4, SPEC-core-resume §5 / IC-1).
 * - Determinístico, sem IO além de extração (injetável), sem IA/LLM.
 * - Compara renderizado (DOCX/PDF -> texto) contra projeção esperada derivada
 *   do profile canônico + plano (mesma lógica do renderer).
 * - Nunca inventa/autoriza substituição: comparação textual por N-5 literal.
 */
import { AppError, ErrorCode, ResumeSection } from '@autojob/shared';
import type {
  IntegrityCheck,
  IntegrityViolation,
  IntegrityViolationCode,
  TailoringPlan,
  TemplateDescriptor,
} from '@autojob/shared';
import { extractDocxText as defaultExtractDocxText } from '../extractDocx.js';
import { extractPdfText as defaultExtractPdfText } from '../extractPdf.js';
import { normalizeExtractedText } from '../normalize.js';
import { comparisonNormalize } from '../parser/comparison.js';
import { computePlanHash } from '../tailoring/hash.js';
import { assertNoOrphanOperationIds } from '../tailoring/plan.js';
import type { CanonicalProfileSnapshot } from '../tailoring/types.js';
import { resolveRenderedContent } from '../render/renderDocx.js';
import type { RenderedResumeContent } from '../template/types.js';

export interface CheckIntegrityInput {
  tailoredResumeId: string;
  plan: TailoringPlan;
  profile: CanonicalProfileSnapshot;
  rendered: { format: 'docx' | 'pdf'; buffer: Buffer };
  template: TemplateDescriptor;
  checkerVersion: string;
  checkedAt: string;
  extractors?: {
    extractDocxText?: typeof defaultExtractDocxText;
    extractPdfText?: typeof defaultExtractPdfText;
  };
}

interface Collected {
  violations: IntegrityViolation[];
}

function push(
  c: Collected,
  code: IntegrityViolationCode,
  message: string,
  extra?: Partial<IntegrityViolation>,
): void {
  c.violations.push({ code, message, ...extra });
}

function normText(value: string | undefined | null): string {
  if (typeof value !== 'string') return '';
  return normalizeExtractedText(value);
}

function containsLiteral(haystack: string, needle: string): boolean {
  const n = normText(needle);
  if (!n) return true;
  return haystack.includes(n);
}

function containsLiteralCmp(haystackCmp: string, needle: string): boolean {
  const n = comparisonNormalize(needle);
  if (!n) return true;
  return haystackCmp.includes(n);
}

function expectedLabels(): Set<string> {
  // Labels fixos do template classic (não são conteúdo factual).
  return new Set(
    [
      'resumo',
      'habilidades',
      'experiencia',
      'experiência',
      'formacao',
      'formação',
      'certificacoes',
      'certificações',
      'idiomas',
      'projetos',
      'atual',
    ].map((s) => comparisonNormalize(s)),
  );
}

function asSetNormalized(values: Array<string | undefined | null>): Set<string> {
  const out = new Set<string>();
  for (const v of values) {
    const n = normText(v);
    if (n) out.add(n);
  }
  return out;
}

function allCanonicalSkillNames(profile: CanonicalProfileSnapshot): Set<string> {
  const out = new Set<string>();
  for (const s of profile.skills ?? []) {
    for (const v of [s.name, s.nameNormalized, s.canonicalName]) {
      const n = normText(v);
      if (n) out.add(n);
    }
  }
  return out;
}

function allCanonicalSkillNamesCmp(profile: CanonicalProfileSnapshot): Set<string> {
  const out = new Set<string>();
  for (const s of profile.skills ?? []) {
    for (const v of [s.name, s.nameNormalized, s.canonicalName]) {
      const n = comparisonNormalize(v ?? '');
      if (n) out.add(n);
    }
  }
  return out;
}

function allCanonicalCertNames(profile: CanonicalProfileSnapshot): Set<string> {
  const out = new Set<string>();
  for (const c of profile.certifications ?? []) {
    const n = normText(c.name);
    if (n) out.add(n);
  }
  return out;
}

function allCanonicalCertNamesCmp(profile: CanonicalProfileSnapshot): Set<string> {
  const out = new Set<string>();
  for (const c of profile.certifications ?? []) {
    const n = comparisonNormalize(c.name ?? '');
    if (n) out.add(n);
  }
  return out;
}

function allCanonicalLanguageNames(profile: CanonicalProfileSnapshot): Set<string> {
  const out = new Set<string>();
  for (const l of profile.languages ?? []) {
    for (const v of [l.language, l.languageNormalized]) {
      const n = normText(v);
      if (n) out.add(n);
    }
  }
  return out;
}

function allCanonicalLanguageNamesCmp(profile: CanonicalProfileSnapshot): Set<string> {
  const out = new Set<string>();
  for (const l of profile.languages ?? []) {
    for (const v of [l.language, l.languageNormalized]) {
      const n = comparisonNormalize(v ?? '');
      if (n) out.add(n);
    }
  }
  return out;
}

function expectedSkillNames(content: RenderedResumeContent): Set<string> {
  return asSetNormalized(content.skills.map((s) => s.name));
}
function expectedCertNames(content: RenderedResumeContent): Set<string> {
  return asSetNormalized(content.certifications.map((c) => c.name));
}
function expectedLanguageNames(content: RenderedResumeContent): Set<string> {
  return asSetNormalized(content.languages.map((l) => l.language));
}

function isDateLikeField(field: string): boolean {
  return field === 'dateLabel' || field.endsWith('Date') || field.endsWith('At');
}

function checkField(
  c: Collected,
  haystack: string,
  codeOnMismatch: IntegrityViolationCode,
  message: string,
  path: string,
  expected: string | undefined,
): void {
  if (!expected) return;
  if (containsLiteral(haystack, expected)) return;
  push(c, codeOnMismatch, message, { path, expected });
}

function checkRenderedContent(
  c: Collected,
  content: RenderedResumeContent,
  haystack: string,
): void {
  // Contact
  if (content.contact) {
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Nome do contato divergente no documento renderizado.',
      'contact.fullName',
      content.contact.fullName,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Email do contato divergente no documento renderizado.',
      'contact.email',
      content.contact.email,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Telefone do contato divergente no documento renderizado.',
      'contact.phone',
      content.contact.phone,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Localização do contato divergente no documento renderizado.',
      'contact.location',
      content.contact.location,
    );
    for (let i = 0; i < content.contact.links.length; i++) {
      const link = content.contact.links[i];
      // O template classic renderiza apenas a URL do link (label não é exibida).
      // Verificamos a URL (fato canônico renderizado) para evitar falso positivo.
      if (link?.url) {
        checkField(
          c,
          haystack,
          'TEXT_ALTERED',
          'URL de link do contato divergente no documento renderizado.',
          `contact.links[${i}].url`,
          link.url,
        );
      }
    }
  }

  // Summary
  if (content.summary?.text) {
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Resumo divergente no documento renderizado.',
      'summary.text',
      content.summary.text,
    );
  }

  // Skills
  for (let i = 0; i < content.skills.length; i++) {
    const s = content.skills[i];
    if (!s) continue;
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Skill selecionada ausente/alterada no documento renderizado.',
      `skills[${i}].name`,
      s.name,
    );
  }

  // Experiences
  for (let i = 0; i < content.experiences.length; i++) {
    const e = content.experiences[i];
    if (!e) continue;
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Empresa da experiência divergente no documento renderizado.',
      `experiences[${i}].company`,
      e.company,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Cargo da experiência divergente no documento renderizado.',
      `experiences[${i}].role`,
      e.role,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Local da experiência divergente no documento renderizado.',
      `experiences[${i}].location`,
      e.location,
    );
    if (e.dateLabel) {
      checkField(
        c,
        haystack,
        'DATE_MISMATCH',
        'Data da experiência divergente no documento renderizado.',
        `experiences[${i}].dateLabel`,
        e.dateLabel,
      );
    }
    for (let j = 0; j < e.bullets.length; j++) {
      checkField(
        c,
        haystack,
        'TEXT_ALTERED',
        'Bullet da experiência divergente/ausente no documento renderizado.',
        `experiences[${i}].bullets[${j}]`,
        e.bullets[j],
      );
    }
  }

  // Educations
  for (let i = 0; i < content.educations.length; i++) {
    const e = content.educations[i];
    if (!e) continue;
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Instituição da formação divergente no documento renderizado.',
      `educations[${i}].institution`,
      e.institution,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Grau da formação divergente no documento renderizado.',
      `educations[${i}].degree`,
      e.degree,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Área da formação divergente no documento renderizado.',
      `educations[${i}].fieldOfStudy`,
      e.fieldOfStudy,
    );
    if (e.dateLabel) {
      checkField(
        c,
        haystack,
        'DATE_MISMATCH',
        'Data da formação divergente no documento renderizado.',
        `educations[${i}].dateLabel`,
        e.dateLabel,
      );
    }
  }

  // Certifications
  for (let i = 0; i < content.certifications.length; i++) {
    const cert = content.certifications[i];
    if (!cert) continue;
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Certificação selecionada ausente/alterada no documento renderizado.',
      `certifications[${i}].name`,
      cert.name,
    );
    // issuer/credentialId: se presentes devem aparecer
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Emissor da certificação divergente no documento renderizado.',
      `certifications[${i}].issuer`,
      cert.issuer,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'ID de credencial divergente no documento renderizado.',
      `certifications[${i}].credentialId`,
      cert.credentialId,
    );
    if (cert.dateLabel) {
      checkField(
        c,
        haystack,
        'DATE_MISMATCH',
        'Data da certificação divergente no documento renderizado.',
        `certifications[${i}].dateLabel`,
        cert.dateLabel,
      );
    }
  }

  // Languages
  for (let i = 0; i < content.languages.length; i++) {
    const l = content.languages[i];
    if (!l) continue;
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Idioma selecionado ausente/alterado no documento renderizado.',
      `languages[${i}].language`,
      l.language,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Proficiência de idioma divergente no documento renderizado.',
      `languages[${i}].proficiency`,
      l.proficiency,
    );
  }

  // Projects
  for (let i = 0; i < content.projects.length; i++) {
    const p = content.projects[i];
    if (!p) continue;
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Nome do projeto divergente no documento renderizado.',
      `projects[${i}].name`,
      p.name,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'Descrição do projeto divergente no documento renderizado.',
      `projects[${i}].description`,
      p.description,
    );
    checkField(
      c,
      haystack,
      'TEXT_ALTERED',
      'URL do projeto divergente no documento renderizado.',
      `projects[${i}].url`,
      p.url,
    );
    if (p.dateLabel) {
      checkField(
        c,
        haystack,
        'DATE_MISMATCH',
        'Data do projeto divergente no documento renderizado.',
        `projects[${i}].dateLabel`,
        p.dateLabel,
      );
    }
    for (let j = 0; j < (p.skillsMentioned ?? []).length; j++) {
      checkField(
        c,
        haystack,
        'TEXT_ALTERED',
        'Skill mencionada no projeto divergente no documento renderizado.',
        `projects[${i}].skillsMentioned[${j}]`,
        p.skillsMentioned[j],
      );
    }
  }
}

function stripHighlightSuffix(line: string): string {
  return line.replace(/\s*\(destaque\)\s*$/i, '').trim();
}

function looksLikeStandaloneSkillLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed) return false;
  if (trimmed.length > 80) return false;
  // evita linhas de contato/links/experiência
  if (/[|@]/.test(trimmed)) return false;
  if (/https?:\/\//i.test(trimmed)) return false;
  if (/[-–—]\s+/.test(trimmed)) return false; // "Role — Company", "date - date"
  if (/^\d/.test(trimmed)) return false;
  // "Name (destaque)" é forte sinal
  if (/\(destaque\)\s*$/i.test(trimmed)) return true;
  // linha curta de uma palavra/duas sem pontuação final longa
  if (/[.:;]/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 5;
}

function looksLikeCertLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed) return false;
  if (trimmed.length > 160) return false;
  // cert render: "Name — Issuer (date) (destaque?)" ou "Name (destaque?)"
  // Heurística: contém " — " com issuer/date ou é curta com destaque.
  if (/\(destaque\)\s*$/i.test(trimmed) && !/[|@]/.test(trimmed) && !/https?:\/\//i.test(trimmed))
    return true;
  return false;
}

function collectExpectedRenderedStrings(content: RenderedResumeContent): Set<string> {
  const out = new Set<string>();
  const add = (v: string | undefined | null) => {
    const n = normText(v);
    if (n) out.add(n);
  };
  add(content.contact?.fullName);
  add(content.contact?.email);
  add(content.contact?.phone);
  add(content.contact?.location);
  for (const l of content.contact?.links ?? []) {
    add(l.label);
    add(l.url);
  }
  add(content.summary?.text);
  for (const s of content.skills) add(s.name);
  for (const e of content.experiences) {
    add(e.company);
    add(e.role);
    add(e.location);
    add(e.dateLabel);
    for (const b of e.bullets ?? []) add(b);
  }
  for (const e of content.educations) {
    add(e.institution);
    add(e.degree);
    add(e.fieldOfStudy);
    add(e.dateLabel);
  }
  for (const c of content.certifications) {
    add(c.name);
    add(c.issuer);
    add(c.dateLabel);
    add(c.credentialId);
  }
  for (const l of content.languages) {
    add(l.language);
    add(l.proficiency);
  }
  for (const p of content.projects) {
    add(p.name);
    add(p.description);
    add(p.url);
    add(p.dateLabel);
    for (const s of p.skillsMentioned ?? []) add(s);
  }
  return out;
}

function joinNonEmpty(parts: Array<string | undefined | null>, sep: string): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).join(sep);
}

function stripBulletPrefix(line: string): string {
  // mammoth extractRawText pode ocasionalmente preservar marcadores; normaliza defensivamente.
  return line.replace(/^\s*(?:[-•·*◦▪●○‣⁃]|\u2013|\u2014)\s+/, '').trim();
}

/**
 * Constrói o conjunto de linhas normalizadas (N-5) que o template classic emite.
 * Usado para defesa estrutural anti-invenção: qualquer linha factual extra
 * (bullet/parágrafo) que não seja explicada por esta projeção é violação.
 * NÃO inventa conteúdo: apenas recompõe as mesmas strings do renderer.
 */
function buildExpectedRenderedLineSet(content: RenderedResumeContent): Set<string> {
  const out = new Set<string>();
  const add = (v: string | undefined | null) => {
    const n = normText(v);
    if (n) out.add(n);
  };
  const addComposed = (parts: Array<string | undefined | null>, sep: string) => {
    const line = joinNonEmpty(parts, sep);
    add(line);
  };

  if (content.contact) {
    add(content.contact.fullName);
    const contactParts = [
      content.contact.email,
      content.contact.phone,
      content.contact.location,
      ...(content.contact.links ?? []).map((l) => l.url),
    ];
    addComposed(contactParts, ' | ');
    // também aceita átomos individuais (defensivo contra extração que separa)
    add(content.contact.email);
    add(content.contact.phone);
    add(content.contact.location);
    for (const l of content.contact.links ?? []) {
      add(l.url);
      add(l.label);
    }
  }

  if (content.summary?.text) {
    // summary pode ser multiline no texto; aceita bloco inteiro e linhas individuais
    add(content.summary.text);
    for (const line of content.summary.text.split('\n')) add(line);
  }

  if (content.skills.length > 0) {
    add(content.skills.map((s) => s.name).join(', '));
    for (const s of content.skills) add(s.name);
  }

  for (const exp of content.experiences) {
    addComposed([exp.role, exp.company], ' — ');
    addComposed([exp.location, exp.dateLabel], ' | ');
    add(exp.company);
    add(exp.role);
    add(exp.location);
    add(exp.dateLabel);
    for (const b of exp.bullets ?? []) add(b);
  }

  for (const edu of content.educations) {
    const title = joinNonEmpty([edu.degree, edu.fieldOfStudy], ' em ');
    add(joinNonEmpty([title || undefined, edu.institution], ' — ') || edu.institution);
    add(edu.institution);
    add(edu.degree);
    add(edu.fieldOfStudy);
    add(title || undefined);
    add(edu.dateLabel);
  }

  for (const cert of content.certifications) {
    addComposed(
      [
        cert.name,
        cert.issuer,
        cert.dateLabel,
        cert.credentialId ? `ID: ${cert.credentialId}` : undefined,
      ],
      ' — ',
    );
    add(cert.name);
    add(cert.issuer);
    add(cert.dateLabel);
    add(cert.credentialId);
  }

  for (const lang of content.languages) {
    addComposed([lang.language, lang.proficiency], ' — ');
    add(lang.language);
    add(lang.proficiency);
  }

  for (const project of content.projects) {
    addComposed([project.name, project.dateLabel], ' — ');
    add(project.name);
    add(project.description);
    add(project.url);
    add(project.dateLabel);
    for (const s of project.skillsMentioned ?? []) add(s);
    const meta = joinNonEmpty(
      [
        project.url,
        project.skillsMentioned.length > 0
          ? `Skills: ${project.skillsMentioned.join(', ')}`
          : undefined,
      ],
      ' | ',
    );
    add(meta);
    if (project.skillsMentioned.length > 0) {
      add(`Skills: ${project.skillsMentioned.join(', ')}`);
    }
  }

  return out;
}

function isExplainedLine(
  rawLine: string,
  expectedNormLines: Set<string>,
  expectedNormLinesCmp: Set<string>,
  expectedAtomCmp: Set<string>,
): boolean {
  const stripped = stripBulletPrefix(rawLine);
  const norm = normText(stripped);
  if (!norm) return true;

  const cmp = comparisonNormalize(stripped);
  if (!cmp) return true;

  // Label de seção do template
  if (expectedLabels().has(cmp)) return true;

  // Match exato com linha/forma esperada
  if (expectedNormLines.has(norm)) return true;
  if (expectedNormLinesCmp.has(cmp)) return true;

  // Match exato com átomo esperado
  if (expectedAtomCmp.has(cmp)) return true;

  // Algumas extrações podem manter o bullet marker original; tenta também a linha crua normalizada
  const normRaw = normText(rawLine);
  const cmpRaw = comparisonNormalize(rawLine);
  if (normRaw && expectedNormLines.has(normRaw)) return true;
  if (cmpRaw && expectedNormLinesCmp.has(cmpRaw)) return true;
  if (cmpRaw && expectedAtomCmp.has(cmpRaw)) return true;

  // Linha de contato pode ser extraída com separadores ligeiramente diferentes;
  // aceita se cada parte separada por '|' bate com átomo esperado ou é vazia.
  if (stripped.includes('|')) {
    const parts = stripped
      .split('|')
      .map((p) => normText(p))
      .filter(Boolean);
    if (
      parts.length > 0 &&
      parts.every((p) => {
        const pc = comparisonNormalize(p);
        return expectedAtomCmp.has(pc) || expectedNormLinesCmp.has(pc);
      })
    ) {
      return true;
    }
  }

  // Linha de skills pode ser extraída com vírgulas; aceita se todas as partes são skills esperadas.
  if (stripped.includes(',')) {
    const parts = stripped
      .split(',')
      .map((p) => normText(stripHighlightSuffix(p)))
      .filter(Boolean);
    if (
      parts.length > 0 &&
      parts.every((p) => {
        const pc = comparisonNormalize(p);
        return expectedAtomCmp.has(pc) || expectedNormLinesCmp.has(pc);
      })
    ) {
      return true;
    }
  }

  return false;
}

function detectUnexpectedExtraContent(
  c: Collected,
  content: RenderedResumeContent,
  extractedLines: string[],
): void {
  const expectedNormLines = buildExpectedRenderedLineSet(content);
  const expectedNormLinesCmp = new Set<string>();
  for (const v of expectedNormLines) {
    const cmp = comparisonNormalize(v);
    if (cmp) expectedNormLinesCmp.add(cmp);
  }
  const expectedAtomCmp = new Set<string>();
  for (const v of collectExpectedRenderedStrings(content)) {
    const cmp = comparisonNormalize(v);
    if (cmp) expectedAtomCmp.add(cmp);
  }

  // Contagem/assinatura de bullets por experiência (defesa estrutural explícita).
  const expectedBulletCounts = new Map<string, number>();
  for (const exp of content.experiences) {
    for (const b of exp.bullets ?? []) {
      const cmp = comparisonNormalize(b);
      if (!cmp) continue;
      expectedBulletCounts.set(cmp, (expectedBulletCounts.get(cmp) ?? 0) + 1);
    }
  }
  const seenBulletCounts = new Map<string, number>();
  for (const rawLine of extractedLines) {
    const normLine = normText(stripBulletPrefix(rawLine));
    const cmp = comparisonNormalize(normLine);
    if (!cmp) continue;
    if (expectedBulletCounts.has(cmp)) {
      seenBulletCounts.set(cmp, (seenBulletCounts.get(cmp) ?? 0) + 1);
    }
  }
  for (const [cmp, expectedCount] of expectedBulletCounts.entries()) {
    const seen = seenBulletCounts.get(cmp) ?? 0;
    if (seen > expectedCount) {
      // Encontrado mais vezes que o esperado: conteúdo duplicado/extra.
      push(c, 'TEXT_ALTERED', 'Bullet de experiência duplicado/extra no documento renderizado.', {
        path: 'experiences[].bullets',
        found: cmp,
        expected: expectedCount,
      });
    }
  }

  // Defesa genérica: qualquer linha factual não explicada é conteúdo extra.
  const seenViolations = new Set<string>();
  for (const rawLine of extractedLines) {
    const stripped = stripBulletPrefix(rawLine);
    const norm = normText(stripped);
    const cmp = comparisonNormalize(stripped);
    if (!norm || !cmp) continue;
    if (expectedLabels().has(cmp)) continue;
    if (isExplainedLine(rawLine, expectedNormLines, expectedNormLinesCmp, expectedAtomCmp))
      continue;

    const key = `extra:${cmp}`;
    if (seenViolations.has(key)) continue;
    seenViolations.add(key);
    push(c, 'TEXT_ALTERED', 'Conteúdo extra não esperado no documento renderizado.', {
      path: 'rendered.text',
      found: stripped,
    });
  }
}

function detectInventedSkillsAndCertsAndLangs(
  c: Collected,
  profile: CanonicalProfileSnapshot,
  content: RenderedResumeContent,
  extractedLines: string[],
): void {
  const canonicalSkills = allCanonicalSkillNames(profile);
  const canonicalSkillsCmp = allCanonicalSkillNamesCmp(profile);
  const expectedSkills = expectedSkillNames(content);
  const canonicalCerts = allCanonicalCertNames(profile);
  const canonicalCertsCmp = allCanonicalCertNamesCmp(profile);
  const expectedCerts = expectedCertNames(content);
  const canonicalLangs = allCanonicalLanguageNames(profile);
  const canonicalLangsCmp = allCanonicalLanguageNamesCmp(profile);
  const expectedLangs = expectedLanguageNames(content);
  const labels = expectedLabels();
  const expectedStrings = collectExpectedRenderedStrings(content);
  const expectedStringsCmp = new Set<string>();
  for (const s of expectedStrings) {
    const n = comparisonNormalize(s);
    if (n) expectedStringsCmp.add(n);
  }

  const seenSkillViolation = new Set<string>();
  const seenCertViolation = new Set<string>();

  const checkSkillToken = (rawToken: string, sourceLine: string): void => {
    const base = stripHighlightSuffix(rawToken.trim());
    const normBase = normText(base);
    const cmpBase = comparisonNormalize(base);
    if (!normBase || !cmpBase) return;
    if (labels.has(cmpBase)) return;
    if (expectedSkills.has(normBase)) return;
    if (expectedStringsCmp.has(cmpBase)) return;

    if (canonicalSkills.has(normBase) || canonicalSkillsCmp.has(cmpBase)) {
      const key = `unsourced-skill:${cmpBase}`;
      if (seenSkillViolation.has(key)) return;
      seenSkillViolation.add(key);
      push(c, 'UNSOURCED_ITEM', 'Skill canônica renderizada sem seleção no plano.', {
        path: 'skills',
        found: base,
      });
      return;
    }

    // Se for idioma canônico não selecionado, trata como unsourced (não invented skill).
    if (canonicalLangs.has(normBase) || canonicalLangsCmp.has(cmpBase)) {
      if (!expectedLangs.has(normBase)) {
        const key = `unsourced-lang:${cmpBase}`;
        if (seenSkillViolation.has(key)) return;
        seenSkillViolation.add(key);
        push(c, 'UNSOURCED_ITEM', 'Idioma canônico renderizado sem seleção no plano.', {
          path: 'languages',
          found: base,
        });
      }
      return;
    }

    // Se for certificação canônica não selecionada, trata como unsourced.
    if (canonicalCerts.has(normBase) || canonicalCertsCmp.has(cmpBase)) {
      if (!expectedCerts.has(normBase)) {
        const key = `unsourced-cert:${cmpBase}`;
        if (seenSkillViolation.has(key)) return;
        seenSkillViolation.add(key);
        push(c, 'UNSOURCED_ITEM', 'Certificação canônica renderizada sem seleção no plano.', {
          path: 'certifications',
          found: base,
        });
      }
      return;
    }

    // Evita falsos positivos: só acusa invented skill quando há contexto de skills.
    const contextHasSkills = content.skills.length > 0;
    const lineLooksSkillish =
      /\(destaque\)\s*$/i.test(rawToken) ||
      (contextHasSkills && looksLikeStandaloneSkillLine(rawToken.trim()));
    if (!contextHasSkills && !lineLooksSkillish) return;

    // Se o token aparece como parte de um valor esperado maior (ex: nome composto), ignore.
    if (expectedStringsCmp.has(comparisonNormalize(sourceLine))) return;

    const key = `invented-skill:${cmpBase}`;
    if (seenSkillViolation.has(key)) return;
    seenSkillViolation.add(key);
    push(c, 'INVENTED_SKILL', 'Skill renderizada não existe no perfil canônico.', {
      path: 'skills',
      found: base,
    });
  };

  for (const rawLine of extractedLines) {
    const line = rawLine.trim();
    if (!line) continue;
    const normLine = normText(line);
    const cmpLine = comparisonNormalize(line);
    if (!normLine) continue;
    if (labels.has(cmpLine)) continue;

    // Skill-like standalone line
    if (looksLikeStandaloneSkillLine(line)) {
      checkSkillToken(line, line);
    }

    // Skills rendered as comma-separated single line: "TypeScript, Node.js, Go"
    // Detecta itens extras dentro da linha quando ela contém skills esperadas.
    if (line.includes(',')) {
      const parts = line
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const hasExpectedSkill = parts.some((p) =>
        expectedSkills.has(normText(stripHighlightSuffix(p))),
      );
      if (hasExpectedSkill) {
        for (const part of parts) {
          checkSkillToken(part, line);
        }
      }
    }

    // Certification invented detection
    if (looksLikeCertLine(line) && !looksLikeStandaloneSkillLine(line)) {
      // try to extract cert name before " — "
      const namePart = line.split('—')[0]?.trim() ?? line.trim();
      const baseName = stripHighlightSuffix(namePart);
      const normBase = normText(baseName);
      const cmpBase = comparisonNormalize(baseName);
      if (!normBase || !cmpBase) continue;
      if (expectedCerts.has(normBase)) continue;
      if (expectedStringsCmp.has(comparisonNormalize(line)) || expectedStringsCmp.has(cmpBase))
        continue;
      if (canonicalCerts.has(normBase) || canonicalCertsCmp.has(cmpBase)) {
        if (!expectedCerts.has(normBase)) {
          const key = `unsourced-cert:${cmpBase}`;
          if (seenCertViolation.has(key)) continue;
          seenCertViolation.add(key);
          push(c, 'UNSOURCED_ITEM', 'Certificação canônica renderizada sem seleção no plano.', {
            path: 'certifications',
            found: baseName,
          });
        }
        continue;
      }
      if (content.certifications.length > 0 || line.includes('—')) {
        const key = `invented-cert:${cmpBase}`;
        if (seenCertViolation.has(key)) continue;
        seenCertViolation.add(key);
        push(
          c,
          'INVENTED_CERTIFICATION',
          'Certificação renderizada não existe no perfil canônico.',
          {
            path: 'certifications',
            found: baseName,
          },
        );
      }
    }

    // Also detect invented certification when it appears as a simple standalone line equal to a cert name pattern.
    if (!looksLikeCertLine(line) && content.certifications.length > 0) {
      const baseName = stripHighlightSuffix(line);
      const normBase = normText(baseName);
      const cmpBase = comparisonNormalize(baseName);
      if (normBase && cmpBase && !labels.has(cmpBase) && !expectedStringsCmp.has(cmpBase)) {
        // If it looks like a known certification name but not in canonical/expected.
        // Only flag when it's clearly not another expected field and is short.
        // (Conservative: skip here to avoid false positives; main path is looksLikeCertLine / missing expected.)
      }
    }
  }
}

async function extractRenderedText(
  input: CheckIntegrityInput,
): Promise<{ text: string; lines: string[] }> {
  const format = input.rendered.format;
  const buffer = input.rendered.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
    throw new AppError({
      code: ErrorCode.RESUME_INTEGRITY_VIOLATION,
      message: 'Buffer renderizado vazio ou inválido para verificação de integridade.',
      statusCode: 422,
      retryable: false,
      details: { reason: 'EMPTY_RENDERED_BUFFER' },
    });
  }

  if (format === 'docx') {
    const extract = input.extractors?.extractDocxText ?? defaultExtractDocxText;
    const res = await extract(buffer);
    const text = normalizeExtractedText(res.text ?? '');
    return { text, lines: res.lines ?? [] };
  }

  if (format === 'pdf') {
    const extract = input.extractors?.extractPdfText ?? defaultExtractPdfText;
    const res = await extract(buffer);
    const text = normalizeExtractedText(res.text ?? '');
    const lines = (res.pages ?? []).flatMap((p) => p.lines ?? []);
    return { text, lines };
  }

  throw new AppError({
    code: ErrorCode.RESUME_INTEGRITY_VIOLATION,
    message: `Formato renderizado não suportado para verificação: ${String(format)}`,
    statusCode: 422,
    retryable: false,
    details: { format },
  });
}

function validateStructural(input: CheckIntegrityInput, c: Collected): void {
  // Template mismatch
  if (
    input.template.id !== input.plan.template.id ||
    input.template.version !== input.plan.template.version
  ) {
    push(c, 'TEMPLATE_MISMATCH', 'Template do documento não corresponde ao plano.', {
      path: 'template',
      expected: { id: input.plan.template.id, version: input.plan.template.version },
      found: { id: input.template.id, version: input.template.version },
    });
  }

  // Plan hash mismatch (recalcula a partir de template+operations do plano)
  const recomputed = computePlanHash({
    template: { id: input.plan.template.id, version: input.plan.template.version },
    operations: input.plan.operations ?? [],
  });
  if (input.plan.planHash !== recomputed) {
    push(c, 'PLAN_HASH_MISMATCH', 'Hash do plano não confere com template+operations.', {
      path: 'planHash',
      expected: recomputed,
      found: input.plan.planHash,
    });
  }
}

export async function checkIntegrity(input: CheckIntegrityInput): Promise<IntegrityCheck> {
  const c: Collected = { violations: [] };

  validateStructural(input, c);

  // Defense-in-depth (TP-1): detecta IDs órfãos em qualquer operação (inclusive
  // highlight/truncate/reorder de item não selecionado) antes da resolução.
  let hasOrphan = false;
  try {
    assertNoOrphanOperationIds(input.plan.operations ?? [], input.profile);
  } catch (err) {
    if (err instanceof AppError && err.code === ErrorCode.TAILORING_PLAN_INVALID) {
      hasOrphan = true;
      push(c, 'ORPHAN_ITEM_ID', 'Plano referencia item inexistente no perfil canônico.', {
        path: 'plan.operations',
        found: err.details,
      });
    } else {
      throw err;
    }
  }

  // Resolve projeção esperada (mesma lógica do renderer). Orfão => violação.
  let content: RenderedResumeContent | null = null;
  if (!hasOrphan) {
    try {
      content = resolveRenderedContent(input.plan, input.profile);
    } catch (err) {
      if (err instanceof AppError && err.code === ErrorCode.TAILORING_PLAN_INVALID) {
        push(c, 'ORPHAN_ITEM_ID', 'Plano referencia item inexistente no perfil canônico.', {
          path: 'plan.operations',
          found: err.details,
        });
      } else {
        throw err;
      }
    }
  }

  // Extrai texto renderizado
  let extracted: { text: string; lines: string[] };
  try {
    extracted = await extractRenderedText(input);
  } catch (err) {
    // Se falha de extração, não conseguimos verificar — sinaliza como violação genérica.
    if (err instanceof AppError) throw err;
    throw new AppError({
      code: ErrorCode.RESUME_INTEGRITY_VIOLATION,
      message: 'Falha ao extrair texto do documento renderizado para verificação.',
      statusCode: 422,
      retryable: false,
      cause: err,
    });
  }

  const haystack = normalizeExtractedText(extracted.text);

  if (content) {
    checkRenderedContent(c, content, haystack);
    detectInventedSkillsAndCertsAndLangs(c, input.profile, content, extracted.lines);
    // Defesa estrutural: detecta conteúdo factual extra (ex.: bullet/parágrafo/linha)
    // comparando assinatura/contagem do renderizado vs projeção esperada (plan+profile).
    detectUnexpectedExtraContent(c, content, extracted.lines);
  }

  // Defensive: also flag if extracted is empty but we expected content
  if (content && !haystack) {
    push(c, 'TEXT_ALTERED', 'Documento renderizado não possui texto extraível.', {
      path: 'rendered',
    });
  }

  return {
    ok: c.violations.length === 0,
    tailoredResumeId: input.tailoredResumeId,
    planHash: input.plan.planHash,
    templateId: input.template.id,
    templateVersion: input.template.version,
    checkedAt: input.checkedAt,
    checkerVersion: input.checkerVersion,
    violations: c.violations,
  };
}
