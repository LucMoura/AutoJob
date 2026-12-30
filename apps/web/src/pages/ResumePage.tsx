import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ResumeListItemDto, ResumeReviewDto } from '@autojob/shared';
import { MAX_RESUME_FILE_BYTES } from '@autojob/shared';
import { ApiError, getCurrentResume, hasApiToken, listResumes, uploadResume } from '../api/client';
import { formatApiError } from '../api/errors';
import {
  Banner,
  Card,
  FieldError,
  Loading,
  PageTitle,
  StatusBadge,
  formatBytes,
  formatDate,
} from '../components/Ui';

type LoadState = 'loading' | 'ready' | 'empty' | 'error';

export function ResumePage() {
  const navigate = useNavigate();
  const tokenOk = hasApiToken();
  const [state, setState] = useState<LoadState>('loading');
  const [current, setCurrent] = useState<ResumeReviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileFieldError, setFileFieldError] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [history, setHistory] = useState<ResumeListItemDto[]>([]);
  const [historyMeta, setHistoryMeta] = useState({ page: 1, pageSize: 20, total: 0 });
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadHistory = async (page = 1) => {
    if (!tokenOk) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await listResumes(page, 20);
      setHistory(res.data);
      setHistoryMeta(res.meta);
    } catch (err) {
      setHistoryError(formatApiError(err));
    } finally {
      setHistoryLoading(false);
    }
  };

  const loadCurrent = async () => {
    if (!tokenOk) {
      setState('ready');
      return;
    }
    setState('loading');
    setError(null);
    try {
      const dto = await getCurrentResume();
      setCurrent(dto);
      setState('ready');
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 404 &&
        (err.details as { reason?: string } | undefined)?.reason === 'NO_RESUME'
      ) {
        setCurrent(null);
        setState('empty');
        return;
      }
      setError(formatApiError(err));
      setState('error');
    }
  };

  useEffect(() => {
    void loadCurrent();
    void loadHistory(1);
  }, [tokenOk]);

  const validateFile = (file: File | null): string | null => {
    if (!file) return 'Selecione um arquivo PDF ou DOCX.';
    const name = file.name.toLowerCase();
    const okExt = name.endsWith('.pdf') || name.endsWith('.docx');
    if (!okExt) return 'Formato não suportado. Envie PDF ou DOCX.';
    if (file.size > MAX_RESUME_FILE_BYTES) return 'Arquivo maior que o limite de 5 MB (5 MiB).';
    if (file.size === 0) return 'O arquivo está vazio.';
    return null;
  };

  const onFileChange = (file: File | null) => {
    setSelectedFile(file);
    setDuplicateId(null);
    setUploadError(null);
    setFileFieldError(file ? validateFile(file) : null);
  };

  const onUpload = async () => {
    setDuplicateId(null);
    setUploadError(null);
    const validation = validateFile(selectedFile);
    if (validation) {
      setFileFieldError(validation);
      return;
    }
    if (!selectedFile) return;
    setUploading(true);
    try {
      const dto = await uploadResume(selectedFile);
      setCurrent(dto);
      setState('ready');
      setSelectedFile(null);
      setFileFieldError(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadHistory(1);
      navigate(`/resume/${dto.resume.id}`);
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === 'CONFLICT' &&
        (err.details as { reason?: string; existingResumeOriginalId?: string } | undefined)
          ?.reason === 'RESUME_DUPLICATE'
      ) {
        const existing = (err.details as { existingResumeOriginalId?: string } | undefined)
          ?.existingResumeOriginalId;
        setDuplicateId(typeof existing === 'string' ? existing : null);
        setUploadError(formatApiError(err));
      } else {
        setUploadError(formatApiError(err));
      }
    } finally {
      setUploading(false);
    }
  };

  if (!tokenOk) {
    return (
      <div>
        <PageTitle title="Currículo" subtitle="Importe e revise seu currículo (PDF/DOCX)." />
        <Banner kind="warning" title="Token de acesso não configurado">
          <p>
            Configure <code className="rounded bg-amber-100 px-1">VITE_API_TOKEN</code> em{' '}
            <code className="rounded bg-amber-100 px-1">apps/web/.env.local</code> com o mesmo valor
            de <code className="rounded bg-amber-100 px-1">AUTOJOB_API_TOKEN</code> da API e
            recarregue a página.
          </p>
        </Banner>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageTitle
        title="Currículo"
        subtitle="Importe um PDF/DOCX, revise os dados extraídos e confirme o perfil."
      />

      {error && state === 'error' && (
        <Banner
          kind="error"
          title="Não foi possível carregar o currículo"
          onRetry={() => {
            void loadCurrent();
            void loadHistory(historyMeta.page);
          }}
        >
          <p>{error}</p>
        </Banner>
      )}

      {state === 'loading' && (
        <Card>
          <Loading label="Carregando currículo…" />
        </Card>
      )}

      {(state === 'empty' || state === 'ready') && (
        <Card>
          <h2 className="text-lg font-medium text-slate-900">
            {state === 'empty' ? 'Nenhum currículo importado' : 'Enviar novo CV'}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {state === 'empty'
              ? 'Envie seu currículo em PDF ou DOCX para iniciar a revisão.'
              : 'Você pode importar uma nova versão. O arquivo anterior permanece no histórico.'}
          </p>
          <div className="mt-4 space-y-3">
            <div>
              <label htmlFor="resume-file" className="block text-sm font-medium text-slate-700">
                Arquivo do currículo (PDF ou DOCX)
              </label>
              <input
                ref={fileInputRef}
                id="resume-file"
                name="resume-file"
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="mt-1 block w-full text-sm text-slate-700 file:mr-3 file:rounded file:border-0 file:bg-slate-900 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-slate-700"
                onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
                disabled={uploading}
              />
              <p className="mt-1 text-xs text-slate-500">
                PDF ou DOCX, até 5 MB (5 MiB). O arquivo fica apenas neste computador.
              </p>
              <FieldError message={fileFieldError ?? undefined} />
            </div>

            {uploadError && (
              <Banner kind="error" title="Falha ao importar currículo">
                <p>{uploadError}</p>
                {duplicateId && (
                  <p className="mt-2">
                    <Link to={`/resume/${duplicateId}`} className="underline font-medium">
                      Abrir versão existente
                    </Link>
                  </p>
                )}
              </Banner>
            )}

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void onUpload()}
                disabled={uploading}
                className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {uploading ? 'Importando…' : 'Importar currículo'}
              </button>
              {uploading && (
                <span className="text-sm text-slate-600">Extraindo e analisando currículo…</span>
              )}
            </div>
          </div>
        </Card>
      )}

      {state === 'ready' && current && (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-medium text-slate-900">Currículo atual</h2>
              <p className="mt-1 text-sm text-slate-600">
                <span className="font-medium">{current.resume.fileName}</span> ·{' '}
                {formatBytes(current.sizeBytes)} · importado em{' '}
                {formatDate(current.resume.createdAt)}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <StatusBadge status={current.resume.status} />
                <span className="text-xs text-slate-500">
                  Avisos: {current.resume.warningsCount}
                </span>
                <span className="text-xs text-slate-500">Revisão #{current.reviewRevision}</span>
              </div>
            </div>
            <Link
              to={`/resume/${current.resume.id}`}
              className="rounded-md border px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Abrir revisão
            </Link>
          </div>
        </Card>
      )}

      <Card>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-medium text-slate-900">Histórico de versões</h2>
          <button
            type="button"
            onClick={() => void loadHistory(historyMeta.page)}
            className="text-sm text-slate-600 underline hover:text-slate-900"
          >
            Atualizar
          </button>
        </div>
        {historyLoading && (
          <div className="mt-3">
            <Loading label="Carregando histórico…" />
          </div>
        )}
        {historyError && (
          <div className="mt-3">
            <Banner kind="error" title="Erro ao carregar histórico">
              <p>{historyError}</p>
            </Banner>
          </div>
        )}
        {!historyLoading && !historyError && history.length === 0 && (
          <p className="mt-3 text-sm text-slate-600">Nenhuma versão encontrada.</p>
        )}
        {!historyLoading && history.length > 0 && (
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3 font-medium">Arquivo</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Importado em</th>
                  <th className="py-2 pr-3 font-medium">Avisos</th>
                  <th className="py-2 font-medium">Ação</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-900">{item.fileName}</div>
                      {current?.resume.id === item.id && (
                        <span className="text-xs text-green-700">(atual)</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <StatusBadge status={item.status} />
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{formatDate(item.createdAt)}</td>
                    <td className="py-2 pr-3 text-slate-600">{item.warningsCount}</td>
                    <td className="py-2">
                      <Link
                        to={`/resume/${item.id}`}
                        className="text-slate-900 underline hover:text-slate-700"
                      >
                        Abrir
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3 flex items-center gap-2 text-sm">
              <button
                type="button"
                className="rounded border px-2 py-1 disabled:opacity-50"
                disabled={historyMeta.page <= 1 || historyLoading}
                onClick={() => void loadHistory(historyMeta.page - 1)}
              >
                Anterior
              </button>
              <span className="text-slate-600">
                Página {historyMeta.page} de{' '}
                {Math.max(1, Math.ceil(historyMeta.total / historyMeta.pageSize))}
              </span>
              <button
                type="button"
                className="rounded border px-2 py-1 disabled:opacity-50"
                disabled={
                  historyMeta.page >= Math.ceil(historyMeta.total / historyMeta.pageSize) ||
                  historyLoading
                }
                onClick={() => void loadHistory(historyMeta.page + 1)}
              >
                Próxima
              </button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
