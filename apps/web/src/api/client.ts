import type {
  ApiErrorEnvelope,
  ApiListEnvelope,
  ApplicationDto,
  HealthDto,
  JobAnalysisDto,
  ResumeListItemDto,
  ResumeReviewDto,
  SettingsDto,
  SettingsInput,
  TaskRunDto,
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

// Job shape returned by GET /api/v1/jobs (flat DB-backed DTO).
export interface JobApiItem {
  id: string;
  jobSourceId: string;
  externalId: string;
  title: string;
  company: string;
  urlRaw: string;
  urlCanonical: string;
  fingerprint: string;
  contentFingerprint: string;
  location: string | null;
  workMode: string;
  contractType: string | null;
  seniorityLevel: string | null;
  postedAt: string | null;
  descriptionText: string | null;
  requirementsText: string | null;
  status: string;
  firstSeenAt?: string;
  lastSeenAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface JobAnalysisApiResult extends JobAnalysisDto {
  profileId?: string;
  requirements?: unknown;
  matches?: unknown;
  profileSnapshotHash?: string;
  taxonomyVersion?: string;
  warnings?: unknown;
  createdAt?: string;
}

export function listJobs(
  params: { page?: number; pageSize?: number; status?: string; q?: string } = {},
  signal?: AbortSignal,
) {
  const qs = new URLSearchParams();
  qs.set('page', String(params.page ?? 1));
  qs.set('pageSize', String(params.pageSize ?? 20));
  if (params.status) qs.set('status', params.status);
  if (params.q) qs.set('q', params.q);
  return apiFetch<ApiListEnvelope<JobApiItem>>(
    `/api/v1/jobs?${qs.toString()}`,
    { method: 'GET' },
    { signal },
  );
}

export function analyzeJob(id: string, signal?: AbortSignal) {
  return apiFetch<JobAnalysisApiResult>(
    `/api/v1/jobs/${encodeURIComponent(id)}/analyze`,
    { method: 'POST' },
    { timeoutMs: 60000, signal },
  );
}

export function listTaskRuns(
  params: { page?: number; pageSize?: number; status?: string; queue?: string } = {},
  signal?: AbortSignal,
) {
  const qs = new URLSearchParams();
  qs.set('page', String(params.page ?? 1));
  qs.set('pageSize', String(params.pageSize ?? 20));
  if (params.status) qs.set('status', params.status);
  if (params.queue) qs.set('queue', params.queue);
  return apiFetch<ApiListEnvelope<TaskRunDto>>(
    `/api/v1/task-runs?${qs.toString()}`,
    { method: 'GET' },
    { signal },
  );
}

export interface PlatformSessionApiItem {
  id: string;
  adapterId: string;
  userDataDir: string;
  status: 'unknown' | 'valid' | 'expired' | 'locked' | 'error' | string;
  lastCheckedAt: string | null;
  lockedAt: string | null;
  lockedByTaskRunId: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export function listApplications(
  params: { page?: number; pageSize?: number; status?: string; jobId?: string } = {},
  signal?: AbortSignal,
) {
  const qs = new URLSearchParams();
  qs.set('page', String(params.page ?? 1));
  qs.set('pageSize', String(params.pageSize ?? 20));
  if (params.status) qs.set('status', params.status);
  if (params.jobId) qs.set('jobId', params.jobId);
  return apiFetch<ApiListEnvelope<ApplicationDto>>(
    `/api/v1/applications?${qs.toString()}`,
    { method: 'GET' },
    { signal },
  );
}

export function confirmApplication(
  id: string,
  body: {
    confirmation: {
      method: 'success_marker' | 'success_url' | 'email_receipt' | 'application_listed' | 'none';
      evidenceUrl?: string;
      note?: string;
    };
  },
  signal?: AbortSignal,
) {
  return apiFetch<ApplicationDto>(
    `/api/v1/applications/${encodeURIComponent(id)}/confirm`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    { signal },
  );
}

export function failApplication(id: string, body: { reason?: string } = {}, signal?: AbortSignal) {
  return apiFetch<ApplicationDto>(
    `/api/v1/applications/${encodeURIComponent(id)}/fail`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    { signal },
  );
}

export function approveApplication(id: string, signal?: AbortSignal) {
  return apiFetch<ApplicationDto>(
    `/api/v1/applications/${encodeURIComponent(id)}/approve`,
    { method: 'POST' },
    { signal },
  );
}

export function runApplication(id: string, signal?: AbortSignal) {
  return apiFetch<{ applicationId: string; queued: boolean; queue: string; jobId: string }>(
    `/api/v1/applications/${encodeURIComponent(id)}/run`,
    { method: 'POST' },
    { signal },
  );
}

export function listPlatformSessions(signal?: AbortSignal) {
  return apiFetch<PlatformSessionApiItem[]>(
    '/api/v1/platform-sessions',
    { method: 'GET' },
    { signal },
  );
}

export function upsertPlatformSession(
  adapterId: string,
  body: {
    status?: 'unknown' | 'valid' | 'expired' | 'locked' | 'error';
    userDataDir?: string;
    notes?: string | null;
  },
  signal?: AbortSignal,
) {
  return apiFetch<PlatformSessionApiItem>(
    `/api/v1/platform-sessions/${encodeURIComponent(adapterId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    { signal },
  );
}

export function pauseApply(reason?: string, signal?: AbortSignal) {
  return apiFetch<SettingsDto>(
    '/api/v1/control/apply/pause',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reason ? { reason } : {}),
    },
    { signal },
  );
}

export function resumeApply(signal?: AbortSignal) {
  return apiFetch<SettingsDto>(
    '/api/v1/control/apply/resume',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    },
    { signal },
  );
}

export function setKillSwitch(enabled: boolean, signal?: AbortSignal) {
  return apiFetch<SettingsDto>(
    '/api/v1/control/kill-switch',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    },
    { signal },
  );
}
