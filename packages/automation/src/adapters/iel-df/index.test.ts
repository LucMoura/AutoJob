import { describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '@autojob/shared';
import { createIelDfAdapter } from './index.js';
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
    taskRunId: 'tr-iel-1',
    jobSourceId: 'src-iel-df',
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

const IEL_DF_FIXTURE = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Vagas - IEL DF</title>
</head>
<body>
  <main>
    <h1>Oportunidades em Brasília</h1>
    <ul class="lista-vagas">
      <li class="vaga-card" data-codigo="1001">
        <a class="vaga-link" href="/DF/vaga/1001/estagiario-em-administracao">
          <h3 class="titulo-vaga">Estagiário em Administração</h3>
        </a>
        <div class="empresa">Confederação Exemplo</div>
        <div class="local">Brasília - DF</div>
        <div class="data">28/12/2026</div>
        <p class="descricao">Apoio administrativo. Requisitos: cursando ensino superior. Benefícios: bolsa.</p>
      </li>

      <li class="vaga-card">
        <a href="https://carreiras.iel.org.br/DF/vaga/1002/analista-de-dados-junior?utm_source=site#detalhe">
          <h3>Analista de Dados Júnior</h3>
        </a>
        <span class="empresa">Instituto Dados</span>
        <span class="local">Brasília - DF</span>
        <span class="publicacao">Data: 2026-12-20</span>
      </li>

      <li class="vaga-card" data-codigo="1003">
        <a href="/DF/vaga/1003/desenvolvedor-frontend-pleno">
          <h3>Desenvolvedor Frontend Pleno</h3>
        </a>
        <span class="empresa">Tech Brasília LTDA</span>
        <span class="local">Brasília - DF</span>
        <span class="data">15/11/2026</span>
      </li>
    </ul>
  </main>
</body>
</html>`;

const IEL_EMPTY_FIXTURE = `<!doctype html>
<html><head><title>Vagas - IEL DF</title></head>
<body>
  <main class="lista-vagas">
    <p class="mensagem">Nenhuma vaga encontrada no momento.</p>
  </main>
</body></html>`;

const IEL_JSONLD_FIXTURE = `<!doctype html>
<html><head>
  <title>Vagas</title>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "JobPosting",
        "title": "Estágio em Direito",
        "url": "https://carreiras.iel.org.br/DF/vaga/2001/estagio-em-direito",
        "identifier": { "value": "2001" },
        "hiringOrganization": { "@type": "Organization", "name": "Escritório Legal" },
        "jobLocation": { "address": { "addressLocality": "Brasília", "addressRegion": "DF" } },
        "datePosted": "2026-12-10",
        "description": "Atuar com apoio jurídico. Requisitos: cursando direito. Benefícios: bolsa."
      }
    ]
  }
  </script>
