import { describe, expect, it } from 'vitest';
import { DB_PACKAGE, SCHEMA_MIGRATIONS_PRESENT } from './index.js';

describe('@autojob/db (smoke)', () => {
  it('expõe identidade do pacote e marker sem migrations', () => {
    expect(DB_PACKAGE).toBe('autojob:db');
    expect(SCHEMA_MIGRATIONS_PRESENT).toBe(false);
  });
});
