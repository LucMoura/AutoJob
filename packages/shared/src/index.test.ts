import { describe, expect, it } from 'vitest';
import {
  APP_NAME,
  SHARED_PACKAGE,
  // enums
  Actor,
  ApplicationMode,
  ApplicationStatus,
  ApplyState,
  ContractType,
  Confidence,
  DatePrecision,
  EligibilityDecision,
  EvidenceType,
  JobSourceKind,
  JobStatus,
  LanguageProficiency,
  LogLevel,
  MatchState,
  PlatformSessionStatus,
  RequirementCategory,
  RequirementLevel,
  ResumeFormat,
  ResumeOriginalStatus,
  ResumeSection,
  SeniorityLevel,
  SkillLevel,
  TailoredResumeStatus,
  TaskRunStatus,
  WorkMode,
  APPLICATION_STATUSES,
  QUEUE_NAMES,
  // errors
  AppError,
  ApplicationError,
  AutomationError,
  ConfigError,
  DbError,
  DedupeError,
  ErrorCode,
  MatchingError,
  ResumeError,
  TailoringError,
  isAppError,
  toAppError,
  // transitions
  canTransitionApplicationStatus,
  ALLOWED_APPLICATION_TRANSITIONS,
  // schemas
  DEFAULT_MATCHING_WEIGHTS,
  DEFAULT_SETTINGS,
  DEFAULT_TAILORING_CONFIG,
  MatchingSettingsSchema,
  MatchingWeightsSchema,
  SettingsSchema,
  TailoringConfigSchema,
  ApplySettingsSchema,
  DiscoverySettingsSchema,
} from './index.js';

describe('@autojob/shared smoke', () => {
  it('exports identity', () => {
    expect(APP_NAME).toBe('autojob');
    expect(SHARED_PACKAGE).toBe('autojob:shared');
  });
});

describe('enums (SPEC-shared §1)', () => {
  it('QueueName values', () => {
    expect(QUEUE_NAMES).toEqual(['discover', 'analyze', 'tailor', 'apply', 'maintenance']);
  });

  it('TaskRunStatus values', () => {
    expect(Object.values(TaskRunStatus)).toEqual([
      'queued',
      'running',
      'succeeded',
      'failed',
      'paused',
      'cancelled',
    ]);
  });

  it('JobStatus values', () => {
    expect(Object.values(JobStatus)).toEqual([
      'discovered',
      'analyzed',
      'applied',
      'closed',
      'stale',
      'archived',
    ]);
  });

  it('WorkMode values', () => {
    expect(Object.values(WorkMode)).toEqual(['remote', 'hybrid', 'onsite', 'unknown']);
  });

  it('SeniorityLevel values', () => {
    expect(Object.values(SeniorityLevel)).toEqual([
      'intern',
      'junior',
      'mid',
      'senior',
      'lead',
      'unknown',
    ]);
  });

  it('ContractType values', () => {
    expect(Object.values(ContractType)).toEqual([
      'clt',
      'pj',
      'contract',
      'temporary',
      'internship',
      'unknown',
    ]);
  });

  it('EligibilityDecision values', () => {
    expect(Object.values(EligibilityDecision)).toEqual(['eligible', 'review', 'not_eligible']);
  });

  it('RequirementCategory values', () => {
    expect(Object.values(RequirementCategory)).toEqual([
      'skill',
      'experience_years',
      'education',
      'certification',
      'language',
      'location',
      'work_mode',
      'authorization',
      'other',
    ]);
  });

  it('RequirementLevel / MatchState / Confidence', () => {
    expect(Object.values(RequirementLevel)).toEqual(['required', 'preferred']);
    expect(Object.values(MatchState)).toEqual(['matched', 'partial', 'missing', 'unknown']);
    expect(Object.values(Confidence)).toEqual(['high', 'medium', 'low']);
  });

  it('resume enums', () => {
    expect(Object.values(ResumeOriginalStatus)).toEqual([
      'parsing',
      'parsed',
      'needs_review',
      'confirmed',
      'failed',
    ]);
    expect(Object.values(TailoredResumeStatus)).toEqual([
      'planned',
      'rendered',
      'validated',
      'failed',
      'archived',
    ]);
    expect(Object.values(DatePrecision)).toEqual(['day', 'month', 'year']);
    expect(Object.values(SkillLevel)).toEqual(['basic', 'intermediate', 'advanced', 'expert']);
    expect(Object.values(LanguageProficiency)).toEqual([
      'basic',
      'intermediate',
      'advanced',
      'fluent',
      'native',
      'unknown',
    ]);
  });

  it('automation enums', () => {
    expect(Object.values(ApplyState)).toEqual([
      'login',
      'captcha',
      'mfa',
      'form',
      'closed',
      'unknown',
    ]);
    expect(Object.values(EvidenceType)).toEqual(['screenshot', 'html', 'text', 'url']);
    expect(Object.values(PlatformSessionStatus)).toEqual([
      'unknown',
      'valid',
      'expired',
      'locked',
      'error',
    ]);
  });

  it('application enums', () => {
    expect(APPLICATION_STATUSES).toEqual([
      'draft',
      'pending_approval',
      'approved',
      'in_progress',
      'paused',
      'submitted',
      'failed',
      'cancelled',
    ]);
    expect(Object.values(ApplicationMode)).toEqual(['manual', 'approved', 'auto']);
    expect(Object.values(Actor)).toEqual(['user', 'system', 'worker', 'automation']);
  });

  it('source/file/log/section enums', () => {
    expect(Object.values(JobSourceKind)).toEqual(['scraper', 'api', 'rss']);
    expect(Object.values(ResumeFormat)).toEqual(['pdf', 'docx']);
    expect(Object.values(LogLevel)).toEqual(['debug', 'info', 'warn', 'error']);
    expect(Object.values(ResumeSection)).toEqual([
      'contact',
      'summary',
      'skills',
      'experience',
      'education',
      'certification',
      'language',
      'project',
      'other',
    ]);
  });
});

