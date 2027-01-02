import { useEffect, useState } from 'react';
import type { ApplicationDto } from '@autojob/shared';
import {
  approveApplication,
  confirmApplication,
  failApplication,
  hasApiToken,
  listApplications,
  runApplication,
} from '../api/client';
import { formatApiError } from '../api/errors';
import { Banner, Card, Loading, PageTitle, formatDate } from '../components/Ui';

type LoadState = 'loading' | 'ready' | 'empty' | 'error';

function applicationStatusLabel(status: string): string {
  const map: Record<string, string> = {
    draft: 'Rascunho',
    pending_approval: 'Aguardando aprovação',
    approved: 'Aprovada',
    in_progress: 'Em andamento',
    paused: 'Pausada',
    submitted: 'Enviada',
    failed: 'Falhou',
    cancelled: 'Cancelada',
  };
  return map[status] ?? status;
}

function applicationStatusClass(status: string): string {
  const map: Record<string, string> = {
    draft: 'bg-slate-100 text-slate-700',
    pending_approval: 'bg-amber-100 text-amber-800',
    approved: 'bg-blue-100 text-blue-800',
    in_progress: 'bg-indigo-100 text-indigo-800',
    paused: 'bg-amber-100 text-amber-800',
    submitted: 'bg-green-100 text-green-800',
    failed: 'bg-red-100 text-red-800',
    cancelled: 'bg-zinc-100 text-zinc-700',
  };
  return map[status] ?? 'bg-slate-100 text-slate-700';
}

function modeLabel(mode: string): string {
  const map: Record<string, string> = {
    manual: 'Manual',
    approved: 'Aprovada',
    auto: 'Automática',
  };
  return map[mode] ?? mode;
}

function canConfirm(status: string): boolean {
  return !['submitted', 'failed', 'cancelled'].includes(status);
}

function canFail(status: string): boolean {
  return !['submitted', 'failed', 'cancelled'].includes(status);
}

function canApprove(status: string): boolean {
  return status === 'pending_approval';
}

function canRun(status: string): boolean {
  return status === 'approved' || status === 'paused';
}

