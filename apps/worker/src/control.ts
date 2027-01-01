/**
 * Controles operacionais do worker (T-0051).
 * Lê settings no DB para respeitar kill switch / filas pausadas.
 * Sem IA/LLM. Não loga segredos.
 */

export type QueueName = 'discover' | 'analyze' | 'tailor' | 'apply' | 'maintenance';

export type SettingsReader = {
  settings: {
    findMany(args: {
      where: { key: { in: string[] } };
      select?: { key?: boolean; value?: boolean };
    }): Promise<Array<{ key: string; value: unknown }>>;
  };
};

const KILL_SWITCH_KEY = 'kill_switch';
const PAUSED_QUEUES_KEY = 'apply.paused_queues';

/**
 * Retorna true quando a fila deve ser considerada pausada:
 * - kill switch global ativo (`kill_switch` === true), OU
 * - queueName presente em `apply.paused_queues`.
 *
 * Defensivo: valores ausentes/malformados não pausam (fail-open para config inválida;
 * o fail-safe operacional é o kill switch explícito).
 */

export async function isApplyKillSwitchEnabled(db: SettingsReader): Promise<boolean> {
  const rows = await db.settings.findMany({
    where: { key: { in: [KILL_SWITCH_KEY] } },
    select: { key: true, value: true },
  });
  const row = rows.find((r) => r && r.key === KILL_SWITCH_KEY);
  return row?.value === true;
}

export async function isQueuePaused(db: SettingsReader, queueName: string): Promise<boolean> {
  const rows = await db.settings.findMany({
    where: { key: { in: [KILL_SWITCH_KEY, PAUSED_QUEUES_KEY] } },
  });

  const byKey = new Map<string, unknown>();
  for (const row of rows) {
    if (row && typeof row.key === 'string') {
      byKey.set(row.key, row.value);
    }
  }

  if (byKey.get(KILL_SWITCH_KEY) === true) {
    return true;
  }

  const pausedQueues = byKey.get(PAUSED_QUEUES_KEY);
  if (Array.isArray(pausedQueues) && pausedQueues.includes(queueName)) {
    return true;
  }

  return false;
}
