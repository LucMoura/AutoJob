import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobsPage } from './JobsPage';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

const job = {
  id: '11111111-1111-1111-1111-111111111111',
  jobSourceId: 'src-1',
  externalId: 'ext-1',
  title: 'Desenvolvedor Frontend',
  company: 'ACME',
  urlRaw: 'https://example.com/job/1',
  urlCanonical: 'https://example.com/job/1',
  fingerprint: 'fp',
  contentFingerprint: 'cfp',
  location: 'Remoto',
  workMode: 'remote',
  contractType: 'clt',
  seniorityLevel: 'mid',
  postedAt: null,
  descriptionText: 'desc',
  requirementsText: null,
  status: 'discovered',
  firstSeenAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: '2026-01-02T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

describe('JobsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('VITE_API_TOKEN', 'test-token');
  });

  it('renderiza lista de vagas', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse(200, {
        data: [job],
        meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <JobsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Desenvolvedor Frontend')).toBeInTheDocument();
    expect(screen.getByText('ACME')).toBeInTheDocument();
    expect(screen.getByText('Descoberta')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Analisar vaga Desenvolvedor Frontend' }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/jobs?page=1&pageSize=20',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('analisa vaga e exibe score', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [job],
          meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(201, {
          data: {
            id: 'a1',
            jobId: job.id,
            score: 82.4,
            eligibility: 'eligible',
            breakdown: { total: 82.4, dimensions: [] },
            matched: [],
            partial: [],
            missing: [],
            blockers: [],
            explanation: 'ok',
            matcherVersion: '1',
            computedAt: '2026-01-02T00:00:00.000Z',
          },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <JobsPage />
      </MemoryRouter>,
    );

    await screen.findByText('Desenvolvedor Frontend');
    await userEvent.click(
      screen.getByRole('button', { name: 'Analisar vaga Desenvolvedor Frontend' }),
    );

    expect(await screen.findByText('82%')).toBeInTheDocument();
    expect(screen.getByText('Elegível')).toBeInTheDocument();
    // status updated locally
    expect(screen.getByText('Analisada')).toBeInTheDocument();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/v1/jobs/${job.id}/analyze`);
    expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe('POST');
  });

  it('mostra estado vazio quando não há vagas', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <JobsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Nenhuma vaga encontrada.')).toBeInTheDocument();
  });

  it('sem token mostra orientação e não chama fetch', async () => {
    vi.stubEnv('VITE_API_TOKEN', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <JobsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Token de acesso não configurado')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
