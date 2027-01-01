import { describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '@autojob/shared';
import { createProgramathorAdapter } from './index.js';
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
    taskRunId: 'tr-prog-1',
    jobSourceId: 'src-programathor',
    config: {},
    logger: makeLogger(),
    signal: new AbortController().signal,
    ...overrides,
  };
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function xmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  });
}

const PROGRAMATHOR_LISTING_FIXTURE = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Vagas de emprego para programadores - Programathor</title>
</head>
<body>
  <main>
    <h1>Vagas</h1>
    <div class="jobs-list">
      <div class="cell-list card-job">
        <a href="/jobs/desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp" class="job-link">
          <h3>Desenvolvedor Frontend Júnior</h3>
        </a>
        <div class="company-name">ACME Tech</div>
        <div class="company-location">São Paulo - SP</div>
        <div class="tags">
          <span class="tag">Remoto</span>
          <span class="tag">Júnior</span>
          <span class="tag skill">React</span>
        </div>
        <span class="date">Há 2 dias</span>
      </div>

      <div class="cell-list card-job">
        <a href="https://programathor.com.br/jobs/estagio-em-desenvolvimento-web-dados-sa-brasilia-df?utm_source=site#apply">
          <h3>Estágio em Desenvolvimento Web</h3>
        </a>
        <span class="company-name">Dados SA</span>
        <span class="company-location">Brasília - DF</span>
        <span class="tag">Presencial</span>
        <span class="tag">Estágio</span>
        <time datetime="2026-12-20">20/12/2026</time>
      </div>

      <div class="cell-list card-job">
        <a href="/jobs/desenvolvedor-backend-pleno-cloud-co-remoto">
          <h3>Desenvolvedor Backend Pleno</h3>
        </a>
        <div class="company-name">Cloud Co</div>
        <div class="company-location">Remoto</div>
        <div class="tags">
          <span class="tag">Remoto</span>
          <span class="tag">Pleno</span>
          <span class="tag">Node.js</span>
        </div>
        <span class="date">Há 5 dias</span>
      </div>

      <!-- link de navegação que NÃO deve ser capturado -->
      <a href="/jobs?page=2" class="pagination">Próxima</a>
      <a href="/jobs" class="pagination">Início</a>
    </div>
  </main>
</body>
</html>`;

const PROGRAMATHOR_EMPTY_FIXTURE = `<!doctype html>
<html><head><title>Vagas - Programathor</title></head>
<body>
  <main class="jobs-list">
    <p class="empty">Nenhuma vaga encontrada para sua busca.</p>
  </main>
</body></html>`;

const PROGRAMATHOR_SITEMAP_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://programathor.com.br/</loc>
    <lastmod>2026-12-01</lastmod>
  </url>
  <url>
    <loc>https://programathor.com.br/jobs/desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp</loc>
    <lastmod>2026-12-26</lastmod>
  </url>
  <url>
    <loc>https://programathor.com.br/jobs/estagio-em-desenvolvimento-web-dados-sa-brasilia-df</loc>
    <lastmod>2026-12-20</lastmod>
  </url>
  <url>
    <loc>https://programathor.com.br/jobs?page=2</loc>
  </url>
</urlset>`;

