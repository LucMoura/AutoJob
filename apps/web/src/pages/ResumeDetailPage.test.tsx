import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResumeDetailPage } from './ResumeDetailPage';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

const baseResume = {
  id: 'res-1',
  status: 'needs_review',
  fileName: 'cv.pdf',
  mimeType: 'application/pdf',
  parsedAt: '2026-01-01T00:00:00.000Z',
  warningsCount: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const baseParsedResume = {
  schemaVersion: '1.0.0',
  parserVersion: 'parser-v1',
  sourceFile: { fileName: 'cv.pdf', mimeType: 'application/pdf', sizeBytes: 1234 },
  parsedAt: '2026-01-01T00:00:00.000Z',
  language: 'pt',
  contact: {
    fullName: { value: 'Joao Silva', confidence: 'high', rawExcerpt: 'Joao Silva' },
    email: { value: 'joao@example.com', confidence: 'high', rawExcerpt: 'joao@example.com' },
    links: [],
    refs: [],
  },
  skills: [],
  experiences: [],
  educations: [],
  certifications: [],
  languages: [],
  projects: [],
  warnings: [],
  needsReview: false,
  stats: { wordCount: 100, sectionCount: 2 },
};

function makeDto(overrides?: {
  resume?: Partial<typeof baseResume>;
  review?: any;
  reviewRevision?: number;
}) {
  return {
    resume: { ...baseResume, ...(overrides?.resume ?? {}) },
    sizeBytes: 1234,
    parserVersion: 'parser-v1',
    reviewRevision: overrides?.reviewRevision ?? 1,
    parsedResume: baseParsedResume,
    review: overrides?.review ?? {
      profile: {
        fullName: 'Joao Silva',
        email: 'joao@example.com',
        phone: null,
        location: null,
        headline: null,
        links: [],
        decision: 'accepted',
        needsReview: false,
        editedByUser: false,
      },
      summary: null,
      skills: [],
      experiences: [],
      educations: [],
      certifications: [],
      languages: [],
      projects: [],
      warningsAcknowledged: true,
    },
  };
}

function renderPage(id = 'res-1') {
  return render(
    <MemoryRouter initialEntries={[`/resume/${id}`]}>
      <Routes>
        <Route path="/resume/:id" element={<ResumeDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ResumeDetailPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv('VITE_API_TOKEN', 'test-token');
  });

  it('mostra erro de conflito (REVIEW_REVISION_CONFLICT), exibe aviso e refaz GET', async () => {
    const dto = makeDto({ reviewRevision: 1 });
    const reloadedDto = makeDto({ reviewRevision: 2 });

    const fetchMock = vi
      .fn()
      // initial GET
      .mockResolvedValueOnce(jsonResponse(200, { data: dto }))
      // confirm POST -> conflict
      .mockResolvedValueOnce(
        jsonResponse(409, {
          error: {
            code: 'CONFLICT',
            message: 'conflict',
            requestId: 'r2',
            details: { reason: 'REVIEW_REVISION_CONFLICT' },
          },
        }),
      )
      // refetch GET after conflict
      .mockResolvedValueOnce(jsonResponse(200, { data: reloadedDto }));
    vi.stubGlobal('fetch', fetchMock);

    renderPage('res-1');

    // wait for page load
    expect(await screen.findByText('Confirmar currículo')).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: 'Confirmar currículo' });
    expect(confirmBtn).toBeEnabled();

    await userEvent.click(confirmBtn);

    expect(
      await screen.findByText(
        'O currículo foi alterado em outra aba; dados recarregados. Refaça a alteração.',
      ),
    ).toBeInTheDocument();

    // should have refetched (GET /api/v1/resumes/res-1) after conflict
    const urls = fetchMock.mock.calls.map((c) => ({
      url: c[0],
      method: (c[1] as RequestInit).method,
    }));
    expect(urls[0]).toEqual({ url: '/api/v1/resumes/res-1', method: 'GET' });
    expect(urls[1]).toEqual({ url: '/api/v1/resumes/res-1/confirm', method: 'POST' });
    expect(urls[2]).toEqual({ url: '/api/v1/resumes/res-1', method: 'GET' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('desabilita confirmação quando há pendências visíveis', async () => {
    const dto = makeDto({
      review: {
        profile: {
          fullName: 'Joao Silva',
          email: 'joao@example.com',
          phone: null,
          location: null,
          headline: null,
          links: [],
          decision: 'pending',
          needsReview: true,
          editedByUser: false,
        },
        summary: null,
        skills: [
          {
            id: 'skill-1',
            data: { name: 'React' },
            sourceRefs: [],
            origin: 'parsed',
            editedByUser: false,
            needsReview: true,
            decision: 'pending',
          },
        ],
        experiences: [],
        educations: [],
        certifications: [],
        languages: [],
        projects: [],
        warningsAcknowledged: true,
      },
    });

    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(200, { data: dto }));
    vi.stubGlobal('fetch', fetchMock);

    renderPage('res-1');

    expect(await screen.findByText('Confirmar currículo')).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: 'Confirmar currículo' });
    expect(confirmBtn).toBeDisabled();

    // shows visible pendencies
    expect(screen.getByText('Perfil de contato pendente de aceite.')).toBeInTheDocument();
    expect(screen.getByText(/item\(ns\) pendente\(s\) de decisão\./)).toBeInTheDocument();
  });

  it('sem VITE_API_TOKEN mostra orientação e não chama fetch', async () => {
    vi.stubEnv('VITE_API_TOKEN', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderPage('res-1');

    expect(await screen.findByText('Token de acesso ausente ou inválido')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
