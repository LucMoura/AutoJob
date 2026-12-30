import type { PrismaClient } from '@autojob/db';
import {
  AppError,
  ConfigError,
  ErrorCode,
  SettingsInputSchema,
  DEFAULT_SETTINGS,
  MatchingWeightsSchema,
  DiscoverySettingsSchema,
  MatchingSettingsSchema,
  ApplySettingsSchema,
  TailoringConfigSchema,
  type SettingsDto,
  type SettingsInput,
} from '@autojob/shared';
import type { EventsHub } from './events-service.js';

type Db = PrismaClient;

interface SettingsServiceDeps {
  db: Db;
  events: EventsHub;
  clock: () => Date;
}

const KEY_MAP = {
  kill_switch: 'killSwitch',
  'discovery.enabled': 'discovery.enabled',
  'discovery.interval_minutes': 'discovery.intervalMinutes',
  'matching.weights': 'matching.weights',
  'matching.eligible_threshold': 'matching.eligibleThreshold',
  'matching.review_threshold': 'matching.reviewThreshold',
  'apply.mode': 'apply.mode',
  'apply.daily_limit': 'apply.dailyLimit',
  'apply.paused_queues': 'apply.pausedQueues',
  'tailoring.config': 'tailoring',
} as const;

type DbKey = keyof typeof KEY_MAP;

const ALL_KEYS: DbKey[] = [
  'kill_switch',
  'discovery.enabled',
  'discovery.interval_minutes',
  'matching.weights',
  'matching.eligible_threshold',
  'matching.review_threshold',
  'apply.mode',
  'apply.daily_limit',
  'apply.paused_queues',
  'tailoring.config',
];

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      out[key] = canonicalize(obj[key]);
    }
    return out;
  }
  return value;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
}

function getByPath(obj: any, path: string): unknown {
  return path.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function setByPath(obj: any, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i]!;
    if (cur[p] == null || typeof cur[p] !== 'object') cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]!] = value;
}

function validateStoredKey(
  key: DbKey,
  value: unknown,
): { ok: true; value: unknown } | { ok: false; issues: any[] } {
  switch (key) {
    case 'kill_switch': {
      if (typeof value !== 'boolean')
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_type', message: 'Expected boolean' }],
        };
      return { ok: true, value };
    }
    case 'discovery.enabled': {
      if (typeof value !== 'boolean')
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_type', message: 'Expected boolean' }],
        };
      return { ok: true, value };
    }
    case 'discovery.interval_minutes': {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 5 || value > 1440) {
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_type', message: 'Invalid intervalMinutes' }],
        };
      }
      return { ok: true, value };
    }
    case 'matching.weights': {
      const parsed = MatchingWeightsSchema.safeParse(value);
      if (!parsed.success)
        return {
          ok: false,
          issues: parsed.error.issues.map((i) => ({
            path: `${key}.${i.path.join('.')}`.replace(/\.$/, ''),
            code: i.code,
            message: i.message,
          })),
        };
      return { ok: true, value: parsed.data };
    }
    case 'matching.eligible_threshold': {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100)
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_type', message: 'Invalid threshold' }],
        };
      return { ok: true, value };
    }
    case 'matching.review_threshold': {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100)
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_type', message: 'Invalid threshold' }],
        };
      return { ok: true, value };
    }
    case 'apply.mode': {
      if (value !== 'manual' && value !== 'approved' && value !== 'auto')
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_enum_value', message: 'Invalid mode' }],
        };
      return { ok: true, value };
    }
    case 'apply.daily_limit': {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 200)
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_type', message: 'Invalid dailyLimit' }],
        };
      return { ok: true, value };
    }
    case 'apply.paused_queues': {
      if (
        !Array.isArray(value) ||
        !value.every((v) => ['discover', 'analyze', 'tailor', 'apply', 'maintenance'].includes(v))
      ) {
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_type', message: 'Invalid pausedQueues' }],
        };
      }
      return { ok: true, value };
    }
    case 'tailoring.config': {
      const parsed = TailoringConfigSchema.safeParse(value);
      // TailoringConfigSchema has defaults, but for persisted values we want to validate the shape as-is.
      // Use strict parsing via object: reparse without relying on defaults by checking required fields?
      // Easier: ensure it's an object and validate with a strict no-default schema equivalent.
      if (!parsed.success)
        return {
          ok: false,
          issues: parsed.error.issues.map((i) => ({
            path: `${key}.${i.path.join('.')}`.replace(/\.$/, ''),
            code: i.code,
            message: i.message,
          })),
        };
      // But TailoringConfigSchema applies defaults; spec says "validada pelo schema específico". For stored config we should accept valid values.
      // We'll validate required fields manually to avoid silently applying defaults.
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return {
          ok: false,
          issues: [{ path: key, code: 'invalid_type', message: 'Invalid tailoring config' }],
        };
      const v = value as any;
      const required = [
        'maxExperiences',
        'maxBulletsPerExperience',
        'maxSkillsListed',
        'includeProjects',
        'includeCertifications',
        'orderExperiencesBy',
      ];
      for (const r of required) {
        if (!(r in v))
          return {
            ok: false,
            issues: [{ path: `${key}.${r}`, code: 'invalid_type', message: 'Missing field' }],
          };
      }
      // full parse result
      return { ok: true, value: parsed.data };
    }
  }
}

