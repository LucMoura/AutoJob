import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ControlPage } from './ControlPage';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

const settings = {
  killSwitch: false,
  discovery: { enabled: true, intervalMinutes: 60 },
  matching: {
    weights: {
      required_skills: 0.3,
      preferred_skills: 0.15,
      experience_years: 0.15,
      education: 0.1,
      languages: 0.1,
      location_workmode: 0.1,
      certifications: 0.1,
    },
    eligibleThreshold: 70,
    reviewThreshold: 50,
  },
  apply: { mode: 'manual', dailyLimit: 10, pausedQueues: [] },
  tailoring: {
    maxExperiences: 5,
    maxBulletsPerExperience: 4,
    maxSkillsListed: 20,
    includeProjects: true,
    includeCertifications: true,
    orderExperiencesBy: 'relevance',
  },
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const session = {
  id: 'ps-1',
  adapterId: 'gupy',
  userDataDir: 'platform-sessions/gupy',
  status: 'valid',
  lastCheckedAt: '2026-01-01T00:00:00.000Z',
  lockedAt: null,
  lockedByTaskRunId: null,
  notes: 'ok',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function mockFetchByUrl(
  map: Record<string, (init?: RequestInit) => { status: number; body: unknown }>,
) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    const key = Object.keys(map).find((k) => url.startsWith(k));
    if (!key)
      return jsonResponse(404, {
        error: { code: 'NOT_FOUND', message: 'no mock', requestId: 'r' },
      });
    const res = map[key](_init);
    return jsonResponse(res.status, res.body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('ControlPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('VITE_API_TOKEN', 'test-token');
  });

  it('renderiza controles e sessões', async () => {
    const fetchMock = mockFetchByUrl({
      '/api/v1/settings': () => ({ status: 200, body: { data: settings } }),
      '/api/v1/platform-sessions': () => ({ status: 200, body: { data: [session] } }),
    });

    render(
      <MemoryRouter>
        <ControlPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Candidatura (apply)')).toBeInTheDocument();
    expect(screen.getByText('Ativa (não pausada)')).toBeInTheDocument();
    expect(screen.getByText('Desativado')).toBeInTheDocument();
    expect(screen.getByText('gupy')).toBeInTheDocument();
    expect(screen.getByText('Válida')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('pausa e retoma apply', async () => {
    const pausedSettings = { ...settings, apply: { ...settings.apply, pausedQueues: ['apply'] } };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/v1/settings') return jsonResponse(200, { data: settings });
      if (url === '/api/v1/platform-sessions') return jsonResponse(200, { data: [] });
      if (url === '/api/v1/control/apply/pause') return jsonResponse(200, { data: pausedSettings });
      if (url === '/api/v1/control/apply/resume') return jsonResponse(200, { data: settings });
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no', requestId: 'r' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ControlPage />
      </MemoryRouter>,
    );

    await screen.findByText('Ativa (não pausada)');
    await userEvent.click(screen.getByRole('button', { name: 'Pausar apply' }));

    expect(await screen.findByText('Pausada')).toBeInTheDocument();
    expect(screen.getByText('Fila de candidatura pausada (apply).')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Retomar apply' }));
    expect(await screen.findByText('Ativa (não pausada)')).toBeInTheDocument();
  });

  it('ativa kill switch', async () => {
    const ksOn = { ...settings, killSwitch: true };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/v1/settings') return jsonResponse(200, { data: settings });
      if (url === '/api/v1/platform-sessions') return jsonResponse(200, { data: [] });
      if (url === '/api/v1/control/kill-switch') return jsonResponse(200, { data: ksOn });
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no', requestId: 'r' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ControlPage />
      </MemoryRouter>,
    );

    await screen.findByText('Desativado');
    await userEvent.click(screen.getByRole('button', { name: 'Ativar kill switch' }));

    expect(await screen.findByText('Ativado (bloqueia operações)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desativar kill switch' })).toBeInTheDocument();
  });

  it('salva sessão de plataforma via formulário', async () => {
    const created = {
      ...session,
      id: 'ps-2',
      adapterId: 'linkedin',
      status: 'unknown',
      notes: null,
      lastCheckedAt: null,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/v1/settings') return jsonResponse(200, { data: settings });
      if (url === '/api/v1/platform-sessions' && (!init || init.method === 'GET'))
        return jsonResponse(200, { data: [] });
      if (url === '/api/v1/platform-sessions/linkedin' && init?.method === 'PUT')
        return jsonResponse(200, { data: created });
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no', requestId: 'r' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ControlPage />
      </MemoryRouter>,
    );

    await screen.findByText('Nenhuma sessão registrada.');
    await userEvent.type(screen.getByLabelText('Adapter ID *'), 'linkedin');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar sessão' }));

    expect(await screen.findByText('linkedin')).toBeInTheDocument();
    expect(screen.getByText('Sessão "linkedin" salva.')).toBeInTheDocument();
  });

  it('sem token mostra orientação e não chama fetch', async () => {
    vi.stubEnv('VITE_API_TOKEN', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ControlPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Token de acesso não configurado')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