export function ApplicationsPage() {
  const tokenOk = hasApiToken();
  const [state, setState] = useState<LoadState>('loading');
  const [items, setItems] = useState<ApplicationDto[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 20, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);

  const load = async (page = 1) => {
    if (!tokenOk) {
      setState('ready');
      return;
    }
    setState('loading');
    setError(null);
    try {
      const res = await listApplications({ page, pageSize: 20 });
      setItems(res.data);
      setMeta({ page: res.meta.page, pageSize: res.meta.pageSize, total: res.meta.total });
      setState(res.data.length === 0 ? 'empty' : 'ready');
    } catch (err) {
      setError(formatApiError(err));
      setState('error');
    }
  };

  useEffect(() => {
    void load(1);
  }, [tokenOk]);

  const onConfirm = async (app: ApplicationDto) => {
    setActionError(null);
    setActionNotice(null);
    setActionId(app.id);
    try {
      const updated = await confirmApplication(app.id, {
        confirmation: {
          method: 'none',
          note: 'Confirmado manualmente no dashboard',
        },
      });
      setItems((prev) => prev.map((it) => (it.id === app.id ? updated : it)));
    } catch (err) {
      setActionError(formatApiError(err));
    } finally {
      setActionId(null);
    }
  };

  const onFail = async (app: ApplicationDto) => {
    setActionError(null);
    setActionNotice(null);
    setActionId(app.id);
    try {
      const updated = await failApplication(app.id, {
        reason: 'Falha informada manualmente no dashboard',
      });
      setItems((prev) => prev.map((it) => (it.id === app.id ? updated : it)));
    } catch (err) {
      setActionError(formatApiError(err));
    } finally {
      setActionId(null);
    }
  };

  const onApprove = async (app: ApplicationDto) => {
    setActionError(null);
    setActionNotice(null);
    setActionId(app.id);
    try {
      const updated = await approveApplication(app.id);
      setItems((prev) => prev.map((it) => (it.id === app.id ? updated : it)));
    } catch (err) {
      setActionError(formatApiError(err));
    } finally {
      setActionId(null);
    }
  };

  const onRun = async (app: ApplicationDto) => {
    setActionError(null);
    setActionNotice(null);
    setActionId(app.id);
    try {
      const res = await runApplication(app.id);
      setActionNotice(
        `Execução enfileirada (${res.queue}: ${res.jobId}). Atualize em instantes para ver o status.`,
      );
      await load(meta.page);
    } catch (err) {
      setActionError(formatApiError(err));
    } finally {
      setActionId(null);
    }
  };

  if (!tokenOk) {
    return (
      <div>
        <PageTitle title="Candidaturas" subtitle="Acompanhe candidaturas e confirme o resultado." />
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
        title="Candidaturas"
        subtitle="Lista de candidaturas. Confirme ou marque falha quando houver resultado real."
      />

      {actionError && (
        <Banner kind="error" title="Ação não concluída">
          <p>{actionError}</p>
        </Banner>
      )}

      {state === 'loading' && (
        <Card>
          <Loading label="Carregando candidaturas…" />
        </Card>
      )}

      {state === 'error' && (
        <Banner
          kind="error"
          title="Não foi possível carregar as candidaturas"
          onRetry={() => void load(meta.page)}
        >
          <p>{error}</p>
        </Banner>
      )}

      {state === 'empty' && (
        <Card>
          <p className="text-sm text-slate-700">Nenhuma candidatura encontrada.</p>
          <p className="mt-1 text-xs text-slate-500">
            Quando uma candidatura for criada, ela aparecerá aqui. O sistema não confirma envio
            automaticamente sem evidência.
          </p>
        </Card>
      )}

      {state === 'ready' && (
        <Card className="overflow-x-auto">
          <div className="flex items-center justify-between gap-3 mb-3">
            <p className="text-sm text-slate-600">
              {meta.total} {meta.total === 1 ? 'candidatura' : 'candidaturas'}
            </p>
            <button
              type="button"
              onClick={() => void load(meta.page)}
              className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
            >
              Atualizar
            </button>
          </div>
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Vaga (ID)</th>
                <th className="py-2 pr-3">Modo</th>
                <th className="py-2 pr-3">Criada</th>
                <th className="py-2 pr-3">Confirmação</th>
                <th className="py-2 pr-3">Detalhes</th>
                <th className="py-2">Ações</th>
              </tr>
            </thead>
            <tbody>
              {items.map((app) => {
                const busy = actionId === app.id;
                const confirmed =
                  app.status === 'submitted' || app.confirmation?.confirmed === true;
                return (
                  <tr key={app.id} className="border-b last:border-0 align-top">
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${applicationStatusClass(app.status)}`}
                      >
                        {applicationStatusLabel(app.status)}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-700">
                      <div className="font-mono text-xs break-all max-w-[220px]">{app.jobId}</div>
                      <div className="text-xs text-slate-500 mt-1">
                        App: <span className="font-mono">{app.id.slice(0, 8)}…</span>
                      </div>
                    </td>
                    <td className="py-2 pr-3 text-slate-700">{modeLabel(app.mode)}</td>
                    <td className="py-2 pr-3 text-slate-600 text-xs whitespace-nowrap">
                      <div>{formatDate(app.createdAt)}</div>
                      {app.updatedAt && app.updatedAt !== app.createdAt && (
                        <div className="text-slate-400">Atual.: {formatDate(app.updatedAt)}</div>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-slate-700">
                      {confirmed ? (
                        <div>
                          <div className="text-xs font-medium text-green-700">Confirmada</div>
                          <div className="text-xs text-slate-500">
                            {app.confirmedAt ? formatDate(app.confirmedAt) : 'Sem data'}
                          </div>
                          {app.confirmation?.method && (
                            <div className="text-xs text-slate-500">
                              Método: {app.confirmation.method}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div>
                          <div className="text-xs font-medium text-amber-700">Não confirmada</div>
                          <div className="text-xs text-slate-500">
                            Sem evidência de envio confirmado.
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-slate-700 max-w-[260px]">
                      {app.pausedReason && (
                        <div className="text-xs text-amber-800">Pausada: {app.pausedReason}</div>
                      )}
                      {app.failReason && (
                        <div className="text-xs text-red-700">Falha: {app.failReason}</div>
                      )}
                      {!app.pausedReason && !app.failReason && (
                        <span className="text-slate-400 text-xs">—</span>
                      )}
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-2">
                        {canApprove(app.status) && (
                          <button
                            type="button"
                            onClick={() => void onApprove(app)}
                            disabled={busy}
                            className="rounded-md border border-blue-300 bg-blue-50 px-2 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                            aria-label={`Aprovar candidatura ${app.id}`}
                          >
                            Aprovar
                          </button>
                        )}
                        {canRun(app.status) && (
                          <button
                            type="button"
                            onClick={() => void onRun(app)}
                            disabled={busy}
                            className="rounded-md border border-violet-300 bg-violet-50 px-2 py-1 text-xs font-medium text-violet-800 hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-50"
                            aria-label={`Executar candidatura ${app.id}`}
                            title="Enfileirar execução (assistida)"
                          >
                            Executar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onConfirm(app)}
                          disabled={busy || !canConfirm(app.status)}
                          className="rounded-md bg-green-700 px-2 py-1 text-xs font-medium text-white hover:bg-green-600 disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label={`Confirmar candidatura ${app.id}`}
                          title={
                            canConfirm(app.status)
                              ? 'Marcar como enviada/confirmada'
                              : 'Candidatura já finalizada'
                          }
                        >
                          {busy ? '...' : 'Confirmar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onFail(app)}
                          disabled={busy || !canFail(app.status)}
                          className="rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label={`Marcar candidatura ${app.id} como falha`}
                          title={
                            canFail(app.status) ? 'Marcar como falha' : 'Candidatura já finalizada'
                          }
                        >
                          Falhou
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
