import { NavLink } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { getHealth, hasApiToken } from '../api/client';
import type { HealthDto } from '@autojob/shared';

function navClass({ isActive }: { isActive: boolean }) {
  return `px-3 py-2 rounded-md text-sm font-medium ${isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'}`;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const [health, setHealth] = useState<HealthDto | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const tokenOk = hasApiToken();

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const h = await getHealth();
        if (!mounted) return;
        setHealth(h);
        setHealthError(null);
      } catch {
        if (!mounted) return;
        setHealth(null);
        setHealthError('API indisponível');
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <div className="min-h-screen">
      <header className="border-b bg-white">
        <div className="mx-auto max-w-6xl px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <div className="text-lg font-semibold text-slate-900">AutoJob</div>
            <nav aria-label="Navegação principal" className="flex items-center gap-2">
              <NavLink to="/resume" className={navClass}>
                Currículo
              </NavLink>
              <NavLink to="/jobs" className={navClass}>
                Vagas
              </NavLink>
              <NavLink to="/applications" className={navClass}>
                Candidaturas
              </NavLink>
              <NavLink to="/task-runs" className={navClass}>
                Execuções
              </NavLink>
              <NavLink to="/control" className={navClass}>
                Controle
              </NavLink>
              <NavLink to="/settings" className={navClass}>
                Configurações
              </NavLink>
            </nav>
          </div>
          <div className="flex items-center gap-3 text-xs">
            {!tokenOk && (
              <span
                className="rounded bg-amber-100 px-2 py-1 text-amber-800"
                title="Configure VITE_API_TOKEN em apps/web/.env.local"
              >
                Token não configurado
              </span>
            )}
            {healthError ? (
              <span className="rounded bg-red-100 px-2 py-1 text-red-700">
                API indisponível (sem conexão)
              </span>
            ) : health ? (
              <span
                className={`rounded px-2 py-1 ${health.status === 'ok' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'}`}
              >
                {health.status === 'ok' ? 'API/DB OK' : 'API/DB indisponível'}
              </span>
            ) : (
              <span className="rounded bg-slate-100 px-2 py-1 text-slate-600">
                Verificando API…
              </span>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
