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

const DEFAULT_BASE_URL = 'https://portal.gupy.io/api/job-search/jobs';
const DEFAULT_USER_AGENT = 'AutoJob/0.1 (discovery; +https://github.com/autojob/autojob)';
const DEFAULT_MAX_RESULTS = 50;
const MAX_LIMIT = 100;

export interface GupyAdapterOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  fallbackBaseUrl?: string;
  userAgent?: string;
}

export interface GupyHealthResult {
  ok: boolean;
  latencyMs: number;
  status?: number;
  reason?: string;
}

/** Shape defensivo do job retornado pela API pública do Gupy (não oficial). */
interface GupyApiJob {
  id?: number | string;
  jobId?: number | string;
  name?: string;
  jobName?: string;
  companyId?: number;
  companyName?: string;
  careerPageName?: string;
  careerPageUrl?: string;
  jobUrl?: string;
  publishedJobUrl?: string;
  description?: string;
  city?: string;
  state?: string;
  country?: string;
  workplaceType?: string;
  isRemoteWork?: boolean | null;
  type?: string;
  employmentType?: string;
  publishedDate?: string;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

interface GupyApiResponse {
  data?: unknown;
  results?: unknown;
  jobs?: unknown;
  pagination?: { offset?: number; limit?: number; total?: number };
  total?: number;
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

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function pickFirstString(...values: unknown[]): string | undefined {
  for (const v of values) {
    const s = asString(v);
    if (s) return s;
  }
  return undefined;
}

function taskAborted(ctx: SourceContext, message = 'Task aborted'): AutomationError {
  return new AutomationError({
    code: ErrorCode.TASK_ABORTED,
    message,
    statusCode: 409,
    retryable: false,
    details: {
      adapterId: 'gupy',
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
      adapterId: 'gupy',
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
      adapterId: 'gupy',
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
      adapterId: 'gupy',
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

function toGupyWorkplaceType(mode: string): string | undefined {
  const m = mode.toLowerCase();
  if (m === 'remote') return 'remote';
  if (m === 'hybrid') return 'hybrid';
  if (m === 'onsite' || m === 'on-site' || m === 'on_site') return 'on-site';
  return undefined;
}

function buildSearchParams(criteria: DiscoverCriteria): URLSearchParams {
  const params = new URLSearchParams();
  const keywords = criteria.keywords.map((k) => k.trim()).filter(Boolean);
  if (keywords.length > 0) {
    // API aceita termo em `name` (busca textual). Juntamos termos para uma query simples.
    params.set('name', keywords.join(' '));
  }

  const limit = Math.min(Math.max(criteria.maxResults ?? DEFAULT_MAX_RESULTS, 1), MAX_LIMIT);
  params.set('limit', String(limit));

  const offset = parseOffset(criteria.cursor);
  if (offset > 0) params.set('offset', String(offset));

  // Localização: melhor esforço. Se informado, envia como `city` (a API filtra por cidade).
  const location = (criteria.locations ?? []).map((l) => l.trim()).find(Boolean);
  if (location) {
    // Heurística simples: "Cidade - UF" ou "Cidade/UF" ou "Cidade, UF"
    const m = location.match(/^(.+?)\s*[-/,]\s*([A-Za-z]{2})$/);
    const city = m?.[1]?.trim();
    const state = m?.[2]?.trim().toUpperCase();
    if (city && state) {
      params.set('city', city);
      params.set('state', state);
    } else {
      params.set('city', location);
    }
  }

  // workMode: se exatamente 1 modo mapeável, filtra; se múltiplos, não filtra (amplia recall).
  const modes = (criteria.workModes ?? [])
    .map((m) => toGupyWorkplaceType(String(m)))
    .filter((m): m is string => Boolean(m));
  const uniqueModes = [...new Set(modes)];
  const singleMode = uniqueModes.length === 1 ? uniqueModes[0] : undefined;
  if (singleMode) {
    params.set('workplaceType', singleMode);
    if (singleMode === 'remote') params.set('isRemoteWork', 'true');
  }

  return params;
}

function parseOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const n = Number(cursor);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function extractJobs(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const rec = asRecord(payload);
  if (!rec) throw new Error('Response is not an object or array');

  for (const key of ['data', 'results', 'jobs']) {
    const candidate = rec[key];
    if (Array.isArray(candidate)) return candidate;
    // Algumas variações aninham em data.jobs
    const nested = asRecord(candidate);
    if (nested && Array.isArray(nested['jobs'])) return nested['jobs'] as unknown[];
    if (nested && Array.isArray(nested['data'])) return nested['data'] as unknown[];
  }

  // Shape inesperado: objeto sem lista reconhecível.
  throw new Error('Response missing jobs array (expected data/results/jobs)');
}

function buildJobUrl(job: GupyApiJob): string | undefined {
  const direct = pickFirstString(job.jobUrl, job.publishedJobUrl);
  if (direct) return direct;
  const careerPageUrl = asString(job.careerPageUrl);
  const id = pickFirstString(job.id, job.jobId);
  if (careerPageUrl && id) {
    const base = careerPageUrl.replace(/\/+$/, '');
    return `${base}/jobs/${encodeURIComponent(id)}`;
  }
  if (id) {
    // Fallback estável para URL pública de visualização (pode redirecionar).
    return `https://portal.gupy.io/job-view/${encodeURIComponent(id)}`;
  }
  return undefined;
}

function buildLocationRaw(job: GupyApiJob): string | undefined {
  const city = asString(job.city);
  const state = asString(job.state);
  const country = asString(job.country);
  const parts = [city, state].filter(Boolean);
  if (parts.length > 0) {
    const loc = parts.join(' - ');
    // Evita duplicar país quando já presente
    if (country && !loc.toLowerCase().includes(country.toLowerCase())) {
      return `${loc}, ${country}`;
    }
    return loc;
  }
  return country;
}

function mapToRawJob(item: unknown, fetchedAt: string): RawJob {
  const rec = asRecord(item);
  if (!rec) throw new Error('Job item is not an object');
  const job = rec as GupyApiJob;

  const externalId = pickFirstString(job.id, job.jobId);
  const title = pickFirstString(job.name, job.jobName);
  const company = pickFirstString(job.companyName, job.careerPageName);
  const url = buildJobUrl(job);

  if (!externalId) throw new Error('Job missing external id');
  if (!title) throw new Error(`Job ${externalId} missing title`);
  if (!company) throw new Error(`Job ${externalId} missing company`);
  if (!url) throw new Error(`Job ${externalId} missing url`);

  const descriptionRaw = asString(job.description);
  const locationRaw = buildLocationRaw(job);
  const postedAtRaw = pickFirstString(job.publishedDate, job.createdAt);

  return {
    externalId,
    url,
    title,
    company,
    ...(descriptionRaw ? { descriptionRaw } : {}),
    ...(locationRaw ? { locationRaw } : {}),
    ...(postedAtRaw ? { postedAtRaw } : {}),
    fetchedAt,
    payload: rec,
  };
}

function normalizeWorkMode(job: GupyApiJob, textHint: string): NormalizedJob['workMode'] {
  const workplaceType = (asString(job.workplaceType) ?? '').toLowerCase();
  const isRemote = asBoolean(job.isRemoteWork);
  if (isRemote === true || workplaceType === 'remote' || workplaceType === 'remoto') return 'remote';
  if (workplaceType === 'hybrid' || workplaceType === 'hibrido' || workplaceType === 'híbrido') return 'hybrid';
  if (workplaceType === 'on-site' || workplaceType === 'onsite' || workplaceType === 'presencial') return 'onsite';

  const t = stripAccents(textHint).toLowerCase();
  if (/\b(remoto|remote|home office|home-office|trabalho remoto)\b/.test(t)) return 'remote';
  if (/\b(hibrido|hybrid)\b/.test(t)) return 'hybrid';
  if (/\b(presencial|on-site|onsite)\b/.test(t)) return 'onsite';
  return 'unknown';
}

function normalizeSeniority(title: string, description: string): NormalizedJob['seniorityLevel'] {
  const t = stripAccents(`${title} ${description}`).toLowerCase();
  // Ordem importa: mais específico antes.
  if (/\b(estagio|estagiario|intern)\b/.test(t)) return 'intern';
  if (/\b(trainee)\b/.test(t)) return 'junior'; // enum não tem trainee; aproximação conservadora
  if (/\b(junior|jr)\b/.test(t)) return 'junior';
  if (/\b(pleno|mid-level|mid level|pl)\b/.test(t)) return 'mid';
  if (/\b(senior|sr)\b/.test(t)) return 'senior';
  if (/\b(especialista|specialist|staff|principal)\b/.test(t)) return 'lead';
  return undefined;
}

function normalizeContractType(job: GupyApiJob): NormalizedJob['contractType'] {
  const raw = (pickFirstString(job.type, job.employmentType) ?? '').toLowerCase();
  const t = stripAccents(raw);
  if (!t) return undefined;
  if (t.includes('clt') || t.includes('efetiv')) return 'clt';
  if (t.includes('pj') || t.includes('juridica')) return 'pj';
  if (t.includes('estag')) return 'internship';
  if (t.includes('tempor')) return 'temporary';
  if (t.includes('freela') || t.includes('autonom')) return 'contract';
  if (t.includes('associat')) return 'contract';
  return 'unknown';
}

function extractRequirementsText(descriptionText: string): string | undefined {
  if (!descriptionText) return undefined;
  // Heurística simples: captura a partir de um heading comum de requisitos até o próximo heading conhecido ou fim.
  const match = descriptionText.match(
    /(?:requisitos(?: e qualificações| e qualificacoes)?|qualificações|qualificacoes|requirements|o que esperamos de você|o que esperamos de voce|o que você precisa ter|o que voce precisa ter)[:\s-]*(.+?)(?:\b(?:benefícios|beneficios|o que oferecemos|responsabilidades|atividades|sobre a vaga|etapas do processo|informações adicionais|informacoes adicionais)\b|$)/i,
  );
  if (!match) return undefined;
  const req = normalizeWhitespace(match[1] ?? '');
  return req.length > 0 ? req : undefined;
}

function safeIsoFromRaw(value: string | undefined): string | undefined {
  if (!value) return undefined;
  // Só aceita formatos determinísticos/inequívocos (ISO-like). Não tenta "há 2 dias".
  const trimmed = value.trim();
  // YYYY-MM-DD (date-only) é determinístico (UTC midnight).
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  // Datetime só quando há timezone explícito (Z ou ±HH:MM) — evita parse dependente do TZ local.
  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) {
    const d = new Date(trimmed.replace(' ', 'T'));
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return undefined;
}

function isFallbackEligible(err: unknown): boolean {
  if (!(err instanceof AutomationError)) return false;
  return (
    err.code === ErrorCode.SOURCE_UNAVAILABLE ||
    err.code === ErrorCode.SOURCE_PARSE_FAILED ||
    err.code === ErrorCode.SOURCE_RATE_LIMITED
  );
}

async function discoverFromBaseUrl(
  baseUrl: string,
  criteria: DiscoverCriteria,
  ctx: SourceContext,
  fetchImpl: typeof fetch,
  userAgent: string,
): Promise<RawJob[]> {
  ensureNotAborted(ctx);

  const params = buildSearchParams(criteria);
  const url = `${baseUrl}?${params.toString()}`;
  const logger: Logger = ctx.logger;

  logger.info({ adapterId: 'gupy', taskRunId: ctx.taskRunId, url }, 'gupy.discover.start');

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': userAgent,
      },
      signal: ctx.signal,
    });
  } catch (err) {
    if (ctx.signal.aborted) {
      throw taskAborted(ctx, 'Discovery aborted during fetch');
    }
    throw sourceUnavailable(ctx, 'Gupy request failed', err);
  }

  ensureNotAborted(ctx);

  if (!response.ok) {
    if (response.status === 429) {
      throw sourceRateLimited(
        ctx,
        `Gupy responded with HTTP ${response.status}`,
        { status: response.status },
      );
    }
    if (response.status >= 500) {
      throw sourceUnavailable(
        ctx,
        `Gupy responded with HTTP ${response.status}`,
        { status: response.status },
      );
    }
    // 4xx (não 429): shape/contrato inesperado ou requisição rejeitada — parse/contract failure.
    throw sourceParseFailed(
      ctx,
      `Gupy responded with HTTP ${response.status}`,
      { status: response.status },
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (err) {
    if (ctx.signal.aborted) {
      throw taskAborted(ctx, 'Discovery aborted while reading response');
    }
    throw sourceParseFailed(ctx, 'Gupy response is not valid JSON', err);
  }

  let items: unknown[];
  try {
    items = extractJobs(payload);
  } catch (err) {
    throw sourceParseFailed(ctx, 'Gupy response shape is unexpected', err);
  }

  const fetchedAt = new Date().toISOString();
  const rawJobs: RawJob[] = [];
  for (const item of items) {
    try {
      rawJobs.push(mapToRawJob(item, fetchedAt));
    } catch (err) {
      // Item malformado: falha de parse (shape inesperado) — não silenciar.
      throw sourceParseFailed(ctx, 'Gupy job item has unexpected shape', err);
    }
  }

  logger.info(
    { adapterId: 'gupy', taskRunId: ctx.taskRunId, count: rawJobs.length },
    'gupy.discover.done',
  );

  return rawJobs;
}

export interface GupyAdapterWithHealth extends JobSourceAdapter {
  healthCheck(ctx: SourceContext): Promise<GupyHealthResult>;
}

export function createGupyAdapter(options: GupyAdapterOptions = {}): GupyAdapterWithHealth {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const baseUrls = [baseUrl];
  if (options.fallbackBaseUrl) {
    baseUrls.push(options.fallbackBaseUrl);
  } else if (baseUrl !== DEFAULT_BASE_URL) {
    baseUrls.push(DEFAULT_BASE_URL);
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('createGupyAdapter: fetchImpl is not available');
  }

  const adapter: GupyAdapterWithHealth = {
    id: 'gupy',
    name: 'Gupy',
    kind: 'api',
    supportsDiscovery: true,
    supportsApply: false,
    // Conservador (endpoint não oficial; respeitar origem).
    rateLimit: { maxRequestsPerMinute: 20, minDelayMs: 3000 },

    async discover(criteria: DiscoverCriteria, ctx: SourceContext): Promise<RawJob[]> {
      let lastError: unknown;
      for (let i = 0; i < baseUrls.length; i++) {
        const currentBaseUrl = baseUrls[i]!;
        try {
          return await discoverFromBaseUrl(currentBaseUrl, criteria, ctx, fetchImpl, userAgent);
        } catch (err) {
          lastError = err;
          const hasNext = i < baseUrls.length - 1;
          if (!hasNext || !isFallbackEligible(err) || ctx.signal.aborted) {
            throw err;
          }
          const errInfo =
            err instanceof AutomationError
              ? { code: err.code, message: err.message }
              : { message: String(err) };
          ctx.logger.warn(
            {
              adapterId: 'gupy',
              taskRunId: ctx.taskRunId,
              fromBaseUrl: currentBaseUrl,
              nextBaseUrl: baseUrls[i + 1],
              error: errInfo,
            },
            'gupy.discover.fallback',
          );
        }
      }
      throw lastError instanceof Error ? lastError : new Error('Gupy discover failed');
    },

    normalize(raw: RawJob): NormalizedJob {
      const payload = asRecord(raw.payload) as GupyApiJob | null;
      const urlCanonical = canonicalizeUrl(raw.url);
      const title = normalizeWhitespace(raw.title);
      const company = normalizeWhitespace(raw.company);
      const descriptionText = normalizeText(raw.descriptionRaw ?? '');
      const location = raw.locationRaw ? normalizeWhitespace(raw.locationRaw) : undefined;
      const textHint = `${title} ${descriptionText} ${location ?? ''}`;

      const workMode = normalizeWorkMode(payload ?? {}, textHint);
      const seniorityLevel = normalizeSeniority(title, descriptionText);
      const contractType = normalizeContractType(payload ?? {});
      const postedAt = safeIsoFromRaw(pickFirstString(raw.postedAtRaw, payload?.publishedDate, payload?.createdAt));
      const requirementsText = extractRequirementsText(descriptionText);

      const fingerprint = computeFingerprint('gupy', urlCanonical);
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

    async healthCheck(ctx: SourceContext): Promise<GupyHealthResult> {
      ensureNotAborted(ctx);
      const url = `${baseUrl}?limit=1`;
      const startedAt = Date.now();
      try {
        const response = await fetchImpl(url, {
          method: 'GET',
          headers: {
            accept: 'application/json',
            'user-agent': userAgent,
          },
          signal: ctx.signal,
        });
        const latencyMs = Date.now() - startedAt;
        if (!response.ok) {
          return {
            ok: false,
            latencyMs,
            status: response.status,
            reason: `HTTP ${response.status}`,
          };
        }
        // validação leve do shape para considerar "ok"
        try {
          const payload = (await response.json()) as unknown;
          extractJobs(payload);
        } catch (err) {
          if (ctx.signal.aborted) {
            throw taskAborted(ctx, 'Health check aborted while reading response');
          }
          return {
            ok: false,
            latencyMs,
            status: response.status,
            reason: err instanceof Error ? err.message : 'Invalid JSON/shape',
          };
        }
        return { ok: true, latencyMs, status: response.status };
      } catch (err) {
        if (ctx.signal.aborted) {
          throw taskAborted(ctx, 'Health check aborted');
        }
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          reason: err instanceof Error ? err.message : String(err),
        };
      }
    },
  };

  return adapter;
}

export type { GupyAdapterOptions as CreateGupyAdapterOptions };
