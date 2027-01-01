import { AutomationError, ErrorCode } from '@autojob/shared';
import type {
  DiscoverCriteria,
  JobSourceAdapter,
  Logger,
  NormalizedJob,
  RawJob,
  SourceContext,
} from '../../types.js';
import {
  canonicalizeUrl,
  computeContentFingerprint,
  computeFingerprint,
  normalizeText,
  normalizeWhitespace,
  stripAccents,
} from '../../normalize.js';

const DEFAULT_BASE_URL = 'https://carreiras.iel.org.br';
const DEFAULT_USER_AGENT = 'AutoJob/0.1 (discovery; +https://github.com/autojob/autojob)';
const DEFAULT_MAX_RESULTS = 50;
const MAX_LIMIT = 100;
const DEFAULT_UF = 'DF';

export interface IelDfAdapterOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  userAgent?: string;
}

interface IelRawPayload {
  code: string;
  detailUrl: string;
  title: string;
  company?: string;
  location?: string;
  postedAtRaw?: string;
  descriptionRaw?: string;
  source: 'html-card' | 'jsonld';
  [key: string]: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function taskAborted(ctx: SourceContext, message = 'Task aborted'): AutomationError {
  return new AutomationError({
    code: ErrorCode.TASK_ABORTED,
    message,
    statusCode: 409,
    retryable: false,
    details: {
      adapterId: 'iel-df',
      taskRunId: ctx.taskRunId,
      jobSourceId: ctx.jobSourceId,
      step: 'discover',
    },
  });
}

function sourceUnavailable(ctx: SourceContext, message: string, cause?: unknown): AutomationError {
  return new AutomationError({
    code: ErrorCode.SOURCE_UNAVAILABLE,
    message,
    statusCode: 503,
    retryable: true,
    cause,
    details: {
      adapterId: 'iel-df',
      taskRunId: ctx.taskRunId,
      jobSourceId: ctx.jobSourceId,
      step: 'discover',
    },
  });
}

function sourceRateLimited(ctx: SourceContext, message: string, cause?: unknown): AutomationError {
  return new AutomationError({
    code: ErrorCode.SOURCE_RATE_LIMITED,
    message,
    statusCode: 429,
    retryable: true,
    cause,
    details: {
      adapterId: 'iel-df',
      taskRunId: ctx.taskRunId,
      jobSourceId: ctx.jobSourceId,
      step: 'discover',
    },
  });
}

function sourceParseFailed(ctx: SourceContext, message: string, cause?: unknown): AutomationError {
  return new AutomationError({
    code: ErrorCode.SOURCE_PARSE_FAILED,
    message,
    statusCode: 422,
    retryable: false,
    cause,
    details: {
      adapterId: 'iel-df',
      taskRunId: ctx.taskRunId,
      jobSourceId: ctx.jobSourceId,
      step: 'discover',
    },
  });
}

function ensureNotAborted(ctx: SourceContext): void {
  if (ctx.signal.aborted) {
    throw taskAborted(ctx, 'Discovery aborted by signal');
  }
}

function resolveUf(criteria: DiscoverCriteria, ctx: SourceContext): string {
  const fromConfig = asString(ctx.config['uf']);
  if (fromConfig && /^[A-Za-z]{2}$/.test(fromConfig)) return fromConfig.toUpperCase();

  // Suporte simples via criteria.locations: aceita "DF", "Brasília - DF", etc.
  for (const loc of criteria.locations ?? []) {
    const trimmed = loc.trim();
    const ufOnly = trimmed.match(/^([A-Za-z]{2})$/);
    if (ufOnly?.[1]) return ufOnly[1].toUpperCase();
    const m = trimmed.match(/(?:[-/,]\s*|\b)([A-Za-z]{2})\s*$/);
    if (m?.[1]) return m[1].toUpperCase();
  }

  return DEFAULT_UF;
}

function buildListingUrl(baseUrl: string, uf: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  return `${base}/${encodeURIComponent(uf)}`;
}

function resolveUrl(baseUrl: string, href: string): string {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}

function stripTags(html: string): string {
  return normalizeText(html);
}

function decodeHtmlAttr(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function extractAttr(tag: string, attr: string): string | undefined {
  // Suporta aspas duplas/simples e valores sem espaço.
  const re = new RegExp(`${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  const value = m?.[1] ?? m?.[2] ?? m?.[3];
  if (value === undefined) return undefined;
  const decoded = decodeHtmlAttr(value).trim();
  return decoded.length > 0 ? decoded : undefined;
}

function extractAnchorBlocks(html: string): string[] {
  // Captura anchors completos (não-guloso). Suficiente para SSR estável.
  const blocks: string[] = [];
  const re = /<a\b[^>]*>[\s\S]*?<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    blocks.push(m[0]);
  }
  return blocks;
}

function extractVagaCode(href: string, block: string): string | undefined {
  // Padrões conhecidos/esperados: /DF/vaga/12345/slug, /vaga/12345, ?codigo=12345, data-codigo=12345
  const hrefDecoded = decodeHtmlAttr(href);
  const patterns = [
    /\/vaga\/(\d+)(?:[/?#]|$)/i,
    /\/vagas\/(\d+)(?:[/?#]|$)/i,
    /[?&](?:codigo|cod|id|idVaga|vagaId)=(\d+)/i,
  ];
  for (const p of patterns) {
    const m = hrefDecoded.match(p);
    if (m?.[1]) return m[1];
  }
  // data attributes no bloco
  const dataMatch = block.match(
    /data-(?:codigo|cod|id|vaga-id|vaga|idvaga)\s*=\s*["']?(\d+)["']?/i,
  );
  if (dataMatch?.[1]) return dataMatch[1];
  return undefined;
}

function looksLikeVagaHref(href: string): boolean {
  const h = decodeHtmlAttr(href).toLowerCase();
  if (!h || h === '#' || h.startsWith('javascript:') || h.startsWith('mailto:')) return false;
  return /\/vaga[s]?\//i.test(h) || /[?&](?:codigo|cod|idvaga|vagaid)=\d+/i.test(h);
}

function pickMetaNear(html: string, anchorIndex: number, anchorLength: number): string {
  // Pega uma janela ao redor do anchor para extrair metadados (empresa/local/data).
  const start = Math.max(0, anchorIndex - 600);
  const end = Math.min(html.length, anchorIndex + anchorLength + 1200);
  return html.slice(start, end);
}

function extractLabeledField(window: string, labels: string[]): string | undefined {
  // Ex.: <span class="empresa">X</span> ou "Empresa: X" ou <div class="empresa">X</div>
  for (const label of labels) {
    const clsRe = new RegExp(
      `<[^>]*class="[^"]*\\b${label}\\b[^"]*"[^>]*>([\\s\\S]*?)<\\/[^>]+>`,
      'i',
    );
    const clsM = window.match(clsRe);
    if (clsM?.[1]) {
      const v = stripTags(clsM[1]);
      if (v) return v;
    }
    const dataRe = new RegExp(
      `<[^>]*data-(?:field|label)="${label}"[^>]*>([\\s\\S]*?)<\\/[^>]+>`,
      'i',
    );
    const dataM = window.match(dataRe);
    if (dataM?.[1]) {
      const v = stripTags(dataM[1]);
      if (v) return v;
    }
  }
  // Label textual "Empresa: X"
  for (const label of labels) {
    const textRe = new RegExp(`(?:${label})\\s*[:\\-]\\s*([^<\\n\\r]{2,120})`, 'i');
    const textM = window.match(textRe);
    if (textM?.[1]) {
      const v = normalizeWhitespace(stripTags(textM[1]));
      if (v) return v;
    }
  }
  return undefined;
}

function extractDateRaw(window: string): string | undefined {
  // dd/mm/yyyy ou yyyy-mm-dd ou dd-mm-yyyy
  const labeled = extractLabeledField(window, [
    'data',
    'publicacao',
    'publicação',
    'posted',
    'date',
  ]);
  if (labeled) {
    const dm = labeled.match(/(\d{2}[/-]\d{2}[/-]\d{4}|\d{4}-\d{2}-\d{2})/);
    if (dm?.[1]) return dm[1];
    // pode ser texto tipo "há 2 dias" — preserva literal
    if (labeled.length <= 40) return labeled;
  }
  const m = window.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
  if (m?.[1]) return m[1];
  const iso = window.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso?.[1]) return iso[1];
  return undefined;
}

function extractTitleFromAnchor(anchorHtml: string): string | undefined {
  // Prefere heading dentro do anchor, senão texto do anchor.
  const heading = anchorHtml.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
  if (heading?.[1]) {
    const t = stripTags(heading[1]);
    if (t) return t;
  }
  // title attribute
  const tag = anchorHtml.match(/^<a\b[^>]*>/i)?.[0] ?? '';
  const titleAttr = extractAttr(tag, 'title');
  if (titleAttr) {
    const t = normalizeWhitespace(stripTags(titleAttr));
    if (t) return t;
  }
  const text = stripTags(anchorHtml.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, ''));
  if (text) return text;
  return undefined;
}

function extractCompany(window: string): string | undefined {
  return extractLabeledField(window, [
    'empresa',
    'company',
    'organizacao',
    'organização',
    'orgao',
    'órgão',
    'contratante',
    'instituicao',
    'instituição',
  ]);
}

function extractLocation(window: string): string | undefined {
  const labeled = extractLabeledField(window, [
    'local',
    'location',
    'cidade',
    'municipio',
    'município',
    'uf',
    'endereco',
    'endereço',
  ]);
  if (labeled) return labeled;
  // Heurística: "Brasília - DF" / "Brasilia/DF"
  const m = window.match(
    />\s*([^<]{2,60}?\s*[-/]\s*(?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO))\s*</i,
  );
  if (m?.[1]) {
    const v = normalizeWhitespace(stripTags(m[1]));
    if (v) return v;
  }
  return undefined;
}

function findCardWindow(html: string, anchorHtml: string, anchorIndex: number): string {
  // Tenta achar um container pai próximo (div/li/article) olhando para trás um pouco.
  const lookbackStart = Math.max(0, anchorIndex - 1500);
  const prefix = html.slice(lookbackStart, anchorIndex);
  // Procura abertura de container mais próxima que pareça card de vaga
  const containerRe =
    /<(?:div|li|article|tr|section)\b[^>]*(?:class="[^"]*(?:vaga|job|card|item|opportunity|oportunidade)[^"]*"|data-(?:codigo|vaga|id)[^>]*)[^>]*>/gi;
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = containerRe.exec(prefix)) !== null) {
    last = m;
  }
  if (last) {
    const containerStart = lookbackStart + last.index;
    // fim: limita ao próximo container de vaga/card para não vazar campos do item seguinte.
    const afterAnchor = anchorIndex + anchorHtml.length;
    const tail = html.slice(afterAnchor, Math.min(html.length, afterAnchor + 3000));
    const nextCardRe =
      /<(?:div|li|article|tr|section)\b[^>]*(?:class="[^"]*(?:vaga|job|card|item|opportunity|oportunidade)[^"]*"|data-(?:codigo|vaga|id)[^>]*)[^>]*>/i;
    const next = tail.match(nextCardRe);
    const end =
      next && next.index !== undefined
        ? Math.min(html.length, afterAnchor + next.index)
        : Math.min(html.length, afterAnchor + 2000);
    return html.slice(containerStart, end);
  }
  return pickMetaNear(html, anchorIndex, anchorHtml.length);
}

function parseJsonLdJobs(html: string, baseUrl: string): IelRawPayload[] {
  const results: IelRawPayload[] = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const rawJson = m[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      collectJsonLdJobPostings(parsed, baseUrl, results);
    } catch {
      // Ignora bloco JSON-LD inválido (não é o sinal primário de parse).
    }
  }
  return results;
}

function collectJsonLdJobPostings(node: unknown, baseUrl: string, out: IelRawPayload[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdJobPostings(item, baseUrl, out);
    return;
  }
  const rec = asRecord(node);
  if (!rec) return;

  // @graph
  if (Array.isArray(rec['@graph'])) {
    collectJsonLdJobPostings(rec['@graph'], baseUrl, out);
  }

  const typeVal = rec['@type'];
  const types = Array.isArray(typeVal) ? typeVal : [typeVal];
  const isJobPosting = types.some((t) => typeof t === 'string' && t.toLowerCase() === 'jobposting');
  if (!isJobPosting) {
    // Pode ser ItemList com itemListElement
    if (Array.isArray(rec['itemListElement'])) {
      collectJsonLdJobPostings(rec['itemListElement'], baseUrl, out);
    }
    return;
  }

  const title = asString(rec['title']) ?? asString(rec['name']);
  const urlRaw = asString(rec['url']) ?? asString(rec['sameAs']);
  const idRaw =
    asString(rec['identifier']) ??
    (asRecord(rec['identifier']) ? asString(asRecord(rec['identifier'])?.['value']) : undefined);
  const hiring = asRecord(rec['hiringOrganization']);
  const company = asString(hiring?.['name']);
  const jobLocation = rec['jobLocation'];
  const location = extractJsonLdLocation(jobLocation);
  const datePosted = asString(rec['datePosted']);
  const description = asString(rec['description']);

  if (!title || !urlRaw) return;
  const url = resolveUrl(baseUrl, urlRaw);
  const code = idRaw ?? extractVagaCode(url, '') ?? hashFallbackCode(url);
  if (!code) return;

  out.push({
    code,
    detailUrl: url,
    title,
    ...(company ? { company } : {}),
    ...(location ? { location } : {}),
    ...(datePosted ? { postedAtRaw: datePosted } : {}),
    ...(description ? { descriptionRaw: description } : {}),
    source: 'jsonld',
  });
}

function extractJsonLdLocation(jobLocation: unknown): string | undefined {
  const loc = asRecord(jobLocation);
  if (!loc) {
    if (Array.isArray(jobLocation) && jobLocation.length > 0) {
      return extractJsonLdLocation(jobLocation[0]);
    }
    return undefined;
  }
  const address = asRecord(loc['address']) ?? loc;
  const locality = asString(address['addressLocality']);
  const region = asString(address['addressRegion']);
  const country = asString(address['addressCountry']);
  const parts = [locality, region].filter(Boolean);
  if (parts.length > 0) return parts.join(' - ');
  return country;
}

function hashFallbackCode(input: string): string {
  // Fallback determinístico quando não há código numérico explícito (último recurso).
  // Não usa sha256 aqui para manter simples; usa base36 de um hash leve determinístico.
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `h${(h >>> 0).toString(36)}`;
}

function parseHtmlCards(html: string, pageUrl: string): IelRawPayload[] {
  const results: IelRawPayload[] = [];
  const seen = new Set<string>();

  // Estratégia A: anchors que parecem link de vaga
  const anchorRe = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>[\s\S]*?<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) !== null) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!looksLikeVagaHref(href)) continue;

    const anchorHtml = m[0];
    const code =
      extractVagaCode(href, anchorHtml) ??
      extractVagaCode(href, pickMetaNear(html, m.index, anchorHtml.length));
    if (!code) continue;
    if (seen.has(code)) continue;

    const detailUrl = resolveUrl(pageUrl, decodeHtmlAttr(href));
    const window = findCardWindow(html, anchorHtml, m.index);

    let title = extractTitleFromAnchor(anchorHtml);
    if (!title) {
      // tenta heading no window
      const h = window.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
      if (h?.[1]) title = stripTags(h[1]);
    }
    if (!title) continue;

    // Evita capturar links de navegação genéricos com texto "vaga(s)"
    const titleNorm = stripAccents(title).toLowerCase();
    if (titleNorm === 'vagas' || titleNorm === 'ver vaga' || titleNorm === 'detalhes') continue;

    const company = extractCompany(window);
    const location = extractLocation(window);
    const postedAtRaw = extractDateRaw(window);

    // Descrição curta se existir no card
    const descMatch = window.match(
      /<(?:p|div)[^>]*class="[^"]*(?:descricao|description|resumo|summary)[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div)>/i,
    );
    const descriptionRaw = descMatch?.[1] ? stripTags(descMatch[1]) : undefined;

    seen.add(code);
    results.push({
      code,
      detailUrl,
      title,
      ...(company ? { company } : {}),
      ...(location ? { location } : {}),
      ...(postedAtRaw ? { postedAtRaw } : {}),
      ...(descriptionRaw ? { descriptionRaw } : {}),
      source: 'html-card',
    });
  }

  return results;
}

function hasEmptyListMarker(html: string): boolean {
  const text = stripAccents(stripTags(html)).toLowerCase();
  return (
    text.includes('nenhuma vaga') ||
    text.includes('nenhuma oportunidade') ||
    text.includes('nao encontramos vagas') ||
    text.includes('nao encontramos oportunidades') ||
    text.includes('sem vagas no momento') ||
    text.includes('nao ha vagas')
  );
}

function hasListingMarkers(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    lower.includes('/vaga/') ||
    lower.includes('/vagas/') ||
    lower.includes('data-codigo') ||
    lower.includes('data-vaga') ||
    lower.includes('jobposting') ||
    /class="[^"]*(?:vaga|job-card|oportunidade)[^"]*"/i.test(html)
  );
}

function parseListingHtml(html: string, pageUrl: string): IelRawPayload[] {
  // 1) JSON-LD (estruturado)
  const jsonLd = parseJsonLdJobs(html, pageUrl);
  if (jsonLd.length > 0) {
    // dedupe por code
    const seen = new Set<string>();
    return jsonLd.filter((j) => {
      if (seen.has(j.code)) return false;
      seen.add(j.code);
      return true;
    });
  }

  // 2) HTML cards
  const cards = parseHtmlCards(html, pageUrl);
  if (cards.length > 0) return cards;

  // 3) Nenhum item: distinguir "lista vazia legítima" de "parse inesperado"
  if (hasEmptyListMarker(html)) return [];

  // Se não há marcadores de listagem, é página inesperada (login, erro, layout mudou totalmente)
  if (!hasListingMarkers(html)) {
    throw new Error('IEL-DF page does not look like a job listing (no listing markers found)');
  }

  // Há marcadores mas não conseguimos extrair: markup mudou / parse inesperado
  throw new Error('IEL-DF listing markers found but no job items could be parsed');
}

function safeIsoFromRaw(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  // dd/mm/yyyy (BR)
  const br = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) {
    const [, dd, mm, yyyy] = br;
    const d = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  // dd-mm-yyyy
  const brDash = trimmed.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (brDash) {
    const [, dd, mm, yyyy] = brDash;
    const d = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  // Datetime com timezone explícita (determinístico)
  if (
    /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
      trimmed,
    )
  ) {
    const d = new Date(trimmed.replace(' ', 'T'));
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return undefined;
}

function normalizeWorkMode(textHint: string): NormalizedJob['workMode'] {
  const t = stripAccents(textHint).toLowerCase();
  if (/\b(remoto|remote|home office|home-office|trabalho remoto)\b/.test(t)) return 'remote';
  if (/\b(hibrido|hybrid)\b/.test(t)) return 'hybrid';
  if (/\b(presencial|on-site|onsite)\b/.test(t)) return 'onsite';
  return 'unknown';
}

function normalizeSeniority(title: string, description: string): NormalizedJob['seniorityLevel'] {
  const t = stripAccents(`${title} ${description}`).toLowerCase();
  if (/\b(estagio|estagiario|intern)\b/.test(t)) return 'intern';
  if (/\b(trainee)\b/.test(t)) return 'junior';
  if (/\b(junior|jr)\b/.test(t)) return 'junior';
  if (/\b(pleno|mid-level|mid level|pl)\b/.test(t)) return 'mid';
  if (/\b(senior|sr)\b/.test(t)) return 'senior';
  if (/\b(especialista|specialist|staff|principal)\b/.test(t)) return 'lead';
  return undefined;
}

function extractRequirementsText(descriptionText: string): string | undefined {
  if (!descriptionText) return undefined;
  const match = descriptionText.match(
    /(?:requisitos(?: e qualificações| e qualificacoes)?|qualificações|qualificacoes|requirements|o que esperamos de você|o que esperamos de voce|o que você precisa ter|o que voce precisa ter)[:\s-]*(.+?)(?:\b(?:benefícios|beneficios|o que oferecemos|responsabilidades|atividades|sobre a vaga|etapas do processo|informações adicionais|informacoes adicionais)\b|$)/i,
  );
  if (!match) return undefined;
  const req = normalizeWhitespace(match[1] ?? '');
  return req.length > 0 ? req : undefined;
}

function matchesCriteria(job: IelRawPayload, criteria: DiscoverCriteria): boolean {
  const keywords = criteria.keywords.map((k) => k.trim()).filter(Boolean);
  if (keywords.length > 0) {
    const hay = stripAccents(
      `${job.title} ${job.company ?? ''} ${job.descriptionRaw ?? ''} ${job.location ?? ''}`,
    ).toLowerCase();
    const anyMatch = keywords.some((k) => hay.includes(stripAccents(k).toLowerCase()));
    if (!anyMatch) return false;
  }

  // Filtro simples por location textual (quando informada e não é apenas UF)
  const locFilters = (criteria.locations ?? [])
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^[A-Za-z]{2}$/.test(l));
  if (locFilters.length > 0) {
    const locHay = stripAccents(job.location ?? '').toLowerCase();
    const anyLoc = locFilters.some((l) => {
      const needle = stripAccents(l).toLowerCase();
      // aceita match por cidade (parte antes de -/,)
      const city = needle.split(/[-/,]/)[0]?.trim() ?? needle;
      return city.length > 0 && locHay.includes(city);
    });
    if (!anyLoc) return false;
  }

  return true;
}

function parseCursorPage(cursor: string | undefined): number {
  if (!cursor) return 1;
  const n = Number(cursor);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

function toRawJob(item: IelRawPayload, fetchedAt: string): RawJob {
  const externalId = normalizeWhitespace(item.code);
  const title = normalizeWhitespace(item.title);
  const company = normalizeWhitespace(item.company ?? 'IEL');
  const url = item.detailUrl;

  if (!externalId) throw new Error('Job missing external id');
  if (!title) throw new Error(`Job ${externalId} missing title`);
  if (!url) throw new Error(`Job ${externalId} missing url`);

  const descriptionRaw = item.descriptionRaw ? normalizeText(item.descriptionRaw) : undefined;
  const locationRaw = item.location ? normalizeWhitespace(item.location) : undefined;
  const postedAtRaw = item.postedAtRaw ? normalizeWhitespace(item.postedAtRaw) : undefined;

  const payload: Record<string, unknown> = {
    code: item.code,
    detailUrl: item.detailUrl,
    source: item.source,
    ...(item.company ? { company: item.company } : {}),
    ...(item.location ? { location: item.location } : {}),
    ...(item.postedAtRaw ? { postedAtRaw: item.postedAtRaw } : {}),
    ...(item.descriptionRaw ? { descriptionRaw: item.descriptionRaw } : {}),
  };

  return {
    externalId,
    url,
    title,
    company,
    ...(descriptionRaw ? { descriptionRaw } : {}),
    ...(locationRaw ? { locationRaw } : {}),
    ...(postedAtRaw ? { postedAtRaw } : {}),
    fetchedAt,
    payload,
  };
}

export function createIelDfAdapter(options: IelDfAdapterOptions = {}): JobSourceAdapter {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;

  if (typeof fetchImpl !== 'function') {
    throw new Error('createIelDfAdapter: fetchImpl is not available');
  }

  return {
    id: 'iel-df',
    name: 'IEL Carreiras (DF)',
    kind: 'scraper',
    supportsDiscovery: true,
    supportsApply: false,
    // Conservador (SSR público; respeitar origem).
    rateLimit: { maxRequestsPerMinute: 10, minDelayMs: 6000 },

    async discover(criteria: DiscoverCriteria, ctx: SourceContext): Promise<RawJob[]> {
      ensureNotAborted(ctx);

      const uf = resolveUf(criteria, ctx);
      const listingUrl = buildListingUrl(baseUrl, uf);
      const page = parseCursorPage(criteria.cursor);
      const url = page > 1 ? `${listingUrl}?page=${page}` : listingUrl;
      const logger: Logger = ctx.logger;

      logger.info(
        { adapterId: 'iel-df', taskRunId: ctx.taskRunId, url, uf },
        'iel-df.discover.start',
      );

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers: {
            accept: 'text/html,application/xhtml+xml',
            'user-agent': userAgent,
          },
          signal: ctx.signal,
        });
      } catch (err) {
        if (ctx.signal.aborted) {
          throw taskAborted(ctx, 'Discovery aborted during fetch');
        }
        throw sourceUnavailable(ctx, 'IEL-DF request failed', err);
      }

      ensureNotAborted(ctx);

      if (!response.ok) {
        if (response.status === 429) {
          throw sourceRateLimited(ctx, `IEL-DF responded with HTTP ${response.status}`, {
            status: response.status,
          });
        }
        if (response.status >= 500) {
          throw sourceUnavailable(ctx, `IEL-DF responded with HTTP ${response.status}`, {
            status: response.status,
          });
        }
        // 4xx (não 429): contrato/página inesperada
        throw sourceParseFailed(ctx, `IEL-DF responded with HTTP ${response.status}`, {
          status: response.status,
        });
      }

      let html: string;
      try {
        html = await response.text();
      } catch (err) {
        if (ctx.signal.aborted) {
          throw taskAborted(ctx, 'Discovery aborted while reading response');
        }
        throw sourceParseFailed(ctx, 'IEL-DF response body could not be read', err);
      }

      ensureNotAborted(ctx);

      let items: IelRawPayload[];
      try {
        items = parseListingHtml(html, url);
      } catch (err) {
        throw sourceParseFailed(ctx, 'IEL-DF listing HTML has unexpected shape', err);
      }

      // Filtro determinístico por critérios (a página é uma listagem ampla por UF)
      const filtered = items.filter((item) => matchesCriteria(item, criteria));

      const limit = Math.min(Math.max(criteria.maxResults ?? DEFAULT_MAX_RESULTS, 1), MAX_LIMIT);
      const limited = filtered.slice(0, limit);

      const fetchedAt = new Date().toISOString();
      const rawJobs: RawJob[] = [];
      for (const item of limited) {
        try {
          rawJobs.push(toRawJob(item, fetchedAt));
        } catch (err) {
          throw sourceParseFailed(ctx, 'IEL-DF job item has unexpected shape', err);
        }
      }

      logger.info(
        { adapterId: 'iel-df', taskRunId: ctx.taskRunId, count: rawJobs.length, uf },
        'iel-df.discover.done',
      );

      return rawJobs;
    },

    normalize(raw: RawJob): NormalizedJob {
      const payload = asRecord(raw.payload) as IelRawPayload | null;
      const urlCanonical = canonicalizeUrl(raw.url);
      const title = normalizeWhitespace(raw.title);
      const company = normalizeWhitespace(raw.company);
      const descriptionText = normalizeText(raw.descriptionRaw ?? '');
      const location = raw.locationRaw ? normalizeWhitespace(raw.locationRaw) : undefined;
      const textHint = `${title} ${descriptionText} ${location ?? ''}`;

      const workMode = normalizeWorkMode(textHint);
      const seniorityLevel = normalizeSeniority(title, descriptionText);
      const postedAt = safeIsoFromRaw(
        (raw.postedAtRaw ?? asString(payload?.postedAtRaw)) || undefined,
      );
      const requirementsText = extractRequirementsText(descriptionText);

      const fingerprint = computeFingerprint('iel-df', urlCanonical);
      const contentFingerprint = computeContentFingerprint({
        title,
        company,
        ...(postedAt ? { postedAt } : {}),
      });

      return {
        externalId: raw.externalId,
        title,
        company,
        urlRaw: raw.url,
        urlCanonical,
        fingerprint,
        contentFingerprint,
        ...(location ? { location } : {}),
        workMode,
        // IEL não expõe contractType confiável no card SSR; omitir quando desconhecido
        ...(seniorityLevel ? { seniorityLevel } : {}),
        ...(postedAt ? { postedAt } : {}),
        descriptionText,
        ...(requirementsText ? { requirementsText } : {}),
      };
    },
  };
}

export type { IelDfAdapterOptions as CreateIelDfAdapterOptions };
