import { describe, expect, it, vi } from 'vitest';
import { isQueuePaused, type SettingsReader } from './control.js';

function makeDb(rows: Array<{ key: string; value: unknown }>): SettingsReader {
  return {
    settings: {
      findMany: vi.fn(async () => rows),
    },
  };
}

describe('worker/control isQueuePaused (T-0051)', () => {
  it('retorna false quando não há settings (defaults implícitos)', async () => {
    const db = makeDb([]);
    await expect(isQueuePaused(db, 'discover')).resolves.toBe(false);
    expect(db.settings.findMany).toHaveBeenCalledWith({
      where: { key: { in: ['kill_switch', 'apply.paused_queues'] } },
    });
  });

  it('retorna true quando kill_switch está ativo', async () => {
    const db = makeDb([{ key: 'kill_switch', value: true }]);
    await expect(isQueuePaused(db, 'discover')).resolves.toBe(true);
  });

  it('retorna false quando kill_switch está explicitamente desativado', async () => {
    const db = makeDb([{ key: 'kill_switch', value: false }]);
    await expect(isQueuePaused(db, 'discover')).resolves.toBe(false);
  });

  it('retorna true quando a fila está em apply.paused_queues', async () => {
    const db = makeDb([{ key: 'apply.paused_queues', value: ['discover', 'apply'] }]);
    await expect(isQueuePaused(db, 'discover')).resolves.toBe(true);
    await expect(isQueuePaused(db, 'apply')).resolves.toBe(true);
  });

  it('retorna false quando a fila NÃO está em apply.paused_queues', async () => {
    const db = makeDb([{ key: 'apply.paused_queues', value: ['apply'] }]);
    await expect(isQueuePaused(db, 'discover')).resolves.toBe(false);
  });

  it('kill switch ativo domina mesmo sem fila na lista de pausadas', async () => {
    const db = makeDb([
      { key: 'kill_switch', value: true },
      { key: 'apply.paused_queues', value: [] },
    ]);
    await expect(isQueuePaused(db, 'discover')).resolves.toBe(true);
  });

  it('é defensivo para valores malformados (não pausa por acidente)', async () => {
    const db = makeDb([
      { key: 'kill_switch', value: 'true' }, // tipo errado
      { key: 'apply.paused_queues', value: 'discover' }, // tipo errado
    ]);
    await expect(isQueuePaused(db, 'discover')).resolves.toBe(false);
  });

  it('ignora filas desconhecidas na lista sem quebrar', async () => {
    const db = makeDb([{ key: 'apply.paused_queues', value: ['unknown', 'discover'] }]);
    await expect(isQueuePaused(db, 'discover')).resolves.toBe(true);
    await expect(isQueuePaused(db, 'analyze')).resolves.toBe(false);
  });
});
