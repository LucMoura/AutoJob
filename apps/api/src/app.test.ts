import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';

function fakeDb() {
  return {
    $queryRaw: async () => 1,
  } as any;
}

describe('apps/api (smoke)', () => {
  let server: Server | undefined;

  afterEach(() => {
    server?.close();
    server = undefined;
  });

  it('responde ok em /healthz (wiring Express)', async () => {
    const app = createApp({
      db: fakeDb(),
      authToken: 'test-token-12345678901234567890123456789012',
    });
    server = app.listen(0);
    await new Promise<void>((resolve, reject) => {
      server?.once('listening', resolve);
      server?.once('error', reject);
    });

    const address = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${address.port}/healthz`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});
