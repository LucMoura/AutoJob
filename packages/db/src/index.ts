/**
 * @autojob/db — Prisma + PostgreSQL 16 (ADR-0002 / SPEC-db-schema-initial).
 * Exporta cliente Prisma (factory) e marcadores de contrato do pacote.
 * Sem segredos: DATABASE_URL vem do ambiente.
 */

import { PrismaClient } from '@prisma/client';

export { PrismaClient };
export type { Prisma } from '@prisma/client';

export {
  ensureJobSource,
  persistNormalizedJob,
} from './jobs.js';
export type {
  DbClientLike,
  DbClientOrTx,
  DbTxLike,
  EnsureJobSourceArgs,
  NormalizedJobLike,
  PersistJobAction,
  PersistNormalizedJobArgs,
  PersistNormalizedJobResult,
} from './jobs.js';

export const DB_PACKAGE = 'autojob:db';

/** Marker: schema/migration inicial presente (0001_init). */
export const SCHEMA_MIGRATIONS_PRESENT = true;

export type DbClient = PrismaClient;

export interface CreateDbClientOptions {
  databaseUrl?: string;
  log?: Array<'query' | 'info' | 'warn' | 'error'>;
}

/**
 * Factory mínima de PrismaClient. Não conecta eagerly; conexão ocorre no primeiro uso.
 * Prefira uma instância única por processo (api/worker).
 */
export function createDbClient(options: CreateDbClientOptions = {}): DbClient {
  const { databaseUrl, log } = options;
  return new PrismaClient({
    ...(log ? { log } : {}),
    ...(databaseUrl
      ? {
          datasources: {
            db: { url: databaseUrl },
          },
        }
      : {}),
  });
}

let singleton: DbClient | undefined;

/** Retorna singleton lazy (útil em dev/scripts). Em testes, prefira createDbClient(). */
export function getDbClient(options: CreateDbClientOptions = {}): DbClient {
  if (!singleton) {
    singleton = createDbClient(options);
  }
  return singleton;
}

/** Reseta singleton (testes). Não desconecta automaticamente. */
export function resetDbClientForTests(): void {
  singleton = undefined;
}
