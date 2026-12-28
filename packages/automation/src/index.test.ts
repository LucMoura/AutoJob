import { describe, expect, it } from 'vitest';
import { AUTOMATION_PACKAGE, hasAdapters } from './index.js';

describe('@autojob/automation (smoke)', () => {
  it('expõe identidade do pacote e estado placeholder', () => {
    expect(AUTOMATION_PACKAGE).toBe('autojob:automation');
    expect(hasAdapters()).toBe(false);
  });
});
