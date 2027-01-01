import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskRunsPage } from './TaskRunsPage';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

const run = {
  id: '22222222-2222-2222-2222-222222222222',
  queue: 'analyze',
  status: 'succeeded',
  attemptSeq: 1,
  attempts: 1,
  idempotencyKey: 'k1',
  createdAt: '2026-01-01T00:00:00.000Z',
  startedAt: '2026-01-01T00:00:01.000Z',
  finishedAt: '2026-01-01T00:00:02.000Z',
};

describe('TaskRunsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('VITE_API_TOKEN', 'test-token');
  });

  it('renderiza lista de task runs', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse(200, {
        data: [run],
        meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <TaskRunsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Análise')).toBeInTheDocument();
    expect(screen.getByText('Concluída')).toBeInTheDocument();
    expect(screen.getByText('1/1')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/task-runs?page=1&pageSize=20',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('mostra estado vazio quando não há execuções', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <TaskRunsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Nenhuma execução encontrada.')).toBeInTheDocument();
  });

  it('mostra erro de API', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom', requestId: 'r1' } }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <TaskRunsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Não foi possível carregar as execuções')).toBeInTheDocument();
  });

  it('sem token mostra orientação e não chama fetch', async () => {
    vi.stubEnv('VITE_API_TOKEN', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <TaskRunsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Token de acesso não configurado')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
