/**
 * @autojob/db — Prisma + PostgreSQL 16 (ADR-0002).
 * Bootstrap T-0010: apenas placeholder. Schema, migrations, seeds e
 * repositórios serão criados em T-0008 (DATABASE). Nada de ORM aqui ainda.
 */

export const DB_PACKAGE = 'autojob:db';

/** Marker de que ainda não existem migrations aplicáveis. */
export const SCHEMA_MIGRATIONS_PRESENT = false;
