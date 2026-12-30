import { describe, expect, it } from 'vitest';
import { ApiError } from './client';
import { formatApiError, getIssues } from './errors';

describe('formatApiError', () => {
  it('mapeia 401 por reason', () => {
    expect(
      formatApiError(
        new ApiError({
          code: 'UNAUTHORIZED',
          message: 'x',
          status: 401,
          details: { reason: 'INVALID_TOKEN' },
        }),
      ),
    ).toContain('inválido');
    expect(
      formatApiError(
        new ApiError({
          code: 'UNAUTHORIZED',
          message: 'x',
          status: 401,
          details: { reason: 'MISSING_TOKEN' },
        }),
      ),
    ).toContain('ausente');
  });

  it('mapeia conflito de duplicidade', () => {
    expect(
      formatApiError(
        new ApiError({
          code: 'CONFLICT',
          message: 'x',
          status: 409,
          details: { reason: 'RESUME_DUPLICATE' },
        }),
      ),
    ).toContain('já foi importado');
  });

  it('mapeia limite de arquivo', () => {
    expect(
      formatApiError(new ApiError({ code: 'RESUME_FILE_TOO_LARGE', message: 'x', status: 413 })),
    ).toContain('5 MB');
  });

  it('mapeia erro de rede', () => {
    expect(
      formatApiError(
        new ApiError({
          code: 'NETWORK_ERROR',
          message: 'Não foi possível conectar à API local (http://127.0.0.1:3000).',
          status: 0,
        }),
      ),
    ).toContain('conectar à API local');
  });
});

describe('getIssues', () => {
  it('extrai issues de details', () => {
    const issues = getIssues({
      issues: [{ path: 'matching.reviewThreshold', message: 'inválido', code: 'custom' }],
    });
    expect(issues).toEqual([
      { path: 'matching.reviewThreshold', message: 'inválido', code: 'custom' },
    ]);
  });
});
