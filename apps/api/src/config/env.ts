import { ConfigError, ErrorCode } from '@autojob/shared';

const HOSTNAME_RE = /^(?=.{1,253}$)(?!-)[A-Za-z0-9-]{1,63}(?:\.(?!-)[A-Za-z0-9-]{1,63})*\.?$/;
const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6_RE = /^\[[0-9A-Fa-f:]+\]$|^[0-9A-Fa-f:]{2,}$/;
const TOKEN_RE = /^[\x21-\x7e]{32,}$/;

export interface ApiEnvConfig {
  apiHost: string;
  apiPort: number;
  apiToken: string;
  databaseUrl: string;
  storageDir?: string;
  nodeEnv: string;
}

export function resolveApiHost(value: string | undefined): string {
  const host = (value ?? '127.0.0.1').trim();
  if (!host || /\s/.test(host) || /[\x00-\x1f\x7f]/.test(host)) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'API_HOST inválido',
      statusCode: 500,
      retryable: false,
      details: { reason: 'API_HOST_INVALID' },
    });
  }
  if (!(IPV4_RE.test(host) || IPV6_RE.test(host) || HOSTNAME_RE.test(host))) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'API_HOST inválido',
      statusCode: 500,
      retryable: false,
      details: { reason: 'API_HOST_INVALID' },
    });
  }
  return host;
}

export function resolveApiPort(value: string | undefined): number {
  const raw = (value ?? '3000').trim();
  if (!/^\d+$/.test(raw)) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'API_PORT inválido',
      statusCode: 500,
      retryable: false,
      details: { reason: 'API_PORT_INVALID' },
    });
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'API_PORT inválido',
      statusCode: 500,
      retryable: false,
      details: { reason: 'API_PORT_INVALID' },
    });
  }
  return port;
}

export function validateApiToken(value: string | undefined): string {
  if (value === undefined || value === '') {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'AUTOJOB_API_TOKEN ausente',
      statusCode: 500,
      retryable: false,
      details: { reason: 'TOKEN_MISSING' },
    });
  }
  if (/\s/.test(value) || /[\x00-\x1f\x7f]/.test(value)) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'AUTOJOB_API_TOKEN inválido',
      statusCode: 500,
      retryable: false,
      details: { reason: 'TOKEN_INVALID_CHARS' },
    });
  }
  if (!TOKEN_RE.test(value)) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'AUTOJOB_API_TOKEN inválido',
      statusCode: 500,
      retryable: false,
      details: { reason: 'TOKEN_TOO_SHORT' },
    });
  }
  return value;
}

export function resolveDatabaseUrl(value: string | undefined): string {
  const url = (value ?? '').trim();
  if (!url) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'DATABASE_URL ausente',
      statusCode: 500,
      retryable: false,
      details: { reason: 'DATABASE_URL_MISSING' },
    });
  }
  return url;
}

export function resolveStorageDirEnv(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) {
    throw new ConfigError({
      code: ErrorCode.CONFIG_INVALID,
      message: 'AUTOJOB_STORAGE_DIR inválido',
      statusCode: 500,
      retryable: false,
      details: { reason: 'STORAGE_DIR_INVALID' },
    });
  }
  return trimmed;
}

export function readApiEnv(env: NodeJS.ProcessEnv = process.env): ApiEnvConfig {
  return {
    apiHost: resolveApiHost(env['API_HOST']),
    apiPort: resolveApiPort(env['API_PORT']),
    apiToken: validateApiToken(env['AUTOJOB_API_TOKEN']),
    databaseUrl: resolveDatabaseUrl(env['DATABASE_URL']),
    storageDir: resolveStorageDirEnv(env['AUTOJOB_STORAGE_DIR']),
    nodeEnv: env['NODE_ENV'] ?? 'development',
  };
}
