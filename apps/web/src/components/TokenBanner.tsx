import { Banner } from './Ui';

export function TokenBanner({ reason }: { reason?: string }) {
  const isInvalid = reason === 'INVALID_TOKEN';
  return (
    <Banner
      kind="warning"
      title={isInvalid ? 'Token de acesso inválido' : 'Token de acesso ausente ou inválido'}
    >
      <p>
        Configure <code className="rounded bg-amber-100 px-1">VITE_API_TOKEN</code> em{' '}
        <code className="rounded bg-amber-100 px-1">apps/web/.env.local</code> com o mesmo valor de{' '}
        <code className="rounded bg-amber-100 px-1">AUTOJOB_API_TOKEN</code> da API e recarregue a
        página.
      </p>
    </Banner>
  );
}
