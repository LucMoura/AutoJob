import { describe, expect, it } from 'vitest';
import {
  DB_PACKAGE,
  SCHEMA_MIGRATIONS_PRESENT,
  createDbClient,
  getDbClient,
  resetDbClientForTests,
} from './index.js';

describe('@autojob/db (smoke)', () => {
  it('expõe identidade do pacote e marker de migration inicial', () => {
    expect(DB_PACKAGE).toBe('autojob:db');
    expect(SCHEMA_MIGRATIONS_PRESENT).toBe(true);
  });

  it('factory cria cliente Prisma sem conectar eagerly', () => {
    const client = createDbClient({
      databaseUrl: 'postgresql://user:pass@localhost:5432/autojob_test?schema=public',
    });
    expect(client).toBeDefined();
    expect(typeof client.$connect).toBe('function');
    expect(typeof client.$disconnect).toBe('function');
  });

  it('singleton lazy pode ser resetado (testes)', () => {
    resetDbClientForTests();
    const a = getDbClient({
      databaseUrl: 'postgresql://user:pass@localhost:5432/autojob_test?schema=public',
    });
    const b = getDbClient();
    expect(a).toBe(b);
    resetDbClientForTests();
  });
});