describe('createProgramathorAdapter', () => {
  it('expõe metadados corretos e rateLimit conservador', () => {
    const adapter = createProgramathorAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(adapter.id).toBe('programathor');
    expect(adapter.name).toBe('Programathor');
    expect(adapter.kind).toBe('scraper');
    expect(adapter.supportsDiscovery).toBe(true);
    expect(adapter.supportsApply).toBe(false);
    expect(adapter.rateLimit.maxRequestsPerMinute).toBeGreaterThan(0);
    expect(adapter.rateLimit.maxRequestsPerMinute).toBeLessThanOrEqual(30);
    expect(adapter.rateLimit.minDelayMs).toBeGreaterThanOrEqual(1000);
  });

  it('discover mapeia HTML SSR da listagem /jobs para RawJob[]', async () => {
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse(PROGRAMATHOR_LISTING_FIXTURE));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    const ctx = makeCtx();

    const jobs = await adapter.discover({ keywords: [] }, ctx);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://programathor.com.br/jobs');

    const headers = init.headers as Record<string, string>;
    expect(headers['user-agent']).toContain('AutoJob');
    expect(headers['accept']).toContain('text/html');
    expect(init.signal).toBe(ctx.signal);

    expect(jobs).toHaveLength(3);

    const first = jobs[0] as RawJob;
    expect(first.externalId).toBe('desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp');
    expect(first.title).toBe('Desenvolvedor Frontend Júnior');
    expect(first.company).toBe('ACME Tech');
    expect(first.url).toBe(
      'https://programathor.com.br/jobs/desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp',
    );
    expect(first.locationRaw).toBe('São Paulo - SP');
    expect(first.postedAtRaw).toBe('Há 2 dias');
    expect(first.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(first.payload).toMatchObject({
      slug: 'desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp',
      source: 'html-card',
    });
    expect(first.payload['tags']).toEqual(expect.arrayContaining(['Remoto', 'Júnior', 'React']));

    const second = jobs[1] as RawJob;
    expect(second.externalId).toBe('estagio-em-desenvolvimento-web-dados-sa-brasilia-df');
    expect(second.title).toBe('Estágio em Desenvolvimento Web');
    expect(second.company).toBe('Dados SA');
    expect(second.locationRaw).toBe('Brasília - DF');
    // prefere datetime do <time>
    expect(second.postedAtRaw).toBe('2026-12-20');
    expect(second.url).toBe(
      'https://programathor.com.br/jobs/estagio-em-desenvolvimento-web-dados-sa-brasilia-df?utm_source=site#apply',
    );

    const third = jobs[2] as RawJob;
    expect(third.externalId).toBe('desenvolvedor-backend-pleno-cloud-co-remoto');
    expect(third.company).toBe('Cloud Co');
    expect(third.locationRaw).toBe('Remoto');
  });

  it('usa query params básicos (page, q) e filtra por keywords localmente', async () => {
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse(PROGRAMATHOR_LISTING_FIXTURE));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const jobs = await adapter.discover(
      { keywords: ['frontend', 'júnior'], cursor: '2', maxResults: 10 },
      makeCtx(),
    );

    const [calledUrl] = fetchMock.mock.calls[0] as [string];
    const url = new URL(calledUrl);
    expect(url.origin + url.pathname).toBe('https://programathor.com.br/jobs');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('q')).toBe('frontend júnior');

    // filtro local: só o card que bate "frontend"/"júnior"
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.externalId).toBe('desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp');
  });

  it('filtra por localização e limita maxResults', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(htmlResponse(PROGRAMATHOR_LISTING_FIXTURE)));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const brasilia = await adapter.discover(
      { keywords: [], locations: ['Brasília - DF'] },
      makeCtx(),
    );
    expect(brasilia).toHaveLength(1);
    expect(brasilia[0]?.externalId).toBe('estagio-em-desenvolvimento-web-dados-sa-brasilia-df');

    const limited = await adapter.discover({ keywords: [], maxResults: 2 }, makeCtx());
    expect(limited).toHaveLength(2);
  });

  it('retorna [] quando a listagem está vazia (marcador explícito)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse(PROGRAMATHOR_EMPTY_FIXTURE));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const jobs = await adapter.discover({ keywords: [] }, makeCtx());
    expect(jobs).toEqual([]);
  });

  it('discover via sitemap (discoveryMode=sitemap) extrai URLs de jobs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(xmlResponse(PROGRAMATHOR_SITEMAP_FIXTURE));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    const ctx = makeCtx({ config: { discoveryMode: 'sitemap' } });

    const jobs = await adapter.discover({ keywords: [] }, ctx);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://programathor.com.br/sitemap.xml');
    const headers = init.headers as Record<string, string>;
    expect(headers['accept']).toContain('xml');

    // ignora home e link de paginação; pega só /jobs/<slug>
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      externalId: 'desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp',
      url: 'https://programathor.com.br/jobs/desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp',
      postedAtRaw: '2026-12-26',
    });
    expect(jobs[0]?.title).toContain('Desenvolvedor frontend junior');
    expect(jobs[0]?.company).toBe('Não informada');
    expect(jobs[0]?.payload).toMatchObject({ source: 'sitemap' });

    expect(jobs[1]).toMatchObject({
      externalId: 'estagio-em-desenvolvimento-web-dados-sa-brasilia-df',
      postedAtRaw: '2026-12-20',
    });
  });

  it('discover via sitemap respeita sitemapUrl customizado e filtro por keywords', async () => {
    const fetchMock = vi.fn().mockResolvedValue(xmlResponse(PROGRAMATHOR_SITEMAP_FIXTURE));
    const adapter = createProgramathorAdapter({
      fetchImpl: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://programathor.com.br/',
    });

    const jobs = await adapter.discover(
      { keywords: ['estagio'] },
      makeCtx({ config: { useSitemap: true, sitemapUrl: '/custom-sitemap.xml' } }),
    );

    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(
      'https://programathor.com.br/custom-sitemap.xml',
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.externalId).toBe('estagio-em-desenvolvimento-web-dados-sa-brasilia-df');
  });

  it('normalize é puro/determinístico e usa canonicalização/fingerprints', () => {
    const adapter = createProgramathorAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });

    const raw: RawJob = {
      externalId: 'desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp',
      url: 'https://programathor.com.br/jobs/desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp?utm_source=google&gclid=abc#apply',
      title: '  Desenvolvedor   Frontend Júnior  ',
      company: '  ACME   Tech  ',
      descriptionRaw:
        '<p>Vaga remota.</p><p>Requisitos: React e TypeScript</p><p>Benefícios: VR</p>',
      locationRaw: '  São   Paulo - SP  ',
      postedAtRaw: '2026-12-20',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      payload: {
        slug: 'desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp',
        source: 'html-card',
        tags: ['Remoto', 'Júnior', 'React'],
      },
    };

    const a = adapter.normalize(raw);
    const b = adapter.normalize({
      ...raw,
      payload: { ...(raw.payload as Record<string, unknown>) },
    });

    expect(a).toEqual(b);
    expect(a.urlCanonical).toBe(
      'https://programathor.com.br/jobs/desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp',
    );
    expect(a.title).toBe('Desenvolvedor Frontend Júnior');
    expect(a.company).toBe('ACME Tech');
    expect(a.location).toBe('São Paulo - SP');
    expect(a.workMode).toBe('remote');
    expect(a.seniorityLevel).toBe('junior');
    expect(a.postedAt).toBe('2026-12-20T00:00:00.000Z');
    expect(a.descriptionText).toBe('Vaga remota. Requisitos: React e TypeScript Benefícios: VR');
    expect(a.requirementsText).toContain('React e TypeScript');
    expect(a.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(a.contentFingerprint).toMatch(/^[a-f0-9]{64}$/);

    const raw2: RawJob = {
      ...raw,
      url: 'https://programathor.com.br/jobs/desenvolvedor-frontend-junior-acme-tech-sao-paulo-sp?fbclid=x',
    };
    expect(adapter.normalize(raw2).fingerprint).toBe(a.fingerprint);
  });

  it('normalize infere seniority/workMode por tags e não deriva postedAt relativo', () => {
    const adapter = createProgramathorAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });
    const raw: RawJob = {
      externalId: 'estagio-em-desenvolvimento-web-dados-sa-brasilia-df',
      url: 'https://programathor.com.br/jobs/estagio-em-desenvolvimento-web-dados-sa-brasilia-df',
      title: 'Estágio em Desenvolvimento Web',
      company: 'Dados SA',
      locationRaw: 'Brasília - DF',
      descriptionRaw: 'Atuar com desenvolvimento web.',
      postedAtRaw: 'Há 2 dias',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      payload: { tags: ['Presencial', 'Estágio'], source: 'html-card' },
    };

    const a = adapter.normalize(raw);
    const b = adapter.normalize({
      ...raw,
      payload: { tags: ['Presencial', 'Estágio'], source: 'html-card' },
    });
    expect(a).toEqual(b);
    expect(a.seniorityLevel).toBe('intern');
    expect(a.workMode).toBe('onsite');
    expect(a.postedAt).toBeUndefined(); // relativo => não determinístico
  });

  it('discover respeita sinal de abort (TASK_ABORTED) durante fetch', async () => {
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

    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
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
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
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
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      name: 'AutomationError',
      code: ErrorCode.SOURCE_UNAVAILABLE,
      retryable: true,
    });
  });

  it('HTTP 5xx => SOURCE_UNAVAILABLE (retryable)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('oops', { status: 503 }));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_UNAVAILABLE,
      retryable: true,
    });
  });

  it('HTTP 429 => SOURCE_RATE_LIMITED (retryable)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('rate limited', { status: 429 }));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_RATE_LIMITED,
      retryable: true,
    });
  });

  it('HTML/shape inesperado => SOURCE_PARSE_FAILED', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(htmlResponse('<html><body><p>ok</p></body></html>'));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_PARSE_FAILED,
      retryable: false,
    });
  });

  it('sitemap inválido => SOURCE_PARSE_FAILED', async () => {
    const fetchMock = vi.fn().mockResolvedValue(xmlResponse('not xml at all'));
    const adapter = createProgramathorAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(
      adapter.discover({ keywords: [] }, makeCtx({ config: { discoveryMode: 'sitemap' } })),
    ).rejects.toMatchObject({
      code: ErrorCode.SOURCE_PARSE_FAILED,
      retryable: false,
    });
  });
});