</head><body><div id="app"></div></body></html>`;

describe('createIelDfAdapter', () => {
  it('expõe metadados corretos e rateLimit conservador', () => {
    const adapter = createIelDfAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(adapter.id).toBe('iel-df');
    expect(adapter.name).toBe('IEL Carreiras (DF)');
    expect(adapter.kind).toBe('scraper');
    expect(adapter.supportsDiscovery).toBe(true);
    expect(adapter.supportsApply).toBe(false);
    expect(adapter.rateLimit.maxRequestsPerMinute).toBeGreaterThan(0);
    expect(adapter.rateLimit.maxRequestsPerMinute).toBeLessThanOrEqual(30);
    expect(adapter.rateLimit.minDelayMs).toBeGreaterThanOrEqual(1000);
  });

  it('discover mapeia HTML SSR para RawJob[] (default DF)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse(IEL_DF_FIXTURE));
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    const ctx = makeCtx();

    const jobs = await adapter.discover({ keywords: [] }, ctx);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://carreiras.iel.org.br/DF');

    const headers = init.headers as Record<string, string>;
    expect(headers['user-agent']).toContain('AutoJob');
    expect(headers['accept']).toContain('text/html');
    expect(init.signal).toBe(ctx.signal);

    expect(jobs).toHaveLength(3);

    const first = jobs[0] as RawJob;
    expect(first.externalId).toBe('1001');
    expect(first.title).toBe('Estagiário em Administração');
    expect(first.company).toBe('Confederação Exemplo');
    expect(first.url).toBe('https://carreiras.iel.org.br/DF/vaga/1001/estagiario-em-administracao');
    expect(first.locationRaw).toBe('Brasília - DF');
    expect(first.postedAtRaw).toBe('28/12/2026');
    expect(first.descriptionRaw).toContain('Apoio administrativo');
    expect(first.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(first.payload).toMatchObject({ code: '1001', source: 'html-card' });

    const second = jobs[1] as RawJob;
    expect(second.externalId).toBe('1002');
    expect(second.title).toBe('Analista de Dados Júnior');
    expect(second.company).toBe('Instituto Dados');
    expect(second.url).toBe(
      'https://carreiras.iel.org.br/DF/vaga/1002/analista-de-dados-junior?utm_source=site#detalhe',
    );
    expect(second.postedAtRaw).toBe('2026-12-20');
  });

  it('suporta UF via config e via criteria.locations', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(htmlResponse(IEL_EMPTY_FIXTURE)));
    const adapter = createIelDfAdapter({
      fetchImpl: fetchMock as unknown as typeof fetch,
      baseUrl: 'https://carreiras.iel.org.br/',
    });

    await adapter.discover({ keywords: [] }, makeCtx({ config: { uf: 'sp' } }));
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://carreiras.iel.org.br/SP');

    fetchMock.mockClear();
    await adapter.discover({ keywords: [], locations: ['Goiânia - GO'] }, makeCtx());
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://carreiras.iel.org.br/GO');
  });

  it('filtra por keywords e limita maxResults', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(htmlResponse(IEL_DF_FIXTURE)));
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const onlyAdmin = await adapter.discover(
      { keywords: ['administracao'], maxResults: 10 },
      makeCtx(),
    );
    expect(onlyAdmin).toHaveLength(1);
    expect(onlyAdmin[0]?.externalId).toBe('1001');

    const limited = await adapter.discover({ keywords: [], maxResults: 2 }, makeCtx());
    expect(limited).toHaveLength(2);
  });

  it('suporta cursor de página como query param', async () => {
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse(IEL_EMPTY_FIXTURE));
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await adapter.discover({ keywords: [], cursor: '2' }, makeCtx());
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://carreiras.iel.org.br/DF?page=2');
  });

  it('normalize é puro/determinístico e usa canonicalização/fingerprints', () => {
    const adapter = createIelDfAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });

    const raw: RawJob = {
      externalId: '1001',
      url: 'https://carreiras.iel.org.br/DF/vaga/1001/estagiario-em-administracao?utm_source=site&gclid=abc#detalhe',
      title: '  Estagiário   em Administração  ',
      company: '  Confederação   Exemplo  ',
      descriptionRaw: '<p>Requisitos: cursando ensino superior</p><p>Benefícios: bolsa.</p>',
      locationRaw: '  Brasília  -  DF  ',
      postedAtRaw: '28/12/2026',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      payload: { code: '1001', source: 'html-card' },
    };

    const a = adapter.normalize(raw);
    const b = adapter.normalize({ ...raw, payload: { ...raw.payload } });

    expect(a).toEqual(b);
    expect(a.urlCanonical).toBe(
      'https://carreiras.iel.org.br/DF/vaga/1001/estagiario-em-administracao',
    );
    expect(a.title).toBe('Estagiário em Administração');
    expect(a.company).toBe('Confederação Exemplo');
    expect(a.location).toBe('Brasília - DF');
    expect(a.workMode).toBe('unknown');
    expect(a.seniorityLevel).toBe('intern');
    expect(a.postedAt).toBe('2026-12-28T00:00:00.000Z');
    expect(a.descriptionText).toBe('Requisitos: cursando ensino superior Benefícios: bolsa.');
    expect(a.requirementsText).toContain('cursando ensino superior');
    expect(a.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(a.contentFingerprint).toMatch(/^[a-f0-9]{64}$/);

    const raw2: RawJob = {
      ...raw,
      url: 'https://carreiras.iel.org.br/DF/vaga/1001/estagiario-em-administracao?fbclid=x',
    };
    expect(adapter.normalize(raw2).fingerprint).toBe(a.fingerprint);
  });

  it('normalize detecta workMode por heurística e postedAt ISO', () => {
    const adapter = createIelDfAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });
    const raw: RawJob = {
      externalId: 'r1',
      url: 'https://carreiras.iel.org.br/DF/vaga/3001/dev-remoto',
      title: 'Desenvolvedor Júnior',
      company: 'Empresa X',
      descriptionRaw: 'Vaga remota para trabalho home office. Requisitos: React.',
      locationRaw: 'Brasília - DF',
      postedAtRaw: '2026-12-01T10:00:00Z',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      payload: {},
    };

    const normalized = adapter.normalize(raw);
    expect(normalized.workMode).toBe('remote');
    expect(normalized.seniorityLevel).toBe('junior');
    expect(normalized.postedAt).toBe('2026-12-01T10:00:00.000Z');
  });

  it('não deriva postedAt de texto relativo (determinismo)', () => {
    const adapter = createIelDfAdapter({ fetchImpl: vi.fn() as unknown as typeof fetch });
    const raw: RawJob = {
      externalId: 'r2',
      url: 'https://carreiras.iel.org.br/DF/vaga/3002/vaga',
      title: 'Analista',
      company: 'Empresa Y',
      descriptionRaw: 'Descrição',
      postedAtRaw: 'há 2 dias',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      payload: {},
    };

    const a = adapter.normalize(raw);
    const b = adapter.normalize(raw);
    expect(a).toEqual(b);
    expect(a.postedAt).toBeUndefined();
  });

  it('retorna [] quando a listagem está vazia (marcador explícito)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse(IEL_EMPTY_FIXTURE));
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const jobs = await adapter.discover({ keywords: [] }, makeCtx());
    expect(jobs).toEqual([]);
  });

  it('suporta JSON-LD JobPosting como fallback/entrada estruturada', async () => {
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse(IEL_JSONLD_FIXTURE));
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    const jobs = await adapter.discover({ keywords: [] }, makeCtx());
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      externalId: '2001',
      title: 'Estágio em Direito',
      company: 'Escritório Legal',
      url: 'https://carreiras.iel.org.br/DF/vaga/2001/estagio-em-direito',
      locationRaw: 'Brasília - DF',
      postedAtRaw: '2026-12-10',
    });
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

    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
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
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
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
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      name: 'AutomationError',
      code: ErrorCode.SOURCE_UNAVAILABLE,
      retryable: true,
    });
  });

  it('HTTP 5xx => SOURCE_UNAVAILABLE (retryable)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('oops', { status: 503 }));
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_UNAVAILABLE,
      retryable: true,
    });
  });

  it('HTTP 429 => SOURCE_RATE_LIMITED (retryable)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('rate limited', { status: 429 }));
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_RATE_LIMITED,
      retryable: true,
    });
  });

  it('HTML inesperado (sem marcadores de listagem) => SOURCE_PARSE_FAILED', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        htmlResponse('<html><body><h1>Login</h1><form>Entre</form></body></html>'),
      );
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: ['dev'] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_PARSE_FAILED,
      retryable: false,
    });
  });

  it('marcadores de vaga presentes mas item não parseável => SOURCE_PARSE_FAILED', async () => {
    const broken = `<!doctype html><html><body>
      <div class="vaga-card"><a href="/DF/vaga/999/slug"></a></div>
    </body></html>`;
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse(broken));
    const adapter = createIelDfAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(adapter.discover({ keywords: [] }, makeCtx())).rejects.toMatchObject({
      code: ErrorCode.SOURCE_PARSE_FAILED,
      retryable: false,
    });
  });
});
