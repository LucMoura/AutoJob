import { describe, expect, it } from 'vitest';
import { DISCOVER_QUEUE_NAME, DISCOVER_CONCURRENCY, buildDiscoverJobId } from './index.js';

describe('apps/worker (smoke)', () => {
  it('expõe constantes da fila discover', () => {
    expect(DISCOVER_QUEUE_NAME).toBe('discover');
    expect(DISCOVER_CONCURRENCY).toBe(2);
    expect(buildDiscoverJobId('gupy', '2026-01-01T00:00Z')).toBe('discover:gupy:2026-01-01T00:00Z');
  });
});
