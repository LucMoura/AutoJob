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

const DEFAULT_BASE_URL = 'https://programathor.com.br';
const DEFAULT_USER_AGENT = 'AutoJob/0.1 (discovery; +https://github.com/autojob/autojob)';
const DEFAULT_MAX_RESULTS = 50;
const MAX_LIMIT = 100;

export interface ProgramathorAdapterOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  userAgent?: string;
}

interface ProgramathorRawPayload {
  slug: string;
  detailUrl: string;
  title: string;
  company?: string;
  location?: string;
  tags?: string[];
  postedAtRaw?: string;
  descriptionRaw?: string;
  source: 'html-card' | 'sitemap';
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
      adapterId: 'programathor',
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
      adapterId: 'programathor',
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
      adapterId: 'programathor',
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
      adapterId: 'programathor',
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

function resolveUrl(baseUrl: string, href: string): string {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}

function decodeHtmlAttr(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function stripTags(html: string): string {
  return normalizeText(html);
}

function extractAttr(tag: string, attr: string): string | undefined {
  const re = new RegExp(`${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  const value = m?.[1] ?? m?.[2] ?? m?.[3];
  if (value === undefined) return undefined;
  const decoded = decodeHtmlAttr(value).trim();
  return decoded.length > 0 ? decoded : undefined;
}

function parseCursorPage(cursor: string | undefined): number {
  if (!cursor) return 1;
  // suporta cursor numérico ou "page:2"
  const pageMatch = cursor.match(/(?:page\s*[:=]\s*)?(\d+)/i);
  const n = Number(pageMatch?.[1] ?? cursor);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

function buildListingUrl(baseUrl: string, criteria: DiscoverCriteria): string {
  const base = baseUrl.replace(/\/+$/, '');
  const url = new URL(`${base}/jobs`);
  const page = parseCursorPage(criteria.cursor);
  if (page > 1) url.searchParams.set('page', String(page));

  // Filtros básicos por query quando possível (best-effort).
  const keywords = criteria.keywords.map((k) => k.trim()).filter(Boolean);
  if (keywords.length > 0) {
    // Programathor historicamente aceita busca textual; usamos `q` como parâmetro genérico.
    // O filtro local garante correção mesmo se a fonte ignorar.
    url.searchParams.set('q', keywords.join(' '));
  }

  // Filtro de remoto quando explicitamente pedido (best-effort; nomes comuns).
  const modes = (criteria.workModes ?? []).map((m) => String(m).toLowerCase());
  if (modes.length === 1 && modes[0] === 'remote') {
    url.searchParams.set('remoto', 'true');
  }

  // Filtro de contrato/nível best-effort (ex.: estágio)
  const levels = (criteria.seniorityLevels ?? []).map((l) => String(l).toLowerCase());
  if (levels.length === 1 && levels[0] === 'intern') {
    // Param comum em listagens BR; se ignorado, filtro local cobre.
    url.searchParams.set('tipo', 'estagio');
  }

  return url.toString();
}

function looksLikeJobHref(href: string): boolean {
  const h = decodeHtmlAttr(href).toLowerCase();
  if (!h || h === '#' || h.startsWith('javascript:') || h.startsWith('mailto:')) return false;
  // Programathor: /jobs/<slug> (detalhe). Evita /jobs (listagem) e /jobs?page=...
  if (/\/jobs\/?$/i.test(h)) return false;
  if (/\/jobs\?/i.test(h)) return false;
  return /\/jobs\/[a-z0-9][^/?#]*/i.test(h);
}

function extractSlug(href: string): string | undefined {
  const h = decodeHtmlAttr(href);
  const m = h.match(/\/jobs\/([^/?#]+)/i);
  const slug = m?.[1]?.trim();
  if (!slug) return undefined;
  // evita capturar segmentos reservados
  const lower = slug.toLowerCase();
  if (['city', 'page', 'search', 'tag', 'skills'].includes(lower)) return undefined;
  return slug;
}

function findCardWindow(html: string, anchorHtml: string, anchorIndex: number): string {
  const lookbackStart = Math.max(0, anchorIndex - 1500);
  const prefix = html.slice(lookbackStart, anchorIndex);
  const containerRe =
    /<(?:div|li|article|section|tr)\b[^>]*(?:class="[^"]*(?:job|vaga|card|item|opportunity|box|listing)[^"]*"|data-[^=]*job[^=]*=)[^>]*>/gi;
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = containerRe.exec(prefix)) !== null) {
    last = m;
  }
  if (last) {
    const containerStart = lookbackStart + last.index;
    const afterAnchor = anchorIndex + anchorHtml.length;
    const tail = html.slice(afterAnchor, Math.min(html.length, afterAnchor + 3500));
    const nextCardRe =
      /<(?:div|li|article|section|tr)\b[^>]*(?:class="[^"]*(?:job|vaga|card|item|opportunity|box|listing)[^"]*"|data-[^=]*job[^=]*=)[^>]*>/i;
    const next = tail.match(nextCardRe);
    const end =
      next && next.index !== undefined
        ? Math.min(html.length, afterAnchor + next.index)
        : Math.min(html.length, afterAnchor + 2200);
    return html.slice(containerStart, end);
  }
  const start = Math.max(0, anchorIndex - 600);
  const end = Math.min(html.length, anchorIndex + anchorHtml.length + 1500);
  return html.slice(start, end);
}

function extractTitleFromAnchor(anchorHtml: string): string | undefined {
  const heading = anchorHtml.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
  if (heading?.[1]) {
    const t = stripTags(heading[1]);
    if (t) return t;
  }
  const tag = anchorHtml.match(/^<a\b[^>]*>/i)?.[0] ?? '';
  const titleAttr = extractAttr(tag, 'title') ?? extractAttr(tag, 'aria-label');
  if (titleAttr) {
    const t = normalizeWhitespace(stripTags(titleAttr));
    if (t) return t;
  }
  // Alguns cards colocam o título como texto direto do anchor
  const text = stripTags(anchorHtml.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, ''));
  if (text) return text;
  return undefined;
}

function extractLabeledField(window: string, labels: string[]): string | undefined {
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
  }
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

function extractCompany(window: string, _title: string): string | undefined {
  const labeled = extractLabeledField(window, [
    'company',
    'company-name',
    'empresa',
    'employer',
    'organization',
    'nome-empresa',
  ]);
  if (labeled) return labeled;

  // Heurística: "Empresa: X" ou linha curta após título em estruturas simples
  const empresaLine = window.match(/(?:Empresa|Company)\s*[:-]\s*([^<\n\r]{2,120})/i);
  if (empresaLine?.[1]) {
    const v = normalizeWhitespace(stripTags(empresaLine[1]));
    if (v) return v;
  }

  // Fallback: tenta pegar um <span>/<p> curto que pareça nome de empresa (não localização/tag)
  const smallTexts = [
    ...window.matchAll(/<(?:span|p|div|small)[^>]*>([\s\S]*?)<\/(?:span|p|div|small)>/gi),
  ]
    .map((m) => normalizeWhitespace(stripTags(m[1] ?? '')))
    .filter((t) => t.length >= 2 && t.length <= 80);
  for (const t of smallTexts) {
    const n = stripAccents(t).toLowerCase();
    if (n === 'remoto' || n === 'home office' || n === 'hibrido' || n === 'presencial') continue;
    if (/^(ha|há)\s+\d+/.test(n)) continue;
    if (/\b(dia|dias|semana|semanas|mes|meses|hora|horas)\b/.test(n) && n.length < 20) continue;
    if (
      /\b(sao paulo|rio de janeiro|brasilia|belo horizonte|curitiba|porto alegre|recife|salvador|fortaleza|florianopolis|remoto)\b/.test(
        n,
      )
    )
      continue;
    if (/^(estagio|junior|pleno|senior|clt|pj|freelancer|trainee)$/i.test(n)) continue;
    // Ignora se parece título (muito longo) ou tag de skill (curta sem espaço pode ser skill, mas empresa também pode)
    // Preferimos a primeira ocorrência razoável que não seja óbvia.
    return t;
  }

  return undefined;
}

function extractLocation(window: string): string | undefined {
  const labeled = extractLabeledField(window, [
    'location',
    'company-location',
    'local',
    'cidade',
    'city',
    'place',
  ]);
  if (labeled) return labeled;

  // Padrão "Cidade - ST" / "Cidade/ST" / "Cidade - Remoto"
  const m = window.match(
    />\s*([^<\n]{2,80}?\s*[-/|]\s*(?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO|Remoto|Remote))\s*</i,
  );
  if (m?.[1]) {
    const v = normalizeWhitespace(stripTags(m[1]));
    if (v) return v;
  }
  // "Remoto" isolado como localização
  const remote = window.match(/>\s*(Remoto|Remote|Home Office)\s*</i);
  if (remote?.[1]) return normalizeWhitespace(remote[1]);
  return undefined;
}

function extractTags(window: string): string[] {
  const tags: string[] = [];
  const re =
    /<(?:span|a|div|li|button)[^>]*class="[^"]*(?:tag|badge|skill|stack|label|chip)[^"]*"[^>]*>([\s\S]*?)<\/(?:span|a|div|li|button)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(window)) !== null) {
    const v = normalizeWhitespace(stripTags(m[1] ?? ''));
    if (v && v.length <= 60) tags.push(v);
  }
  // data attributes de skills/tags
  const dataRe = /data-(?:skill|tag|stack|label)\s*=\s*"([^"]+)"/gi;
  while ((m = dataRe.exec(window)) !== null) {
    const v = normalizeWhitespace(decodeHtmlAttr(m[1] ?? ''));
    if (v && v.length <= 60) tags.push(v);
  }
  // dedupe preservando ordem
  const seen = new Set<string>();
  return tags.filter((t) => {
    const k = stripAccents(t).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function extractDateRaw(window: string): string | undefined {
  // <time datetime="...">...</time>
  const timeTag = window.match(/<time\b[^>]*datetime\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/i);
  const datetime = timeTag?.[1] ?? timeTag?.[2];
  if (datetime && datetime.trim()) return datetime.trim();

  const timeText = window.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i);
  if (timeText?.[1]) {
    const v = normalizeWhitespace(stripTags(timeText[1]));
    if (v) return v;
  }

  // texto relativo "Há 2 dias", "Hoje", "Ontem"
  const relative = window.match(
    /\b((?:h[áa]\s+\d+\s+(?:dia|dias|semana|semanas|m[eê]s|meses|hora|horas|minuto|minutos))|hoje|ontem)\b/i,
  );
  if (relative?.[1]) return normalizeWhitespace(relative[1]);

  // data absoluta
  const abs = window.match(/\b(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})\b/);
  if (abs?.[1]) return abs[1];

  return undefined;
}

function hasEmptyListMarker(html: string): boolean {
  const text = stripAccents(stripTags(html)).toLowerCase();
  return (
    text.includes('nenhuma vaga') ||
    text.includes('nenhum job') ||
    text.includes('nao encontramos vagas') ||
    text.includes('nao encontramos resultados') ||
    text.includes('sem vagas no momento') ||
    text.includes('no jobs found')
  );
}

function hasListingMarkers(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    lower.includes('/jobs/') ||
    lower.includes('job-list') ||
    lower.includes('vaga') ||
    /class="[^"]*(?:job|vaga|card-list)[^"]*"/i.test(html)
  );
}

function humanizeSlug(slug: string): string {
  // "desenvolvedor-react-junior-acme-sao-paulo" -> "Desenvolvedor react junior acme sao paulo"
  const words = slug.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words) return slug;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function parseSitemapXml(xml: string, baseUrl: string): ProgramathorRawPayload[] {
  const results: ProgramathorRawPayload[] = [];
  const seen = new Set<string>();

  // Captura blocos <url>...</url> para associar loc + lastmod quando houver
  const urlBlockRe = /<url\b[^>]*>([\s\S]*?)<\/url>/gi;
  let m: RegExpExecArray | null;
  let foundAnyBlock = false;

  while ((m = urlBlockRe.exec(xml)) !== null) {
    foundAnyBlock = true;
    const block = m[1] ?? '';
    const locMatch = block.match(/<loc>\s*([^<\s]+)\s*<\/loc>/i);
    if (!locMatch?.[1]) continue;
    const loc = decodeHtmlAttr(locMatch[1].trim());
    if (!looksLikeJobHref(loc)) continue;
    const slug = extractSlug(loc);
    if (!slug || seen.has(slug)) continue;

    const lastmodMatch = block.match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i);
    const lastmod = lastmodMatch?.[1]?.trim();
    const detailUrl = resolveUrl(baseUrl, loc);
    seen.add(slug);
    results.push({
      slug,
      detailUrl,
      title: humanizeSlug(slug),
      company: 'Não informada',
      ...(lastmod ? { postedAtRaw: lastmod } : {}),
      source: 'sitemap',
    });
  }

  // Fallback: sitemap simples só com <loc> soltos (sem <url> wrapper)
  if (!foundAnyBlock) {
    const locRe = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
    while ((m = locRe.exec(xml)) !== null) {
      const loc = decodeHtmlAttr((m[1] ?? '').trim());
      if (!looksLikeJobHref(loc)) continue;
      const slug = extractSlug(loc);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      results.push({
        slug,
        detailUrl: resolveUrl(baseUrl, loc),
        title: humanizeSlug(slug),
        company: 'Não informada',
        source: 'sitemap',
      });
    }
  }

  return results;
}

function parseListingHtml(html: string, pageUrl: string): ProgramathorRawPayload[] {
  const results: ProgramathorRawPayload[] = [];
  const seen = new Set<string>();

  const anchorRe = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>[\s\S]*?<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) !== null) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!looksLikeJobHref(href)) continue;

    const anchorHtml = m[0];
    const slug = extractSlug(href);
    if (!slug) continue;
    if (seen.has(slug)) continue;

    const detailUrl = resolveUrl(pageUrl, decodeHtmlAttr(href));
    const window = findCardWindow(html, anchorHtml, m.index);

    let title = extractTitleFromAnchor(anchorHtml);
    if (!title) {
      const h = window.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
      if (h?.[1]) title = stripTags(h[1]);
    }
    if (!title) continue;

    const titleNorm = stripAccents(title).toLowerCase();
    if (
      titleNorm === 'vagas' ||
      titleNorm === 'jobs' ||
      titleNorm === 'ver vaga' ||
      titleNorm === 'ver mais'
    )
      continue;

    const company = extractCompany(window, title) ?? 'Não informada';
    const location = extractLocation(window);
    const tags = extractTags(window);
    const postedAtRaw = extractDateRaw(window);

    // Descrição curta se existir no card
    const descMatch = window.match(
      /<(?:p|div)[^>]*class="[^"]*(?:description|descricao|resumo|summary|excerpt)[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div)>/i,
    );
    const descriptionRaw = descMatch?.[1] ? stripTags(descMatch[1]) : undefined;

    seen.add(slug);
    results.push({
      slug,
      detailUrl,
      title,
      company,
      ...(location ? { location } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(postedAtRaw ? { postedAtRaw } : {}),
      ...(descriptionRaw ? { descriptionRaw } : {}),
      source: 'html-card',
    });
  }

  if (results.length > 0) return results;

  // Nenhum item: distinguir lista vazia legítima de parse inesperado
  if (hasEmptyListMarker(html)) return [];
  if (!hasListingMarkers(html)) {
    throw new Error(
      'Programathor page does not look like a job listing (no listing markers found)',
    );
  }
  throw new Error('Programathor listing markers found but no job items could be parsed');
}

function matchesCriteria(job: ProgramathorRawPayload, criteria: DiscoverCriteria): boolean {
  const keywords = criteria.keywords.map((k) => k.trim()).filter(Boolean);
  if (keywords.length > 0) {
    const hay = stripAccents(
      `${job.title} ${job.company ?? ''} ${job.descriptionRaw ?? ''} ${job.location ?? ''} ${(job.tags ?? []).join(' ')}`,
    ).toLowerCase();
    const anyMatch = keywords.some((k) => hay.includes(stripAccents(k).toLowerCase()));
    if (!anyMatch) return false;
  }

  const locFilters = (criteria.locations ?? []).map((l) => l.trim()).filter((l) => l.length > 0);
  if (locFilters.length > 0) {
    const locHay = stripAccents(job.location ?? '').toLowerCase();
    const anyLoc = locFilters.some((l) => {
      const needle = stripAccents(l).toLowerCase();
      const city = needle.split(/[-/,]/)[0]?.trim() ?? needle;
      if (city.length === 0) return false;
      return locHay.includes(city);
    });
    if (!anyLoc) return false;
  }

  // workMode filter (best-effort): só aplica se conseguimos inferir
  const wantedModes = (criteria.workModes ?? []).map((m) => String(m).toLowerCase());
  if (wantedModes.length > 0) {
    const inferred = inferWorkModeFromRaw(job);
    if (inferred !== 'unknown') {
      const wantsRemote = wantedModes.includes('remote');
      const wantsHybrid = wantedModes.includes('hybrid');
      const wantsOnsite = wantedModes.includes('onsite');
      const ok =
        (inferred === 'remote' && wantsRemote) ||
        (inferred === 'hybrid' && wantsHybrid) ||
        (inferred === 'onsite' && wantsOnsite);
      if (!ok) return false;
    }
    // se unknown, não filtra (evita falso negativo)
  }

  // seniority filter (best-effort)
  const wantedSeniority = (criteria.seniorityLevels ?? []).map((s) => String(s).toLowerCase());
  if (wantedSeniority.length > 0) {
    const inferred = inferSeniorityFromRaw(job);
    if (inferred) {
      if (!wantedSeniority.includes(inferred)) return false;
    }
  }

  return true;
}

function toRawJob(item: ProgramathorRawPayload, fetchedAt: string): RawJob {
  const externalId = normalizeWhitespace(item.slug);
  const title = normalizeWhitespace(item.title);
  const company = normalizeWhitespace(item.company ?? 'Não informada');
  const url = item.detailUrl;

  if (!externalId) throw new Error('Job missing external id');
  if (!title) throw new Error(`Job ${externalId} missing title`);
  if (!url) throw new Error(`Job ${externalId} missing url`);

  const descriptionRaw = item.descriptionRaw ? normalizeText(item.descriptionRaw) : undefined;
  const locationRaw = item.location ? normalizeWhitespace(item.location) : undefined;
  const postedAtRaw = item.postedAtRaw ? normalizeWhitespace(item.postedAtRaw) : undefined;

  const payload: Record<string, unknown> = {
    slug: item.slug,
    detailUrl: item.detailUrl,
    source: item.source,
    ...(item.company ? { company: item.company } : {}),
    ...(item.location ? { location: item.location } : {}),
    ...(item.tags && item.tags.length > 0 ? { tags: item.tags } : {}),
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

function safeIsoFromRaw(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  // dd/mm/yyyy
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
  // Datetime com timezone explícita
  if (
    /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
      trimmed,
    )
  ) {
    const d = new Date(trimmed.replace(' ', 'T'));
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  // Não deriva de relativo ("Há 2 dias", "Hoje") — não determinístico sem relógio fixo.
  return undefined;
}

function inferWorkModeFromRaw(
  job: Pick<ProgramathorRawPayload, 'title' | 'descriptionRaw' | 'location' | 'tags'>,
): NormalizedJob['workMode'] {
  const tagsText = (job.tags ?? []).join(' ');
  const text = stripAccents(
    `${job.title} ${job.descriptionRaw ?? ''} ${job.location ?? ''} ${tagsText}`,
  ).toLowerCase();
  if (/\b(remoto|remote|home office|home-office|trabalho remoto|anywhere)\b/.test(text))
    return 'remote';
  if (/\b(hibrido|hybrid)\b/.test(text)) return 'hybrid';
  if (/\b(presencial|on-site|onsite)\b/.test(text)) return 'onsite';
  return 'unknown';
}

function inferSeniorityFromRaw(
  job: Pick<ProgramathorRawPayload, 'title' | 'descriptionRaw' | 'tags'>,
): NormalizedJob['seniorityLevel'] {
  const tagsText = (job.tags ?? []).join(' ');
  const t = stripAccents(`${job.title} ${job.descriptionRaw ?? ''} ${tagsText}`).toLowerCase();
  // Ordem importa: mais específico antes.
  if (/\b(estagio|estagiario|intern|internship)\b/.test(t)) return 'intern';
  if (/\b(trainee)\b/.test(t)) return 'junior';
  if (/\b(junior|jr)\b/.test(t)) return 'junior';
  if (/\b(pleno|pl|mid-level|mid level)\b/.test(t)) return 'mid';
  if (/\b(senior|sr)\b/.test(t)) return 'senior';
  if (/\b(lead|tech lead|lider|especialista|specialist|staff|principal)\b/.test(t)) return 'lead';
  return undefined;
}

function normalizeContractType(textHint: string): NormalizedJob['contractType'] {
  const t = stripAccents(textHint).toLowerCase();
  if (!t) return undefined;
  if (/\b(pj|pessoa juridica)\b/.test(t)) return 'pj';
  if (/\b(clt|efetivo)\b/.test(t)) return 'clt';
  if (/\b(estagio|estagiario|internship)\b/.test(t)) return 'internship';
  if (/\b(temporario|temporary)\b/.test(t)) return 'temporary';
  if (/\b(freelancer|freela|autonomo)\b/.test(t)) return 'contract';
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

async function fetchText(
  url: string,
  ctx: SourceContext,
  fetchImpl: typeof fetch,
  userAgent: string,
  accept: string,
): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        accept,
        'user-agent': userAgent,
      },
      signal: ctx.signal,
    });
  } catch (err) {
    if (ctx.signal.aborted) {
      throw taskAborted(ctx, 'Discovery aborted during fetch');
    }
    throw sourceUnavailable(ctx, 'Programathor request failed', err);
  }

  ensureNotAborted(ctx);

  if (!response.ok) {
    if (response.status === 429) {
      throw sourceRateLimited(ctx, `Programathor responded with HTTP ${response.status}`, {
        status: response.status,
      });
    }
    if (response.status >= 500) {
      throw sourceUnavailable(ctx, `Programathor responded with HTTP ${response.status}`, {
        status: response.status,
      });
    }
    // 4xx (não 429): contrato/página inesperada
    throw sourceParseFailed(ctx, `Programathor responded with HTTP ${response.status}`, {
      status: response.status,
    });
  }

  try {
    return await response.text();
  } catch (err) {
    if (ctx.signal.aborted) {
      throw taskAborted(ctx, 'Discovery aborted while reading response');
    }
    throw sourceParseFailed(ctx, 'Programathor response body could not be read', err);
  }
}

export function createProgramathorAdapter(
  options: ProgramathorAdapterOptions = {},
): JobSourceAdapter {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;

  if (typeof fetchImpl !== 'function') {
    throw new Error('createProgramathorAdapter: fetchImpl is not available');
  }

  return {
    id: 'programathor',
    name: 'Programathor',
    kind: 'scraper',
    supportsDiscovery: true,
    supportsApply: false,
    // Conservador (SSR público; respeitar origem).
    rateLimit: { maxRequestsPerMinute: 10, minDelayMs: 6000 },

    async discover(criteria: DiscoverCriteria, ctx: SourceContext): Promise<RawJob[]> {
      ensureNotAborted(ctx);

      const logger: Logger = ctx.logger;
      const mode = asString(ctx.config['discoveryMode']);
      const useSitemap = mode === 'sitemap' || ctx.config['useSitemap'] === true;

      let items: ProgramathorRawPayload[];
      let sourceUrl: string;

      if (useSitemap) {
        const sitemapPath = asString(ctx.config['sitemapUrl']) ?? '/sitemap.xml';
        sourceUrl = resolveUrl(baseUrl, sitemapPath);
        logger.info(
          { adapterId: 'programathor', taskRunId: ctx.taskRunId, url: sourceUrl, mode: 'sitemap' },
          'programathor.discover.start',
        );

        const xml = await fetchText(
          sourceUrl,
          ctx,
          fetchImpl,
          userAgent,
          'application/xml,text/xml,*/*',
        );
        ensureNotAborted(ctx);

        try {
          items = parseSitemapXml(xml, sourceUrl);
        } catch (err) {
          throw sourceParseFailed(ctx, 'Programathor sitemap XML has unexpected shape', err);
        }

        // Sitemap sem entradas /jobs pode ser índice; sinaliza parse inesperado apenas se não é XML reconhecível.
        // Se for XML mas sem jobs, retorna vazio (pode ser sitemap sem vagas) — mas preserva segurança:
        if (items.length === 0 && !/<(?:urlset|sitemapindex|loc)\b/i.test(xml)) {
          throw sourceParseFailed(ctx, 'Programathor sitemap response is not a valid sitemap XML');
        }
      } else {
        sourceUrl = buildListingUrl(baseUrl, criteria);
        logger.info(
          { adapterId: 'programathor', taskRunId: ctx.taskRunId, url: sourceUrl, mode: 'html' },
          'programathor.discover.start',
        );

        const html = await fetchText(
          sourceUrl,
          ctx,
          fetchImpl,
          userAgent,
          'text/html,application/xhtml+xml',
        );
        ensureNotAborted(ctx);

        try {
          items = parseListingHtml(html, sourceUrl);
        } catch (err) {
          throw sourceParseFailed(ctx, 'Programathor listing HTML has unexpected shape', err);
        }
      }

      // Filtro determinístico por critérios (query params são best-effort)
      const filtered = items.filter((item) => matchesCriteria(item, criteria));

      const limit = Math.min(Math.max(criteria.maxResults ?? DEFAULT_MAX_RESULTS, 1), MAX_LIMIT);
      const limited = filtered.slice(0, limit);

      const fetchedAt = new Date().toISOString();
      const rawJobs: RawJob[] = [];
      for (const item of limited) {
        try {
          rawJobs.push(toRawJob(item, fetchedAt));
        } catch (err) {
          throw sourceParseFailed(ctx, 'Programathor job item has unexpected shape', err);
        }
      }

      logger.info(
        { adapterId: 'programathor', taskRunId: ctx.taskRunId, count: rawJobs.length },
        'programathor.discover.done',
      );

      return rawJobs;
    },

    normalize(raw: RawJob): NormalizedJob {
      const payload = asRecord(raw.payload) as ProgramathorRawPayload | null;
      const urlCanonical = canonicalizeUrl(raw.url);
      const title = normalizeWhitespace(raw.title);
      const company = normalizeWhitespace(raw.company);
      const descriptionText = normalizeText(raw.descriptionRaw ?? '');
      const location = raw.locationRaw ? normalizeWhitespace(raw.locationRaw) : undefined;
      const tags = Array.isArray(payload?.tags)
        ? (payload?.tags as unknown[]).filter((t): t is string => typeof t === 'string')
        : [];
      const textHint = `${title} ${descriptionText} ${location ?? ''} ${tags.join(' ')}`;

      const workMode = inferWorkModeFromRaw({
        title,
        descriptionRaw: descriptionText,
        location,
        tags,
      });
      const seniorityLevel = inferSeniorityFromRaw({
        title,
        descriptionRaw: descriptionText,
        tags,
      });
      const contractType = normalizeContractType(textHint);
      const postedAt = safeIsoFromRaw(
        (raw.postedAtRaw ?? asString(payload?.postedAtRaw)) || undefined,
      );
      const requirementsText = extractRequirementsText(descriptionText);

      const fingerprint = computeFingerprint('programathor', urlCanonical);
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
        ...(contractType ? { contractType } : {}),
        ...(seniorityLevel ? { seniorityLevel } : {}),
        ...(postedAt ? { postedAt } : {}),
        descriptionText,
        ...(requirementsText ? { requirementsText } : {}),
      };
    },
  };
}

export type { ProgramathorAdapterOptions as CreateProgramathorAdapterOptions };
