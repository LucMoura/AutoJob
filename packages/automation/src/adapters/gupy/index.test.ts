import { describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '@autojob/shared';
import { createGupyAdapter } from './index.js';
import type { RawJob, SourceContext } from '../../types.js';

function makeLogger() {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function makeCtx(overrides: Partial<SourceContext> = {}): SourceContext {
  return {
    taskRunId: 'tr-1',
    jobSourceId: 'src-gupy',
    config: {},
    logger: makeLogger(),
    signal: new AbortController().signal,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const GUPY_FIXTURE = {
  data: [
    {
      id: 12345,
      name: 'Desenvolvedor(a) Júnior',
      companyName: 'ACME Tech',
      careerPageUrl: 'https://acme.gupy.io',
      description:
        '<p>Vaga para <strong>dev júnior</strong>.</p><p>Requisitos: React e TypeScript</p><p>Benefícios: VR</p>',
      city: 'São Paulo',
      state: 'SP',
      country: 'Brazil',
      workplaceType: 'hybrid',
      isRemoteWork: false,
      type: 'CLT',
      publishedDate: '2026-12-20T10:00:00.000Z',
    },
    {
      id: 999,
      jobName: 'Estágio em Dados',
      careerPageName: 'Dados SA',
      jobUrl: 'https://dados.gupy.io/jobs/999?utm_source=portal&ref=home#apply',
      description: 'Atuar com dados. Remoto.',
      city: 'Brasília',
      state: 'DF',
      workplaceType: 'remote',
      isRemoteWork: true,
      employmentType: 'Internship',
      createdAt: '2026-12-01T08:30:00Z',
    },
  ],
  pagination: { offset: 0, limit: 10, total: 2 },
};

describe('createGupyAdapter', () => {
  it('expõe metadados corretos e rateLimit conservador', () => {
    const adapter = createGupyAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(adapter.id).toBe('gupy');
    expect(adapter.name).toBe('Gupy');
    expect(adapter.kind).toBe('api');
    expect(adapter.supportsDiscovery).toBe(true);
    expect(adapter.supportsApply).toBe(false);
    expect(adapter.rateLimit.maxRequestsPerMinute).toBeGreaterThan(0);
    expect(adapter.rateLimit.maxRequestsPerMinute).toBeLessThanOrEqual(30);
    expect(adapter.rateLimit.minDelayMs).toBeGreaterThanOrEqual(1000);
  });

  it('discover mapeia results da API para RawJob[]', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(GUPY_FIXTURE));
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    const ctx = makeCtx();

    const jobs = await adapter.discover(
      {
        keywords: ['desenvolvedor', 'júnior'],
        locations: ['São Paulo - SP'],
        workModes: ['hybrid'],
        maxResults: 10,
      },
      ctx,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(calledUrl);
    expect(url.origin + url.pathname).toBe('https://portal.gupy.io/api/job-search/jobs');
    expect(url.searchParams.get('name')).toBe('desenvolvedor júnior');
    expect(url.searchParams.get('limit')).toBe('10');
    expect(url.searchParams.get('city')).toBe('São Paulo');
    expect(url.searchParams.get('state')).toBe('SP');
    expect(url.searchParams.get('workplaceType')).toBe('hybrid');

    const headers = init.headers as Record<string, string>;
    expect(headers['user-agent']).toContain('AutoJob');
    expect(headers['accept']).toContain('application/json');
    expect(init.signal).toBe(ctx.signal);

    expect(jobs).toHaveLength(2);

    const first = jobs[0] as RawJob;
    expect(first.externalId).toBe('12345');
    expect(first.title).toBe('Desenvolvedor(a) Júnior');
    expect(first.company).toBe('ACME Tech');
    expect(first.url).toBe('https://acme.gupy.io/jobs/12345');
    expect(first.locationRaw).toBe('São Paulo - SP, Brazil');
    expect(first.postedAtRaw).toBe('2026-12-20T10:00:00.000Z');
    expect(first.descriptionRaw).toContain('dev júnior');
    expect(first.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(first.payload).toMatchObject({ id: 12345 });

    const second = jobs[1] as RawJob;
    expect(second.externalId).toBe('999');
    expect(second.title).toBe('Estágio em Dados');
    expect(second.company).toBe('Dados SA');
    expect(second.url).toBe('https://dados.gupy.io/jobs/999?utm_source=portal&ref=home#apply');
    expect(second.locationRaw).toBe('Brasília - DF');
  });

  it('normalize é puro/determinístico e usa canonicalização/fingerprints', () => {
    const adapter = createGupyAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });

    const raw: RawJob = {
      externalId: '12345',
      url: 'https://ACME.gupy.io/jobs/12345/?utm_source=portal&gclid=abc#apply',
      title: '  Desenvolvedor(a)   Júnior  ',
      company: '  ACME   Tech  ',
      descriptionRaw: '<p>Requisitos: React e TypeScript</p><p>Benefícios: VR</p>',
      locationRaw: '  São   Paulo - SP  ',
      postedAtRaw: '2026-12-20T10:00:00.000Z',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      payload: {
        id: 12345,
        workplaceType: 'hybrid',
        isRemoteWork: false,
        type: 'CLT',
        publishedDate: '2026-12-20T10:00:00.000Z',
      },
    };

    const a = adapter.normalize(raw);
    const b = adapter.normalize({ ...raw, payload: { ...raw.payload } });

    expect(a).toEqual(b);
    expect(a.urlCanonical).toBe('https://acme.gupy.io/jobs/12345');
    expect(a.title).toBe('Desenvolvedor(a) Júnior');
    expect(a.company).toBe('ACME Tech');
    expect(a.location).toBe('São Paulo - SP');
    expect(a.workMode).toBe('hybrid');
    expect(a.contractType).toBe('clt');
    expect(a.seniorityLevel).toBe('junior');
    expect(a.postedAt).toBe('2026-12-20T10:00:00.000Z');
    expect(a.descriptionText).toBe('Requisitos: React e TypeScript Benefícios: VR');
    expect(a.requirementsText).toContain('React e TypeScript');
    expect(a.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(a.contentFingerprint).toMatch(/^[a-f0-9]{64}$/);

    // Mesmo conteúdo canônico => mesmo fingerprint
    const raw2: RawJob = { ...raw, url: 'https://acme.gupy.io/jobs/12345?fbclid=x' };
    expect(adapter.normalize(raw2).fingerprint).toBe(a.fingerprint);
  });

  it('normalize detecta workMode/seniority por heurística quando payload não informa', () => {
    const adapter = createGupyAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });
    const raw: RawJob = {
      externalId: 'x1',
      url: 'https://empresa.gupy.io/jobs/x1',
      title: 'Estágio em Engenharia de Software',
      company: 'Empresa X',
      descriptionRaw: 'Trabalho remoto com time distribuído. Requisitos: cursando graduação.',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      payload: {},
    };

    const normalized = adapter.normalize(raw);
    expect(normalized.workMode).toBe('remote');
    expect(normalized.seniorityLevel).toBe('intern');
  });

  it('não deriva postedAt de datetime sem timezone (determinismo JS-1)', () => {
    const adapter = createGupyAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });
    const raw: RawJob = {
      externalId: 'tz1',
      url: 'https://empresa.gupy.io/jobs/tz1',
      title: 'Dev',
      company: 'Empresa X',
      descriptionRaw: 'Desc',
      postedAtRaw: '2026-12-20T10:00:00',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      payload: {},
    };
    const a = adapter.normalize(raw);
    const b = adapter.normalize(raw);
    expect(a).toEqual(b);
    expect(a.postedAt).toBeUndefined();
    // date-only segue determinístico
    const c = adapter.normalize({ ...raw, postedAtRaw: '2026-12-20' });
    expect(c.postedAt).toBe('2026-12-20T00:00:00.000Z');
  });

  it('discover respeita sinal de abort (TASK_ABORTED)', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    const controller = new AbortController();
    const ctx = makeCtx({ signal: controller.signal });

    const promise = adapter.discover({ keywords: ['dev'] }, ctx);
    controller.abort();

    await expect(promise).rejects.toMatchObject({
      name: 'AutomationError',
      code: ErrorCode.TASK_ABORTED,
      retryable: false,
    });
  });

  it('discover lança TASK_ABORTED quando sinal já está abortado antes da chamada', async () => {
    const fetchMock = vi.fn();
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    const controller = new AbortController();
    controller.abort();

    await expect(
      adapter.discover({ keywords: ['dev'] }, makeCtx({ signal: controller.signal })),
    ).rejects.toMatchObject({
      code: ErrorCode.TASK_ABORTED,
      retryable: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('erro de rede => SOURCE_UNAVAILABLE (retryable)', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      name: 'AutomationError',
      code: ErrorCode.SOURCE_UNAVAILABLE,
      retryable: true,
    });
  });

  it('HTTP 5xx => SOURCE_UNAVAILABLE (retryable)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('oops', { status: 503 }));
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_UNAVAILABLE,
      retryable: true,
    });
  });

  it('HTTP 429 => SOURCE_RATE_LIMITED (retryable)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('rate limited', { status: 429 }));
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_RATE_LIMITED,
      retryable: true,
    });
  });

  it('JSON/shape inesperado => SOURCE_PARSE_FAILED', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ unexpected: true }));
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_PARSE_FAILED,
      retryable: false,
    });
  });

  it('JSON inválido => SOURCE_PARSE_FAILED', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_PARSE_FAILED,
      retryable: false,
    });
  });

  it('healthCheck retorna ok com latência quando endpoint responde 200 com shape válido', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ data: [] }));
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const result = await adapter.healthCheck(makeCtx());

    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(typeof result.latencyMs).toBe('number');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.reason).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(calledUrl);
    expect(url.searchParams.get('limit')).toBe('1');
  });

  it('healthCheck retorna falha quando endpoint responde erro HTTP', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('oops', { status: 503 }));
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const result = await adapter.healthCheck(makeCtx());

    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.reason).toContain('503');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('healthCheck retorna falha quando ocorre erro de rede', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const result = await adapter.healthCheck(makeCtx());

    expect(result.ok).toBe(false);
    expect(result.status).toBeUndefined();
    expect(result.reason).toContain('fetch failed');
  });

  it('healthCheck respeita abort (TASK_ABORTED)', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn();
    const adapter = createGupyAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.healthCheck(makeCtx({ signal: controller.signal }))).rejects.toMatchObject(
      {
        code: ErrorCode.TASK_ABORTED,
      },
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fallback: tenta segunda URL quando primeira falha com SOURCE_UNAVAILABLE', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('down', { status: 503 }))
      .mockResolvedValueOnce(jsonResponse(GUPY_FIXTURE));
    const adapter = createGupyAdapter({
      fetchImpl: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://primary.gupy.io/api/job-search/jobs',
      fallbackBaseUrl: 'https://fallback.gupy.io/api/job-search/jobs',
    });
    const ctx = makeCtx();

    const jobs = await adapter.discover({ keywords: ['dev'] }, ctx);

    expect(jobs).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [firstUrl] = fetchMock.mock.calls[0] as [string];
    const [secondUrl] = fetchMock.mock.calls[1] as [string];
    expect(firstUrl).toContain('https://primary.gupy.io/api/job-search/jobs');
    expect(secondUrl).toContain('https://fallback.gupy.io/api/job-search/jobs');
    expect(ctx.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        adapterId: 'gupy',
        fromBaseUrl: 'https://primary.gupy.io/api/job-search/jobs',
        nextBaseUrl: 'https://fallback.gupy.io/api/job-search/jobs',
      }),
      'gupy.discover.fallback',
    );
  });

  it('fallback: tenta segunda URL quando primeira falha com SOURCE_PARSE_FAILED', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ unexpected: true }))
      .mockResolvedValueOnce(jsonResponse(GUPY_FIXTURE));
    const adapter = createGupyAdapter({
      fetchImpl: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://primary.gupy.io/api/job-search/jobs',
      fallbackBaseUrl: 'https://fallback.gupy.io/api/job-search/jobs',
    });

    const jobs = await adapter.discover({ keywords: ['dev'] }, makeCtx());

    expect(jobs).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fallback: não tenta segunda URL quando erro é TASK_ABORTED', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn();
    const adapter = createGupyAdapter({
      fetchImpl: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://primary.gupy.io/api/job-search/jobs',
      fallbackBaseUrl: 'https://fallback.gupy.io/api/job-search/jobs',
    });

    await expect(
      adapter.discover({ keywords: ['dev'] }, makeCtx({ signal: controller.signal })),
    ).rejects.toMatchObject({
      code: ErrorCode.TASK_ABORTED,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fallback: sem fallbackBaseUrl, usa endpoint legado como fallback quando baseUrl é customizada', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockResolvedValueOnce(jsonResponse(GUPY_FIXTURE));
    const adapter = createGupyAdapter({
      fetchImpl: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://custom.gupy.io/api/job-search/jobs',
    });

    const jobs = await adapter.discover({ keywords: ['dev'] }, makeCtx());
    expect(jobs).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [secondUrl] = fetchMock.mock.calls[1] as [string];
    expect(secondUrl).toContain('https://portal.gupy.io/api/job-search/jobs');
  });
});
