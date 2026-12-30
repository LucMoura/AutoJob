import type { ReactNode } from 'react';

export function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
    </div>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border bg-white p-4 shadow-sm ${className}`}>
      {children}
    </section>
  );
}

export function Banner({
  kind,
  title,
  children,
  onRetry,
}: {
  kind: 'error' | 'info' | 'success' | 'warning';
  title: string;
  children?: ReactNode;
  onRetry?: () => void;
}) {
  const styles: Record<string, string> = {
    error: 'border-red-200 bg-red-50 text-red-800',
    info: 'border-blue-200 bg-blue-50 text-blue-800',
    success: 'border-green-200 bg-green-50 text-green-800',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
  };
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={`rounded-md border p-3 text-sm ${styles[kind]}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">{title}</p>
          {children && <div className="mt-1">{children}</div>}
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="rounded border border-current px-2 py-1 text-xs hover:bg-white/50"
          >
            Tentar novamente
          </button>
        )}
      </div>
    </div>
  );
}

export function Loading({ label = 'Carregando…' }: { label?: string }) {
  return (
    <p className="text-sm text-slate-600" aria-live="polite">
      {label}
    </p>
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDate(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR');
}

export function statusLabel(status: string): string {
  const map: Record<string, string> = {
    parsed: 'Analisado',
    needs_review: 'Revisão necessária',
    confirmed: 'Confirmado',
    parsing: 'Processando',
    failed: 'Falhou',
  };
  return map[status] ?? status;
}

export function statusBadgeClass(status: string): string {
  const map: Record<string, string> = {
    parsed: 'bg-blue-100 text-blue-800',
    needs_review: 'bg-amber-100 text-amber-800',
    confirmed: 'bg-green-100 text-green-800',
    parsing: 'bg-slate-100 text-slate-700',
    failed: 'bg-red-100 text-red-800',
  };
  return map[status] ?? 'bg-slate-100 text-slate-700';
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusBadgeClass(status)}`}
    >
      {statusLabel(status)}
    </span>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1 text-xs text-red-700">{message}</p>;
}
