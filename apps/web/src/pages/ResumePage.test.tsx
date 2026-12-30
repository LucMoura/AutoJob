import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResumePage } from './ResumePage';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

describe('ResumePage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('VITE_API_TOKEN', 'test-token');
  });

  it('mostra estado vazio quando não há currículo', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(404, {
          error: {
            code: 'NOT_FOUND',
            message: 'no',
            requestId: 'r1',
            details: { reason: 'NO_RESUME' },
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], meta: { page: 1, pageSize: 20, total: 0 } }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ResumePage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Nenhum currículo importado')).toBeInTheDocument();
    expect(screen.getByLabelText('Arquivo do currículo (PDF ou DOCX)')).toBeInTheDocument();
  });

  it('mostra erro de duplicidade no upload e link para existente', async () => {
    const fetchMock = vi
      .fn()
      // get current
      .mockResolvedValueOnce(
        jsonResponse(404, {
          error: {
            code: 'NOT_FOUND',
            message: 'no',
            requestId: 'r1',
            details: { reason: 'NO_RESUME' },
          },
        }),
      )
      // list
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], meta: { page: 1, pageSize: 20, total: 0 } }),
      )
      // upload duplicate
      .mockResolvedValueOnce(
        jsonResponse(409, {
          error: {
            code: 'CONFLICT',
            message: 'dup',
            requestId: 'r2',
            details: {
              reason: 'RESUME_DUPLICATE',
              existingResumeOriginalId: '11111111-1111-1111-1111-111111111111',
            },
          },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <MemoryRouter>
        <ResumePage />
      </MemoryRouter>,
    );
    await screen.findByText('Nenhum currículo importado');

    const input = screen.getByLabelText('Arquivo do currículo (PDF ou DOCX)') as HTMLInputElement;
    const file = new File(['hello'], 'cv.pdf', { type: 'application/pdf' });
    await userEvent.upload(input, file);
    await userEvent.click(screen.getByRole('button', { name: 'Importar currículo' }));

    expect(await screen.findByText('Este arquivo já foi importado.')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Abrir versão existente' });
    expect(link).toHaveAttribute('href', '/resume/11111111-1111-1111-1111-111111111111');

    // ensure it was a POST multipart
    const uploadCall = fetchMock.mock.calls[2];
    expect(uploadCall[0]).toBe('/api/v1/resumes');
    const init = uploadCall[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    const headers = init.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer test-token');
    expect(container.querySelector('[role="alert"]')).toBeInTheDocument();
  });

  it('mostra erro mapeado para 413 (arquivo grande)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(404, {
          error: {
            code: 'NOT_FOUND',
            message: 'no',
            requestId: 'r1',
            details: { reason: 'NO_RESUME' },
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], meta: { page: 1, pageSize: 20, total: 0 } }),
      )
      .mockResolvedValueOnce(
        jsonResponse(413, {
          error: {
            code: 'RESUME_FILE_TOO_LARGE',
            message: 'too big',
            requestId: 'r2',
            details: { maxBytes: 5242880 },
          },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ResumePage />
      </MemoryRouter>,
    );
    await screen.findByText('Nenhum currículo importado');

    const input = screen.getByLabelText('Arquivo do currículo (PDF ou DOCX)') as HTMLInputElement;
    await userEvent.upload(input, new File(['hello'], 'cv.pdf', { type: 'application/pdf' }));
    await userEvent.click(screen.getByRole('button', { name: 'Importar currículo' }));

    expect(await screen.findByText('Falha ao importar currículo')).toBeInTheDocument();
    expect(screen.getByText('Arquivo maior que o limite de 5 MB (5 MiB).')).toBeInTheDocument();
  });

  it('mostra erro mapeado para 415 (formato não suportado)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(404, {
          error: {
            code: 'NOT_FOUND',
            message: 'no',
            requestId: 'r1',
            details: { reason: 'NO_RESUME' },
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [], meta: { page: 1, pageSize: 20, total: 0 } }),
      )
      .mockResolvedValueOnce(
        jsonResponse(415, {
          error: {
            code: 'RESUME_UNSUPPORTED_FORMAT',
            message: 'bad',
            requestId: 'r2',
            details: { reason: 'MAGIC_BYTES' },
          },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ResumePage />
      </MemoryRouter>,
    );
    await screen.findByText('Nenhum currículo importado');

    const input = screen.getByLabelText('Arquivo do currículo (PDF ou DOCX)') as HTMLInputElement;
    await userEvent.upload(input, new File(['hello'], 'cv.pdf', { type: 'application/pdf' }));
    await userEvent.click(screen.getByRole('button', { name: 'Importar currículo' }));

    expect(await screen.findByText('Falha ao importar currículo')).toBeInTheDocument();
    expect(screen.getByText('Formato não suportado. Envie PDF ou DOCX.')).toBeInTheDocument();
  });

  it('orienta quando token não está configurado', async () => {
    vi.stubEnv('VITE_API_TOKEN', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ResumePage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Token de acesso não configurado')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