export function createSettingsService({ db, events, clock }: SettingsServiceDeps) {
  async function readEffective(): Promise<{
    settings: SettingsInput;
    updatedAt: string;
    rowsByKey: Map<string, { value: unknown; updatedAt: Date }>;
  }> {
    const rows = await db.settings.findMany({ where: { key: { in: [...ALL_KEYS] } } });
    const rowsByKey = new Map<string, { value: unknown; updatedAt: Date }>();
    const invalidKeys: string[] = [];
    const allIssues: any[] = [];

    for (const row of rows) {
      rowsByKey.set(row.key, { value: row.value as unknown, updatedAt: row.updatedAt });
    }

    // Build settings with defaults then override
    const settings: any = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

    for (const key of ALL_KEYS) {
      const row = rowsByKey.get(key);
      if (!row) continue;
      const validated = validateStoredKey(key, row.value);
      if (!validated.ok) {
        invalidKeys.push(key);
        allIssues.push(...validated.issues);
        continue;
      }
      // assign
      switch (key) {
        case 'kill_switch':
          settings.killSwitch = validated.value;
          break;
        case 'discovery.enabled':
          settings.discovery.enabled = validated.value;
          break;
        case 'discovery.interval_minutes':
          settings.discovery.intervalMinutes = validated.value;
          break;
        case 'matching.weights':
          settings.matching.weights = validated.value;
          break;
        case 'matching.eligible_threshold':
          settings.matching.eligibleThreshold = validated.value;
          break;
        case 'matching.review_threshold':
          settings.matching.reviewThreshold = validated.value;
          break;
        case 'apply.mode':
          settings.apply.mode = validated.value;
          break;
        case 'apply.daily_limit':
          settings.apply.dailyLimit = validated.value;
          break;
        case 'apply.paused_queues':
          settings.apply.pausedQueues = validated.value;
          break;
        case 'tailoring.config':
          settings.tailoring = validated.value;
          break;
      }
    }

    // Cross-field validation for stored composed matching thresholds
    if (
      !invalidKeys.includes('matching.eligible_threshold') &&
      !invalidKeys.includes('matching.review_threshold')
    ) {
      if (settings.matching.reviewThreshold > settings.matching.eligibleThreshold) {
        invalidKeys.push('matching.review_threshold');
        allIssues.push({
          path: 'matching.review_threshold',
          code: 'custom',
          message: 'reviewThreshold must be <= eligibleThreshold',
        });
      }
    }

    if (invalidKeys.length > 0) {
      throw new ConfigError({
        code: ErrorCode.CONFIG_INVALID,
        message: 'Configuração de settings inválida',
        statusCode: 500,
        retryable: false,
        details: { invalidKeys: Array.from(new Set(invalidKeys)).sort(), issues: allIssues },
      });
    }

    let updatedAt: string;
    const presentRows = ALL_KEYS.map((k) => rowsByKey.get(k)).filter(Boolean) as Array<{
      value: unknown;
      updatedAt: Date;
    }>;
    if (presentRows.length === 0) {
      updatedAt = clock().toISOString();
    } else {
      updatedAt = new Date(
        Math.max(...presentRows.map((r) => r.updatedAt.getTime())),
      ).toISOString();
    }

    return { settings: settings as SettingsInput, updatedAt, rowsByKey };
  }

  async function get(): Promise<SettingsDto> {
    const { settings, updatedAt } = await readEffective();
    return { ...settings, updatedAt };
  }

  async function put(body: unknown): Promise<SettingsDto> {
    const parsed = SettingsInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Dados inválidos',
        statusCode: 400,
        retryable: false,
        details: {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.map(String).join('.'),
            code: i.code,
            message: i.message,
          })),
        },
      });
    }
    const next = parsed.data as SettingsInput;

    const { settings: current } = await readEffective();

    const changedKeys: DbKey[] = [];
    const nextValueByKey = (key: DbKey): unknown => {
      switch (key) {
        case 'kill_switch':
          return next.killSwitch;
        case 'discovery.enabled':
          return next.discovery.enabled;
        case 'discovery.interval_minutes':
          return next.discovery.intervalMinutes;
        case 'matching.weights':
          return next.matching.weights;
        case 'matching.eligible_threshold':
          return next.matching.eligibleThreshold;
        case 'matching.review_threshold':
          return next.matching.reviewThreshold;
        case 'apply.mode':
          return next.apply.mode;
        case 'apply.daily_limit':
          return next.apply.dailyLimit;
        case 'apply.paused_queues':
          return next.apply.pausedQueues;
        case 'tailoring.config':
          return next.tailoring;
      }
    };
    const currentValueByKey = (key: DbKey): unknown => {
      switch (key) {
        case 'kill_switch':
          return current.killSwitch;
        case 'discovery.enabled':
          return current.discovery.enabled;
        case 'discovery.interval_minutes':
          return current.discovery.intervalMinutes;
        case 'matching.weights':
          return current.matching.weights;
        case 'matching.eligible_threshold':
          return current.matching.eligibleThreshold;
        case 'matching.review_threshold':
          return current.matching.reviewThreshold;
        case 'apply.mode':
          return current.apply.mode;
        case 'apply.daily_limit':
          return current.apply.dailyLimit;
        case 'apply.paused_queues':
          return current.apply.pausedQueues;
        case 'tailoring.config':
          return current.tailoring;
      }
    };

    for (const key of ALL_KEYS) {
      if (!deepEqual(nextValueByKey(key), currentValueByKey(key))) {
        changedKeys.push(key);
      }
    }

    if (changedKeys.length === 0) {
      const { settings, updatedAt } = await readEffective();
      return { ...settings, updatedAt };
    }

    await db.$transaction(async (tx) => {
      for (const key of changedKeys) {
        const value = nextValueByKey(key);
        await tx.settings.upsert({
          where: { key },
          create: { key, value: value as any, updatedBy: 'user' as any },
          update: { value: value as any, updatedBy: 'user' as any },
        });
      }
    });

    const result = await get();

    // Emit SSE after commit
    events.publish({
      type: 'settings.updated',
      actor: 'user',
      refs: {},
      payload: { keys: [...changedKeys].sort() },
    });

    if (changedKeys.includes('kill_switch')) {
      events.publish({
        type: 'system.kill_switch',
        actor: 'user',
        refs: {},
        payload: { enabled: next.killSwitch, by: 'user' },
      });
    }

    return result;
  }

  return { get, put };
}
