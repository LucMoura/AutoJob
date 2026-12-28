import { describe, expect, it } from 'vitest';
import { APP_NAME, SHARED_PACKAGE } from './index.js';

describe('@autojob/shared (smoke)', () => {
  it('expõe identidade do pacote', () => {
    expect(APP_NAME).toBe('autojob');
    expect(SHARED_PACKAGE).toBe('autojob:shared');
  });
});
