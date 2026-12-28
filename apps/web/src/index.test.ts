import { describe, expect, it } from 'vitest';
import { WEB_PACKAGE } from './index.js';

describe('apps/web (smoke)', () => {
  it('expõe identidade do workspace', () => {
    expect(WEB_PACKAGE).toBe('autojob:web');
  });
});
