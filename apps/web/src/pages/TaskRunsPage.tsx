import { useEffect, useState } from 'react';
import type { TaskRunDto } from '@autojob/shared';
import { hasApiToken, listTaskRuns } from '../api/client';
import { formatApiError } from '../api/errors';
import { Banner, Card, Loading, PageTitle, formatDate } from '../components/Ui';

type LoadState = 'loading' | 'ready' | 'empty' | 'error';

function taskStatusLabel(status: string): string {
  const map: Record<string, string> = {
    queued: 'Na fila',
    running: 'Executando',
    succeeded: 'Concluída',
    failed: 'Falhou',
    paused: 'Pausada',
    cancelled: 'Cancelada',
  };
  return map[status] ?? status;
}

function taskStatusClass(status: string): string {
  const map: Record<string, string> = {
    queued: 'bg-slate-100 text-slate-700',
    running: 'bg-blue-100 text-blue-800',
    succeeded: 'bg-green-100 text-green-800',
    failed: 'bg-red-100 text-red-800',
    paused: 'bg-amber-100 text-amber-800',
    cancelled: 'bg-zinc-100 text-zinc-700',
  };
  return map[status] ?? 'bg-slate-100 text-slate-700';
}

function queueLabel(queue: string): string {
  const map: Record<string, string> = {
    discover: 'Descoberta',
    analyze: 'Análise',
    tailor: 'Currículo',
    apply: 'Candidatura',
    maintenance: 'Manutenção',
  };
  return map[queue] ?? queue;
}

export function TaskRunsPage() {
  const tokenOk = hasApiToken();
  const [state, setState] = useState<LoadState>('loading');
  const [items, setItems] = useState<TaskRunDto[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 20, total: 0 });
  const [error, setError] = useState<string | null>(null);

  const load = async (page = 1) => {
    if (!tokenOk) {
      setState('ready');
      return;
    }
    setState('loading');
    setError(null);
    try {
      const res = await listTaskRuns({ page, pageSize: 20 });
      setItems(res.data);
      setMeta(res.meta);
      setState(res.data.length === 0 ? 'empty' : 'ready');
    } catch (err) {
      setError(formatApiError(err));
      setState('error');
    }
  };

  useEffect(() => {
    void load(1);
  }, [tokenOk]);

  if (!tokenOk) {
    return (
      <div>
        <PageTitle title="Execuções" subtitle="Histórico de tarefas executadas pelo worker." />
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
        title="Execuções"
        subtitle="Histórico de tarefas (filas) registradas pelo sistema."
      />

      {state === 'loading' && (
        <Card>
          <Loading label="Carregando execuções…" />
        </Card>
      )}

      {state === 'error' && (
        <Banner
          kind="error"
          title="Não foi possível carregar as execuções"
          onRetry={() => void load(meta.page)}
        >
          <p>{error}</p>
        </Banner>
      )}

      {state === 'empty' && (
        <Card>
          <p className="text-sm text-slate-700">Nenhuma execução encontrada.</p>
          <p className="mt-1 text-xs text-slate-500">
            As execuções aparecerão aqui quando tarefas forem enfileiradas/processadas.
          </p>
        </Card>
      )}

      {state === 'ready' && (
        <Card className="overflow-x-auto">
          <div className="flex items-center justify-between gap-3 mb-3">
            <p className="text-sm text-slate-600">
              {meta.total} {meta.total === 1 ? 'execução' : 'execuções'}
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
                <th className="py-2 pr-3">Fila</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Tentativa</th>
                <th className="py-2 pr-3">Criada em</th>
                <th className="py-2 pr-3">Início</th>
                <th className="py-2 pr-3">Fim</th>
                <th className="py-2">Erro</th>
              </tr>
            </thead>
            <tbody>
              {items.map((run) => (
                <tr key={run.id} className="border-b last:border-0 align-top">
                  <td className="py-2 pr-3 text-slate-800">
                    <div>{queueLabel(run.queue)}</div>
                    <div className="text-xs text-slate-500 font-mono">{run.queue}</div>
                  </td>
                  <td className="py-2 pr-3">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${taskStatusClass(run.status)}`}
                    >
                      {taskStatusLabel(run.status)}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-slate-700">
                    {run.attemptSeq}/{run.attempts}
                  </td>
                  <td className="py-2 pr-3 text-slate-600 text-xs whitespace-nowrap">
                    {formatDate(run.createdAt)}
                  </td>
                  <td className="py-2 pr-3 text-slate-600 text-xs whitespace-nowrap">
                    {formatDate(run.startedAt)}
                  </td>
                  <td className="py-2 pr-3 text-slate-600 text-xs whitespace-nowrap">
                    {formatDate(run.finishedAt)}
                  </td>
                  <td className="py-2 text-slate-700">
                    {run.error ? (
                      <div>
                        <div className="text-xs font-medium text-red-700">{run.error.code}</div>
                        <div
                          className="text-xs text-slate-600 max-w-xs truncate"
                          title={run.error.message}
                        >
                          {run.error.message}
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