describe('canTransitionApplicationStatus (SPEC-shared §2)', () => {
  const S = ApplicationStatus;

  const allowed: Array<[string, string]> = [
    [S.DRAFT, S.PENDING_APPROVAL],
    [S.DRAFT, S.CANCELLED],
    [S.PENDING_APPROVAL, S.APPROVED],
    [S.PENDING_APPROVAL, S.CANCELLED],
    [S.APPROVED, S.IN_PROGRESS],
    [S.APPROVED, S.CANCELLED],
    [S.IN_PROGRESS, S.SUBMITTED],
    [S.IN_PROGRESS, S.PAUSED],
    [S.IN_PROGRESS, S.FAILED],
    [S.IN_PROGRESS, S.CANCELLED],
    [S.PAUSED, S.IN_PROGRESS],
    [S.PAUSED, S.FAILED],
    [S.PAUSED, S.CANCELLED],
    [S.FAILED, S.PENDING_APPROVAL],
    [S.FAILED, S.CANCELLED],
    [S.CANCELLED, S.PENDING_APPROVAL],
  ];

  it('allows all transitions in the spec table', () => {
    for (const [from, to] of allowed) {
      expect(canTransitionApplicationStatus(from as any, to as any), `${from} -> ${to}`).toBe(true);
    }
  });

  it('rejects every other transition (exhaustive 8x8)', () => {
    const allowedSet = new Set(allowed.map(([f, t]) => `${f}->${t}`));
    const all = Object.values(S);
    for (const from of all) {
      for (const to of all) {
        const expected = allowedSet.has(`${from}->${to}`);
        expect(canTransitionApplicationStatus(from, to), `${from} -> ${to}`).toBe(expected);
      }
    }
  });

  it('submitted is terminal', () => {
    for (const to of Object.values(S)) {
      expect(canTransitionApplicationStatus(S.SUBMITTED, to)).toBe(false);
    }
  });

  it('transition map covers all statuses', () => {
    expect(Object.keys(ALLOWED_APPLICATION_TRANSITIONS).sort()).toEqual(
      [...APPLICATION_STATUSES].sort(),
    );
  });
});

