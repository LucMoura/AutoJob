import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { SettingsDto } from '@autojob/shared';
import {
  getSettings,
  hasApiToken,
  listPlatformSessions,
  pauseApply,
  resumeApply,
  setKillSwitch,
  upsertPlatformSession,
  type PlatformSessionApiItem,
} from '../api/client';
import { formatApiError } from '../api/errors';
import { Banner, Card, FieldError, Loading, PageTitle, formatDate } from '../components/Ui';

type LoadState = 'loading' | 'ready' | 'error';

const SESSION_STATUSES = ['unknown', 'valid', 'expired', 'locked', 'error'] as const;
type SessionStatus = (typeof SESSION_STATUSES)[number];

function sessionStatusLabel(status: string): string {
  const map: Record<string, string> = {
    unknown: 'Desconhecido',
    valid: 'Válida',
    expired: 'Expirada',
    locked: 'Bloqueada',
    error: 'Erro',
  };
  return map[status] ?? status;
}

function sessionStatusClass(status: string): string {
  const map: Record<string, string> = {
    unknown: 'bg-slate-100 text-slate-700',
    valid: 'bg-green-100 text-green-800',
    expired: 'bg-amber-100 text-amber-800',
    locked: 'bg-orange-100 text-orange-800',
    error: 'bg-red-100 text-red-800',
  };
  return map[status] ?? 'bg-slate-100 text-slate-700';
}

function isSessionStatus(value: string): value is SessionStatus {
  return (SESSION_STATUSES as readonly string[]).includes(value);
}

