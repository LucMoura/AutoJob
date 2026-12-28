import { describe, expect, it } from 'vitest';
import { WORKER_BOOT_MESSAGE, boot } from './index.js';

describe('apps/worker (smoke)', () => {
  it('retorna mensagem de boot', () => {
    expect(WORKER_BOOT_MESSAGE).toBe('worker boot');
    expect(boot()).toBe(WORKER_BOOT_MESSAGE);
  });
});
