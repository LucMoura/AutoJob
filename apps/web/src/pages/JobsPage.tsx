import { useEffect, useState } from 'react';
import { analyzeJob, hasApiToken, listJobs, type JobApiItem, type JobAnalysisApiResult } from '../api/client';
import { formatApiError } from '../api/errors';
import { Banner, Card, Loading, PageTitle, formatDate } from '../components/Ui';

type LoadState = 'loading' | 'ready' | 'empty' | 'error';

function jobStatusLabel(status: string): string {
  const map: Record<string, string> = {
    discovered: 'Descoberta',
    analyzed: 'Analisada',
    applied: 'Aplicada',
    closed: 'Fechada',
    stale: 'Antiga',
    archived: 'Arquivada',
  };
  return map[status] ?? status;
}

function jobStatusClass(status: string): string {
  const map: Record<string, string> = {
    discovered: 'bg-slate-100 text-slate-700',
    analyzed: 'bg-blue-100 text-blue-800',
    applied: 'bg-green-100 text-green-800',
    closed: 'bg-gray-100 text-gray-700',
    stale: 'bg-amber-100 text-amber-800',
    archived: 'bg-zinc-100 text-zinc-700',
  };
  return map[status] ?? 'bg-slate-100 text-slate-700';
}

function eligibilityLabel(value?: string): string {
  const map: Record<string, string> = {
    eligible: 'Elegível',
    review: 'Revisar',
    not_eligible: 'Não elegível',
  };
  if (!value) return '';
  return map[value] ?? value;
}

export function JobsPage() {
  const tokenOk = hasApiToken();
  const [state, setState] = useState<LoadState>('loading');
  const [jobs, setJobs] = useState<JobApiItem[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 20, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [analyses, setAnalyses] = useState<Record<string, JobAnalysisApiResult>>({});
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = async (page = 1) => {
    if (!tokenOk) {
      setState('ready');
      return;
    }
    setState('loading');
    setError(null);
    try {
      const res = await listJobs({ page, pageSize: 20 });
      setJobs(res.data);
      setMeta(res.meta);
      setState(res.data.length === 0 ? 'empty' : 'ready');
    } catch (err) {
      setError(formatApiError(err));
      setState('error');
    }
  };

  useEffect(() => {
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenOk]);

  const onAnalyze = async (jobId: string) => {
    setActionError(null);
    setAnalyzingId(jobId);
    try {
      const result = await analyzeJob(jobId);
      setAnalyses((prev) => ({ ...prev, [jobId]: result }));
      // Reflect status change returned by analysis flow (job becomes analyzed on server side).
      setJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, status: 'analyzed' } : j)));
    } catch (err) {
      setActionError(formatApiError(err));
    } finally {
      setAnalyzingId(null);
    }
  };

  if (!tokenOk) {
    return (
      <div>
        <PageTitle title="Vagas" subtitle="Vagas descobertas e análise de compatibilidade." />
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
      <PageTitle title="Vagas" subtitle="Vagas descobertas. Analise a compatibilidade com seu perfil." />

      {actionError && (
        <Banner kind="error" title="Não foi possível analisar a vaga">
          <p>{actionError}</p>
        </Banner>
      )}

      {state === 'loading' && (
        <Card>
          <Loading label="Carregando vagas…" />
        </Card>
      )}

      {state === 'error' && (
        <Banner kind="error" title="Não foi possível carregar as vagas" onRetry={() => void load(meta.page)}>
          <p>{error}</p>
        </Banner>
      )}

      {state === 'empty' && (
        <Card>
          <p className="text-sm text-slate-700">Nenhuma vaga encontrada.</p>
          <p className="mt-1 text-xs text-slate-500">
            Quando a descoberta encontrar vagas, elas aparecerão aqui.
          </p>
        </Card>
      )}

      {state === 'ready' && (
        <Card className="overflow-x-auto">
          <div className="flex items-center justify-between gap-3 mb-3">
            <p className="text-sm text-slate-600">
              {meta.total} {meta.total === 1 ? 'vaga' : 'vagas'}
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
                <th className="py-2 pr-3">Vaga</th>
                <th className="py-2 pr-3">Empresa</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Score</th>
                <th className="py-2 pr-3">Local</th>
                <th className="py-2 pr-3">Atualizada</th>
                <th className="py-2">Ação</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => {
                const analysis = analyses[job.id];
                const scoreText = analysis ? `${Math.round(analysis.score)}%` : '—';
                const eligibility = analysis ? eligibilityLabel(analysis.eligibility) : '';
                const isAnalyzing = analyzingId === job.id;
                return (
                  <tr key={job.id} className="border-b last:border-0 align-top">
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-900">{job.title}</div>
                      <a
                        href={job.urlCanonical || job.urlRaw}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-blue-700 hover:underline break-all"
                      >
                        Ver vaga
                      </a>
                    </td>
                    <td className="py-2 pr-3 text-slate-700">{job.company || '—'}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${jobStatusClass(job.status)}`}
                      >
                        {jobStatusLabel(job.status)}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-700">
                      <div>{scoreText}</div>
                      {eligibility && (
                        <div className="text-xs text-slate-500">{eligibility}</div>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-slate-700">{job.location || '—'}</td>
                    <td className="py-2 pr-3 text-slate-600 text-xs whitespace-nowrap">
                      {formatDate(job.lastSeenAt ?? job.updatedAt ?? job.createdAt)}
                    </td>
                    <td className="py-2">
                      <button
                        type="button"
                        onClick={() => void onAnalyze(job.id)}
                        disabled={isAnalyzing}
                        className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
                        aria-label={`Analisar vaga ${job.title}`}
                      >
                        {isAnalyzing ? 'Analisando…' : 'Analisar'}
                      </button>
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