export function ControlPage() {
  const tokenOk = hasApiToken();
  const [state, setState] = useState<LoadState>('loading');
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [settings, setSettings] = useState<SettingsDto | null>(null);
  const [sessions, setSessions] = useState<PlatformSessionApiItem[]>([]);

  const [busyAction, setBusyAction] = useState<string | null>(null);

  // new/edit session form
  const [adapterId, setAdapterId] = useState('');
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('unknown');
  const [userDataDir, setUserDataDir] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const load = async () => {
    if (!tokenOk) {
      setState('ready');
      return;
    }
    setState('loading');
    setError(null);
    try {
      const [s, sess] = await Promise.all([getSettings(), listPlatformSessions()]);
      setSettings(s);
      setSessions(sess);
      setState('ready');
    } catch (err) {
      setError(formatApiError(err));
      setState('error');
    }
  };

  useEffect(() => {
    void load();
  }, [tokenOk]);

  const runAction = async (name: string, fn: () => Promise<void>) => {
    setActionError(null);
    setActionNotice(null);
    setBusyAction(name);
    try {
      await fn();
    } catch (err) {
      setActionError(formatApiError(err));
    } finally {
      setBusyAction(null);
    }
  };

  const onPauseApply = () =>
    runAction('pause-apply', async () => {
      const next = await pauseApply('Pausado manualmente pelo dashboard');
      setSettings(next);
      setActionNotice('Fila de candidatura pausada (apply).');
    });

  const onResumeApply = () =>
    runAction('resume-apply', async () => {
      const next = await resumeApply();
      setSettings(next);
      setActionNotice('Fila de candidatura retomada (apply).');
    });

  const onToggleKillSwitch = () =>
    runAction('kill-switch', async () => {
      const nextValue = !(settings?.killSwitch ?? false);
      const next = await setKillSwitch(nextValue);
      setSettings(next);
      setActionNotice(nextValue ? 'Kill switch ativado.' : 'Kill switch desativado.');
    });

  const onSaveSession = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const normalizedId = adapterId.trim().toLowerCase();
    if (!normalizedId) {
      setFormError('Informe o adapterId (ex.: gupy).');
      return;
    }
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(normalizedId)) {
      setFormError('adapterId inválido. Use letras minúsculas, números, "-" ou "_".');
      return;
    }

    void runAction('save-session', async () => {
      const body: { status: SessionStatus; userDataDir?: string; notes?: string | null } = {
        status: sessionStatus,
      };
      if (userDataDir.trim()) body.userDataDir = userDataDir.trim();
      // allow explicit empty notes to clear? keep simple: send text or null when empty string chosen intentionally
      if (notes.trim()) body.notes = notes;
      else body.notes = null;

      const saved = await upsertPlatformSession(normalizedId, body);
      setSessions((prev) => {
        const idx = prev.findIndex((p) => p.adapterId === saved.adapterId);
        if (idx < 0) return [...prev, saved].sort((a, b) => a.adapterId.localeCompare(b.adapterId));
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      });
      setActionNotice(`Sessão "${saved.adapterId}" salva.`);
      setAdapterId('');
      setUserDataDir('');
      setNotes('');
      setSessionStatus('unknown');
    });
  };

  const onQuickStatus = (session: PlatformSessionApiItem, status: SessionStatus) => {
    void runAction(`session-${session.adapterId}-${status}`, async () => {
      const saved = await upsertPlatformSession(session.adapterId, { status });
      setSessions((prev) => prev.map((p) => (p.adapterId === saved.adapterId ? saved : p)));
      setActionNotice(
        `Sessão "${saved.adapterId}" marcada como ${sessionStatusLabel(status).toLowerCase()}.`,
      );
    });
  };

  if (!tokenOk) {
    return (
      <div>
        <PageTitle title="Controle" subtitle="Sessões de plataforma e controles operacionais." />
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

  const applyPaused = settings?.apply.pausedQueues.includes('apply') ?? false;
  const killSwitchOn = settings?.killSwitch ?? false;

  return (
    <div className="space-y-6">
      <PageTitle
        title="Controle"
        subtitle="Controle operacional: pausa/retomada de candidatura, kill switch e sessões de plataforma."
      />

      {actionError && (
        <Banner kind="error" title="Ação não concluída">
          <p>{actionError}</p>
        </Banner>
      )}
      {actionNotice && (
        <Banner kind="success" title="Atualizado">
          <p>{actionNotice}</p>
        </Banner>
      )}

      {state === 'loading' && (
        <Card>
          <Loading label="Carregando controles…" />
        </Card>
      )}

      {state === 'error' && (
        <Banner
          kind="error"
          title="Não foi possível carregar os controles"
          onRetry={() => void load()}
        >
          <p>{error}</p>
        </Banner>
      )}

      {state === 'ready' && (
        <>
          <Card>
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Candidatura (apply)</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Pausa/retoma a fila de candidatura. O estado real vem das configurações.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void load()}
                className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
              >
                Atualizar
              </button>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded-md border border-slate-200 p-3">
                <p className="text-xs uppercase tracking-wide text-slate-500">
                  Estado da fila apply
                </p>
                <p className="mt-1 text-sm font-medium text-slate-900">
                  {applyPaused ? 'Pausada' : 'Ativa (não pausada)'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Filas pausadas:{' '}
                  {settings?.apply.pausedQueues.length
                    ? settings.apply.pausedQueues.join(', ')
                    : 'nenhuma'}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={onPauseApply}
                    disabled={busyAction !== null || applyPaused}
                    className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busyAction === 'pause-apply' ? 'Pausando…' : 'Pausar apply'}
                  </button>
                  <button
                    type="button"
                    onClick={onResumeApply}
                    disabled={busyAction !== null || !applyPaused}
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busyAction === 'resume-apply' ? 'Retomando…' : 'Retomar apply'}
                  </button>
                </div>
              </div>

              <div className="rounded-md border border-slate-200 p-3">
                <p className="text-xs uppercase tracking-wide text-slate-500">Kill switch</p>
                <p className="mt-1 text-sm font-medium text-slate-900">
                  {killSwitchOn ? 'Ativado (bloqueia operações)' : 'Desativado'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Use para interromper operações com segurança. Estado real salvo nas configurações.
                </p>
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={onToggleKillSwitch}
                    disabled={busyAction !== null}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50 ${
                      killSwitchOn
                        ? 'bg-green-700 hover:bg-green-600'
                        : 'bg-red-700 hover:bg-red-600'
                    }`}
                  >
                    {busyAction === 'kill-switch'
                      ? 'Aplicando…'
                      : killSwitchOn
                        ? 'Desativar kill switch'
                        : 'Ativar kill switch'}
                  </button>
                </div>
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-slate-900">Sessões de plataforma</h2>
            <p className="mt-1 text-sm text-slate-600">
              Registre o estado da sessão por plataforma (ex.: gupy). O worker/automação usa isso
              como referência operacional.
            </p>

            <div className="mt-4 overflow-x-auto">
              {sessions.length === 0 ? (
                <p className="text-sm text-slate-600">Nenhuma sessão registrada.</p>
              ) : (
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-3">Adapter</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">User data dir</th>
                      <th className="py-2 pr-3">Última verificação</th>
                      <th className="py-2 pr-3">Notas</th>
                      <th className="py-2">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((s) => (
                      <tr key={s.id} className="border-b last:border-0 align-top">
                        <td className="py-2 pr-3 font-mono text-xs text-slate-800">
                          {s.adapterId}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${sessionStatusClass(s.status)}`}
                          >
                            {sessionStatusLabel(s.status)}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-xs text-slate-700 break-all max-w-[260px]">
                          {s.userDataDir}
                        </td>
                        <td className="py-2 pr-3 text-xs text-slate-600 whitespace-nowrap">
                          {s.lastCheckedAt ? (
                            formatDate(s.lastCheckedAt)
                          ) : (
                            <span className="text-slate-400">Não verificada</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-xs text-slate-700 max-w-[240px]">
                          {s.notes ? s.notes : <span className="text-slate-400">—</span>}
                        </td>
                        <td className="py-2">
                          <div className="flex flex-wrap gap-2">
                            {(['valid', 'expired'] as const).map((st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() => onQuickStatus(s, st)}
                                disabled={busyAction !== null}
                                className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                Marcar {sessionStatusLabel(st).toLowerCase()}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="mt-6 border-t pt-4">
              <h3 className="text-sm font-semibold text-slate-900">Adicionar / atualizar sessão</h3>
              <form onSubmit={onSaveSession} className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="text-slate-700">Adapter ID *</span>
                  <input
                    value={adapterId}
                    onChange={(e) => setAdapterId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    placeholder="ex.: gupy"
                    name="adapterId"
                  />
                </label>
                <label className="block text-sm">
                  <span className="text-slate-700">Status</span>
                  <select
                    value={sessionStatus}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (isSessionStatus(v)) setSessionStatus(v);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    name="sessionStatus"
                  >
                    {SESSION_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {sessionStatusLabel(st)} ({st})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm sm:col-span-2">
                  <span className="text-slate-700">User data dir (opcional)</span>
                  <input
                    value={userDataDir}
                    onChange={(e) => setUserDataDir(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    placeholder="platform-sessions/gupy (ou caminho local)"
                    name="userDataDir"
                  />
                </label>
                <label className="block text-sm sm:col-span-2">
                  <span className="text-slate-700">Notas (opcional)</span>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    rows={2}
                    placeholder="Observação operacional (sem segredos)"
                    name="notes"
                  />
                </label>
                {formError && (
                  <div className="sm:col-span-2">
                    <FieldError message={formError} />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busyAction === 'save-session' ? 'Salvando…' : 'Salvar sessão'}
                  </button>
                </div>
              </form>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
