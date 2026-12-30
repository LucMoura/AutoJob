import type {
  ApiErrorEnvelope,
  ApiListEnvelope,
  HealthDto,
  ResumeListItemDto,
  ResumeReviewDto,
  SettingsDto,
  SettingsInput,
} from '@autojob/shared';
import { MAX_RESUME_FILE_BYTES } from '@autojob/shared';

export { MAX_RESUME_FILE_BYTES };

export class ApiError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;
  requestId?: string;

  constructor(init: {
    code: string;
    message: string;
    status: number;
    details?: Record<string, unknown>;
    requestId?: string;
  }) {
    super(init.message);
    this.name = 'ApiError';
    this.code = init.code;
    this.status = init.status;
    this.details = init.details;
    this.requestId = init.requestId;
  }
}

export function getApiToken(): string {
  const token = (import.meta.env.VITE_API_TOKEN as string | undefined) ?? '';
  return token.trim();
}

export function hasApiToken(): boolean {
  return getApiToken().length > 0;
}

function authHeaders(): HeadersInit {
  const token = getApiToken();
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

async function parseJsonSafe(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function asErrorEnvelope(payload: unknown): ApiErrorEnvelope | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;
  if (!p.error || typeof p.error !== 'object') return null;
  const e = p.error as Record<string, unknown>;
  if (typeof e.code !== 'string' || typeof e.message !== 'string') return null;
  return payload as ApiErrorEnvelope;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 15000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const headers = new Headers(init.headers);
    // don't set content-type for FormData
    const auth = authHeaders();
    for (const [k, v] of Object.entries(auth)) headers.set(k, v);

    let res: Response;
    try {
      res = await fetch(path, { ...init, headers, signal: controller.signal });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw new ApiError({
          code: 'NETWORK_ERROR',
          message: 'A requisição demorou demais ou foi cancelada.',
          status: 0,
        });
      }
      throw new ApiError({
        code: 'NETWORK_ERROR',
        message: 'Não foi possível conectar à API local (http://127.0.0.1:3000).',
        status: 0,
      });
    }

    const payload = await parseJsonSafe(res);

    // Health special case: 503 returns {data: HealthDto}
    const isHealth = path.startsWith('/api/v1/health');
    if (
      isHealth &&
      (res.status === 200 || res.status === 503) &&
      payload &&
      typeof payload === 'object'
    ) {
      const p = payload as { data?: HealthDto };
      if (p.data && typeof p.data === 'object') return p.data as T;
    }

    if (!res.ok) {
      const env = asErrorEnvelope(payload);
      if (env) {
        throw new ApiError({
          code: env.error.code,
          message: env.error.message || 'Erro na solicitação.',
          status: res.status,
          details: env.error.details,
          requestId: env.error.requestId,
        });
      }
      throw new ApiError({
        code: 'HTTP_ERROR',
        message: `Erro HTTP ${res.status}.`,
        status: res.status,
      });
    }

    if (payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>;
      // list envelope
      if (Array.isArray(p.data) && p.meta && typeof p.meta === 'object') {
        return payload as T;
      }
      if ('data' in p) return p.data as T;
    }
    // fallback (should not happen)
    return payload as T;
  } finally {
    clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
  }
}

export function getHealth(signal?: AbortSignal) {
  return apiFetch<HealthDto>('/api/v1/health', { method: 'GET' }, { timeoutMs: 5000, signal });
}

export function listResumes(page = 1, pageSize = 20, signal?: AbortSignal) {
  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  return apiFetch<ApiListEnvelope<ResumeListItemDto>>(
    `/api/v1/resumes?${qs.toString()}`,
    { method: 'GET' },
    { signal },
  );
}

export function getCurrentResume(signal?: AbortSignal) {
  return apiFetch<ResumeReviewDto>('/api/v1/resumes/current', { method: 'GET' }, { signal });
}

export function getResume(id: string, signal?: AbortSignal) {
  return apiFetch<ResumeReviewDto>(
    `/api/v1/resumes/${encodeURIComponent(id)}`,
    { method: 'GET' },
    { signal },
  );
}

export async function uploadResume(file: File, signal?: AbortSignal): Promise<ResumeReviewDto> {
  const form = new FormData();
  form.append('file', file);
  // do NOT set content-type
  return apiFetch<ResumeReviewDto>(
    '/api/v1/resumes',
    { method: 'POST', body: form },
    { timeoutMs: 60000, signal },
  );
}

export function patchResumeReview(id: string, body: unknown, signal?: AbortSignal) {
  return apiFetch<ResumeReviewDto>(
    `/api/v1/resumes/${encodeURIComponent(id)}/review`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    { signal },
  );
}

export function confirmResume(id: string, expectedRevision: number, signal?: AbortSignal) {
  return apiFetch<ResumeReviewDto>(
    `/api/v1/resumes/${encodeURIComponent(id)}/confirm`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision }),
    },
    { signal },
  );
}

export function getSettings(signal?: AbortSignal) {
  return apiFetch<SettingsDto>('/api/v1/settings', { method: 'GET' }, { signal });
}

export function putSettings(input: SettingsInput, signal?: AbortSignal) {
  return apiFetch<SettingsDto>(
    '/api/v1/settings',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    { signal },
  );
}
