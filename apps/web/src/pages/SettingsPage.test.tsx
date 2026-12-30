import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './SettingsPage';

const settingsDto = {
  killSwitch: false,
  discovery: { enabled: true, intervalMinutes: 60 },
  matching: {
    weights: {
      required_skills: 0.4,
      preferred_skills: 0.1,
      experience_years: 0.15,
      education: 0.1,
      languages: 0.1,
      location_workmode: 0.1,
      certifications: 0.05,
    },
    eligibleThreshold: 70,
    reviewThreshold: 50,
  },
  apply: { mode: 'approved', dailyLimit: 10, pausedQueues: [] },
  tailoring: {
    maxExperiences: 4,
    maxBulletsPerExperience: 4,
    maxSkillsListed: 20,
    includeProjects: true,
    includeCertifications: true,
    orderExperiencesBy: 'relevance',
  },
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('VITE_API_TOKEN', 'test-token');
  });

  it('carrega e salva settings sem updatedAt no payload', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: settingsDto }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ data: { ...settingsDto, updatedAt: '2026-01-02T00:00:00.000Z' } }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );

    expect(
      await screen.findByLabelText('Kill switch global (pausa ações automáticas)'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const putCall = fetchMock.mock.calls[1];
    expect(putCall[0]).toBe('/api/v1/settings');
    const init = putCall[1] as RequestInit;
    expect(init.method).toBe('PUT');
    const body = JSON.parse(String(init.body));
    expect(body.updatedAt).toBeUndefined();
    expect(body.discovery.intervalMinutes).toBe(60);
    expect(body.matching.weights.required_skills).toBe(0.4);
    expect(await screen.findByText('Configurações salvas.')).toBeInTheDocument();
  });

  it('mostra erro de validação (issues) quando 400', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: settingsDto }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () =>
          JSON.stringify({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'inválido',
              requestId: 'req_1',
              details: {
                issues: [{ path: 'matching.reviewThreshold', message: 'must be <= eligible' }],
              },
            },
          }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );
    await screen.findByLabelText('Kill switch global (pausa ações automáticas)');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));

    expect(await screen.findByText('Não foi possível salvar as configurações')).toBeInTheDocument();
    expect(screen.getAllByText(/matching\.reviewThreshold/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/must be <= eligible/).length).toBeGreaterThan(0);
  });

  it('sem VITE_API_TOKEN mostra orientação e não chama fetch', async () => {
    vi.stubEnv('VITE_API_TOKEN', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Token de acesso ausente ou inválido')).toBeInTheDocument();
    expect(screen.getByText(/VITE_API_TOKEN/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
