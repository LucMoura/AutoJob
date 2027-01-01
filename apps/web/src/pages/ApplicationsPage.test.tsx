import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationsPage } from './ApplicationsPage';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

const appItem = {
  id: '33333333-3333-3333-3333-333333333333',
  jobId: '11111111-1111-1111-1111-111111111111',
  tailoredResumeId: '44444444-4444-4444-4444-444444444444',
  status: 'draft',
  mode: 'manual',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  lastEvents: [],
};

describe('ApplicationsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('VITE_API_TOKEN', 'test-token');
  });

  it('renderiza lista de candidaturas e estado não confirmado', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse(200, {
        data: [appItem],
        meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ApplicationsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Rascunho')).toBeInTheDocument();
    expect(screen.getByText('Não confirmada')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: `Confirmar candidatura ${appItem.id}` }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: `Marcar candidatura ${appItem.id} como falha` }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/applications?page=1&pageSize=20',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('confirma candidatura e atualiza status', async () => {
    const confirmed = {
      ...appItem,
      status: 'submitted',
      submittedAt: '2026-01-01T01:00:00.000Z',
      confirmedAt: '2026-01-01T01:00:00.000Z',
      confirmation: { confirmed: true, method: 'none', evidence: [] },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [appItem],
          meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { data: confirmed }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ApplicationsPage />
      </MemoryRouter>,
    );

    await screen.findByText('Rascunho');
    await userEvent.click(
      screen.getByRole('button', { name: `Confirmar candidatura ${appItem.id}` }),
    );

    expect(await screen.findByText('Enviada')).toBeInTheDocument();
    expect(screen.getByText('Confirmada')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/v1/applications/${appItem.id}/confirm`);
    expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe('POST');
  });

  it('marca candidatura como falha', async () => {
    const failed = { ...appItem, status: 'failed', failReason: 'manual' };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [appItem],
          meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { data: failed }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ApplicationsPage />
      </MemoryRouter>,
    );

    await screen.findByText('Rascunho');
    await userEvent.click(
      screen.getByRole('button', { name: `Marcar candidatura ${appItem.id} como falha` }),
    );

    // status badge (span) shows "Falhou"; button label is also "Falhou"
    expect(await screen.findByText('Falhou', { selector: 'span.inline-flex' })).toBeInTheDocument();
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/v1/applications/${appItem.id}/fail`);
  });

  it('mostra estado vazio quando não há candidaturas', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ApplicationsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Nenhuma candidatura encontrada.')).toBeInTheDocument();
  });

  it('sem token mostra orientação e não chama fetch', async () => {
    vi.stubEnv('VITE_API_TOKEN', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ApplicationsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Token de acesso não configurado')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
