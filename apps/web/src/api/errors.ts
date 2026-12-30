import { ApiError } from './client';

export interface FieldIssue {
  path: string;
  code?: string;
  message: string;
}

export function getIssues(details: unknown): FieldIssue[] {
  if (!details || typeof details !== 'object') return [];
  const d = details as Record<string, unknown>;
  const issues = d.issues;
  if (!Array.isArray(issues)) return [];
  return issues
    .map((it) => {
      if (!it || typeof it !== 'object') return null;
      const o = it as Record<string, unknown>;
      const path =
        typeof o.path === 'string' ? o.path : Array.isArray(o.path) ? o.path.join('.') : '';
      const message = typeof o.message === 'string' ? o.message : 'Valor inválido';
      const code = typeof o.code === 'string' ? o.code : undefined;
      return { path, message, code } as FieldIssue;
    })
    .filter((x): x is FieldIssue => Boolean(x));
}

export function issueForPath(issues: FieldIssue[], path: string): string | undefined {
  const found = issues.find(
    (i) => i.path === path || i.path.endsWith(path) || i.path === path.replace(/^\./, ''),
  );
  return found?.message;
}

export function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'NETWORK_ERROR') return err.message;
    if (err.code === 'UNAUTHORIZED') {
      const reason = (err.details as any)?.reason;
      if (reason === 'INVALID_TOKEN')
        return 'Token de acesso inválido. Configure VITE_API_TOKEN conforme o README.';
      return 'Token de acesso ausente ou inválido. Configure VITE_API_TOKEN conforme o README.';
    }
    if (err.code === 'NOT_FOUND') {
      const reason = (err.details as any)?.reason;
      if (reason === 'NO_RESUME') return 'Nenhum currículo encontrado.';
      if (reason === 'RESUME_NOT_FOUND') return 'Versão do currículo não encontrada.';
      if (reason === 'REVIEW_ITEM_NOT_FOUND')
        return 'Item não encontrado na revisão atual. Recarregue os dados.';
      return err.message || 'Recurso não encontrado.';
    }
    if (err.code === 'CONFLICT') {
      const reason = (err.details as any)?.reason;
      switch (reason) {
        case 'RESUME_DUPLICATE':
          return 'Este arquivo já foi importado.';
        case 'REVIEW_REVISION_CONFLICT':
          return 'O currículo foi alterado em outra aba. Os dados foram recarregados; refaça a alteração.';
        case 'RESUME_ALREADY_CONFIRMED':
          return 'Este currículo já foi confirmado e não pode ser editado.';
        case 'RESUME_STATE_INVALID':
          return 'O estado atual do currículo não permite esta ação.';
        case 'REVIEW_INCOMPLETE':
          return 'A revisão ainda não está completa para confirmação.';
        case 'SUMMARY_EXISTS':
          return 'Já existe um resumo. Edite o resumo existente ou recarregue os dados.';
        case 'DUPLICATE_CANONICAL_ITEM':
          return 'Há itens duplicados na seção. Remova ou ajuste antes de confirmar.';
        case 'PROFILE_EMAIL_CONFLICT':
          return 'Este e-mail já está associado a outro perfil.';
        default:
          return err.message || 'Conflito ao processar a solicitação.';
      }
    }
    if (err.code === 'VALIDATION_ERROR') {
      const reason = (err.details as any)?.reason;
      if (reason === 'BODY_TOO_LARGE') return 'Requisição muito grande.';
      if (reason === 'INVALID_JSON') return 'Dados inválidos enviados à API.';
      const issues = getIssues(err.details);
      if (issues.length > 0)
        return issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join(' | ');
      return err.message || 'Dados inválidos.';
    }
    if (err.code === 'RESUME_FILE_TOO_LARGE') return 'Arquivo maior que o limite de 5 MB (5 MiB).';
    if (err.code === 'RESUME_UNSUPPORTED_FORMAT') {
      const reason = (err.details as any)?.reason;
      if (reason === 'EXTENSION') return 'Extensão não suportada. Envie PDF ou DOCX.';
      if (reason === 'MIME' || reason === 'MAGIC_BYTES')
        return 'Formato não suportado. Envie PDF ou DOCX.';
      return 'Formato não suportado. Envie PDF ou DOCX.';
    }
    if (err.code === 'RESUME_PARSE_FAILED') {
      const reason = (err.details as any)?.reason;
      if (reason === 'PDF_ENCRYPTED')
        return 'PDF protegido por senha. Remova a proteção e tente novamente.';
      if (reason === 'PDF_TOO_MANY_PAGES') return 'PDF com mais de 200 páginas.';
      if (
        reason === 'PDF_INVALID' ||
        reason === 'DOCX_INVALID' ||
        reason === 'EXTRACTION_FAILED' ||
        reason === 'PARSER_FAILED' ||
        reason === 'DOCX_LIMIT_EXCEEDED'
      ) {
        return 'Não foi possível extrair texto do currículo. Arquivo inválido ou acima dos limites de extração.';
      }
      return 'Não foi possível extrair texto do currículo.';
    }
    if (err.code === 'RESUME_EMPTY')
      return 'Não foi possível extrair texto do currículo. Verifique se o PDF não é uma imagem ou se o DOCX é válido.';
    if (err.code === 'CONFIG_INVALID' || err.code === 'DB_ERROR' || err.code === 'INTERNAL_ERROR') {
      return 'Erro interno ao processar a solicitação. Verifique os serviços locais (Postgres/API).';
    }
    return err.message || 'Erro inesperado.';
  }
  if (err instanceof Error) return err.message || 'Erro inesperado.';
  return 'Erro inesperado.';
}

export function isUnauthorized(err: unknown): err is ApiError {
  return err instanceof ApiError && err.code === 'UNAUTHORIZED';
}
