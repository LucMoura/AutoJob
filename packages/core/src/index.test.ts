import { describe, expect, it } from 'vitest';
import { CORE_PACKAGE } from './index.js';

describe('@autojob/core (smoke)', () => {
  it('deriva identidade de @autojob/shared (wiring entre packages)', () => {
    expect(CORE_PACKAGE).toBe('autojob:core');
  });
});