describe('AppError (ADR-0004 §5 / SPEC-shared §6)', () => {
  it('constructs with required fields', () => {
    const err = new AppError({
      code: ErrorCode.NOT_FOUND,
      message: 'Job not found',
      statusCode: 404,
      retryable: false,
      details: { jobId: 'j1' },
    });
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AppError);
    expect(err.name).toBe('AppError');
    expect(err.code).toBe('NOT_FOUND');
    expect(err.message).toBe('Job not found');
    expect(err.statusCode).toBe(404);
    expect(err.retryable).toBe(false);
    expect(err.details).toEqual({ jobId: 'j1' });
    expect(err.cause).toBeUndefined();
    expect(err.stack).toBeTruthy();
  });

  it('preserves cause and serializes safely (no stack)', () => {
    const cause = new Error('boom');
    const err = new AppError({
      code: ErrorCode.DB_ERROR,
      message: 'db down',
      statusCode: 500,
      retryable: true,
      cause,
    });
    expect(err.cause).toBe(cause);
    const json = err.toJSON();
    expect(json).toEqual({
      name: 'AppError',
      code: 'DB_ERROR',
      message: 'db down',
      statusCode: 500,
      retryable: true,
    });
    expect('stack' in json).toBe(false);
  });

  it('subclasses set name and instanceof', () => {
    const cases = [
      new ResumeError({
        code: ErrorCode.RESUME_PARSE_FAILED,
        message: 'x',
        statusCode: 422,
        retryable: false,
      }),
      new MatchingError({
        code: ErrorCode.MATCHING_CONFIG_INVALID,
        message: 'x',
        statusCode: 500,
        retryable: false,
      }),
      new TailoringError({
        code: ErrorCode.TAILORING_PLAN_INVALID,
        message: 'x',
        statusCode: 422,
        retryable: false,
      }),
      new DedupeError({
        code: ErrorCode.DEDUPE_CROSS_POSTING,
        message: 'x',
        statusCode: 409,
        retryable: false,
      }),
      new DbError({ code: ErrorCode.DB_ERROR, message: 'x', statusCode: 500, retryable: true }),
      new ConfigError({
        code: ErrorCode.CONFIG_INVALID,
        message: 'x',
        statusCode: 500,
        retryable: false,
      }),
      new ApplicationError({
        code: ErrorCode.APPLICATION_INVALID_TRANSITION,
        message: 'x',
        statusCode: 409,
        retryable: false,
      }),
    ];
    for (const err of cases) {
      expect(err).toBeInstanceOf(AppError);
      expect(err.name).toBe(err.constructor.name);
    }
  });

  it('AutomationError carries state', () => {
    const err = new AutomationError({
      code: ErrorCode.CAPTCHA_DETECTED,
      message: 'captcha',
      statusCode: 409,
      retryable: false,
      state: ApplyState.CAPTCHA,
      details: { adapterId: 'gupy' },
    });
    expect(err).toBeInstanceOf(AppError);
    expect(err.name).toBe('AutomationError');
    expect(err.state).toBe('captcha');
    expect(err.toJSON()).toMatchObject({ code: 'CAPTCHA_DETECTED', state: 'captcha' });

    const noState = new AutomationError({
      code: ErrorCode.TASK_ABORTED,
      message: 'aborted',
      statusCode: 499,
      retryable: false,
    });
    expect(noState.state).toBeNull();
  });

  it('isAppError and toAppError', () => {
    const app = new AppError({ code: 'X', message: 'm', statusCode: 500, retryable: false });
    expect(isAppError(app)).toBe(true);
    expect(isAppError(new Error('x'))).toBe(false);
    expect(isAppError('nope')).toBe(false);

    expect(toAppError(app)).toBe(app);

    const fromErr = toAppError(new Error('boom'));
    expect(fromErr).toBeInstanceOf(AppError);
    expect(fromErr.code).toBe(ErrorCode.INTERNAL_ERROR);
    expect(fromErr.retryable).toBe(false);
    expect(fromErr.cause).toBeInstanceOf(Error);

    const fromUnknown = toAppError(42);
    expect(fromUnknown.code).toBe(ErrorCode.INTERNAL_ERROR);
    expect(fromUnknown.details).toEqual({ value: '42' });
  });

  it('exposes key error codes from spec', () => {
    expect(ErrorCode.APPLICATION_INVALID_TRANSITION).toBe('APPLICATION_INVALID_TRANSITION');
    expect(ErrorCode.SUBMIT_UNCONFIRMED).toBe('SUBMIT_UNCONFIRMED');
    expect(ErrorCode.KILL_SWITCH_ACTIVE).toBe('KILL_SWITCH_ACTIVE');
    expect(ErrorCode.SOURCE_RATE_LIMITED).toBe('SOURCE_RATE_LIMITED');
  });
});

describe('Settings schemas (SPEC-shared §5)', () => {
  it('accepts defaults and parses full default settings', () => {
    const parsed = SettingsSchema.parse({});
    expect(parsed.killSwitch).toBe(false);
    expect(parsed.discovery).toEqual({ enabled: true, intervalMinutes: 60 });
    expect(parsed.matching.eligibleThreshold).toBe(70);
    expect(parsed.matching.reviewThreshold).toBe(50);
    expect(parsed.matching.weights).toEqual(DEFAULT_MATCHING_WEIGHTS);
    expect(parsed.apply).toEqual({ mode: 'approved', dailyLimit: 10, pausedQueues: [] });
    expect(parsed.tailoring).toEqual(DEFAULT_TAILORING_CONFIG);
  });

  it('DEFAULT_SETTINGS is valid', () => {
    expect(() => SettingsSchema.parse(DEFAULT_SETTINGS)).not.toThrow();
  });

  it('validates matching weight sum = 1', () => {
    expect(() => MatchingWeightsSchema.parse(DEFAULT_MATCHING_WEIGHTS)).not.toThrow();

    const bad = { ...DEFAULT_MATCHING_WEIGHTS, required_skills: 0.9 };
    const res = MatchingWeightsSchema.safeParse(bad);
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((i) => i.message.includes('sum to 1.0'))).toBe(true);
    }
  });

  it('rejects out-of-range weight value', () => {
    const bad = { ...DEFAULT_MATCHING_WEIGHTS, education: 1.5 };
    expect(MatchingWeightsSchema.safeParse(bad).success).toBe(false);
  });

  it('enforces threshold ranges and ordering', () => {
    expect(
      MatchingSettingsSchema.safeParse({
        weights: DEFAULT_MATCHING_WEIGHTS,
        eligibleThreshold: 70,
        reviewThreshold: 50,
      }).success,
    ).toBe(true);

    expect(
      MatchingSettingsSchema.safeParse({
        weights: DEFAULT_MATCHING_WEIGHTS,
        eligibleThreshold: 50,
        reviewThreshold: 70,
      }).success,
    ).toBe(false);

    expect(
      MatchingSettingsSchema.safeParse({
        weights: DEFAULT_MATCHING_WEIGHTS,
        eligibleThreshold: 101,
        reviewThreshold: 50,
      }).success,
    ).toBe(false);

    expect(
      MatchingSettingsSchema.safeParse({
        weights: DEFAULT_MATCHING_WEIGHTS,
        eligibleThreshold: -1,
        reviewThreshold: 0,
      }).success,
    ).toBe(false);
  });

  it('validates discovery interval bounds', () => {
    expect(DiscoverySettingsSchema.parse({}).intervalMinutes).toBe(60);
    expect(DiscoverySettingsSchema.safeParse({ enabled: true, intervalMinutes: 4 }).success).toBe(
      false,
    );
    expect(
      DiscoverySettingsSchema.safeParse({ enabled: true, intervalMinutes: 1441 }).success,
    ).toBe(false);
    expect(DiscoverySettingsSchema.safeParse({ enabled: true, intervalMinutes: 5 }).success).toBe(
      true,
    );
    expect(
      DiscoverySettingsSchema.safeParse({ enabled: true, intervalMinutes: 1440 }).success,
    ).toBe(true);
  });

  it('validates apply settings', () => {
    expect(ApplySettingsSchema.parse({})).toEqual({
      mode: 'approved',
      dailyLimit: 10,
      pausedQueues: [],
    });
    expect(
      ApplySettingsSchema.safeParse({ mode: 'auto', dailyLimit: 1, pausedQueues: ['apply'] })
        .success,
    ).toBe(true);
    expect(
      ApplySettingsSchema.safeParse({ mode: 'auto', dailyLimit: 0, pausedQueues: [] }).success,
    ).toBe(false);
    expect(
      ApplySettingsSchema.safeParse({ mode: 'auto', dailyLimit: 201, pausedQueues: [] }).success,
    ).toBe(false);
    expect(
      ApplySettingsSchema.safeParse({ mode: 'invalid', dailyLimit: 10, pausedQueues: [] }).success,
    ).toBe(false);
    expect(
      ApplySettingsSchema.safeParse({ mode: 'approved', dailyLimit: 10, pausedQueues: ['nope'] })
        .success,
    ).toBe(false);
  });

  it('validates tailoring config defaults and bounds', () => {
    expect(TailoringConfigSchema.parse({})).toEqual(DEFAULT_TAILORING_CONFIG);
    expect(
      TailoringConfigSchema.safeParse({
        maxExperiences: 0,
        maxBulletsPerExperience: 4,
        maxSkillsListed: 20,
        includeProjects: true,
        includeCertifications: true,
        orderExperiencesBy: 'recency',
      }).success,
    ).toBe(false);
    expect(
      TailoringConfigSchema.safeParse({
        maxExperiences: 4,
        maxBulletsPerExperience: 4,
        maxSkillsListed: 20,
        includeProjects: true,
        includeCertifications: true,
        orderExperiencesBy: 'nope',
      }).success,
    ).toBe(false);
  });

  it('rejects unknown keys (strict)', () => {
    expect(
      ApplySettingsSchema.safeParse({
        mode: 'approved',
        dailyLimit: 10,
        pausedQueues: [],
        extra: true,
      }).success,
    ).toBe(false);
  });
});
