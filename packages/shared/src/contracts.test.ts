import { describe, expect, it } from 'vitest';
import {
  ALLOWED_RESUME_EXTENSIONS,
  ALLOWED_RESUME_MIME_TYPES,
  DEFAULT_MATCHING_WEIGHTS,
  DEFAULT_TAILORING_CONFIG,
  DOCX_MAX_COMPRESSION_RATIO,
  DOCX_MAX_ENTRIES,
  DOCX_MAX_ENTRY_BYTES,
  DOCX_MAX_TOTAL_BYTES,
  ErrorCode,
  ERROR_DEFAULTS,
  HealthDtoSchema,
  MAX_DOCX_COMPRESSION_RATIO,
  MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES,
  MAX_DOCX_ENTRIES,
  MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES,
  MAX_JSON_BODY_BYTES,
  MAX_RESUME_FILE_BYTES,
  MAX_RESUME_PDF_PAGES,
  PROFILE_LINK_DOMAINS,
  RESUME_DRAFT_SCHEMA_VERSION,
  SettingsInputSchema,
  SettingsSchema,
  assertSupportedParsedResumeSchemaVersion,
  normalizeProfileLinkUrl,
  tryNormalizeProfileLinkUrl,
  PartialDateSchema,
  normalizePartialDate,
} from './index.js';

describe('constants (SPEC-api §1.6)', () => {
  it('has fixed limits', () => {
    expect(MAX_RESUME_FILE_BYTES).toBe(5_242_880);
    expect(MAX_JSON_BODY_BYTES).toBe(1_048_576);
    expect(MAX_RESUME_PDF_PAGES).toBe(200);
    expect(MAX_DOCX_ENTRIES).toBe(500);
    expect(MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES).toBe(50 * 1024 * 1024);
    expect(MAX_DOCX_COMPRESSION_RATIO).toBe(100);
    expect(DOCX_MAX_ENTRIES).toBe(500);
    expect(DOCX_MAX_ENTRY_BYTES).toBe(10 * 1024 * 1024);
    expect(DOCX_MAX_TOTAL_BYTES).toBe(50 * 1024 * 1024);
    expect(DOCX_MAX_COMPRESSION_RATIO).toBe(100);
    expect(RESUME_DRAFT_SCHEMA_VERSION).toBe('1.0.0');
    expect(ALLOWED_RESUME_EXTENSIONS).toEqual(['.pdf', '.docx']);
    expect(ALLOWED_RESUME_MIME_TYPES.pdf).toBe('application/pdf');
    expect(ALLOWED_RESUME_MIME_TYPES.docx).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(PROFILE_LINK_DOMAINS).toContain('linkedin.com');
    expect(PROFILE_LINK_DOMAINS).toContain('github.com');
  });
});

describe('ErrorCode', () => {
  it('includes RESUME_FILE_TOO_LARGE', () => {
    expect(ErrorCode.RESUME_FILE_TOO_LARGE).toBe('RESUME_FILE_TOO_LARGE');
    expect(ERROR_DEFAULTS[ErrorCode.RESUME_FILE_TOO_LARGE]).toEqual({
      statusCode: 413,
      retryable: false,
    });
  });
});

describe('SettingsInputSchema (strict, no defaults)', () => {
  const valid = {
    killSwitch: false,
    discovery: { enabled: true, intervalMinutes: 60 },
    matching: {
      weights: { ...DEFAULT_MATCHING_WEIGHTS },
      eligibleThreshold: 70,
      reviewThreshold: 50,
    },
    apply: { mode: 'approved' as const, dailyLimit: 10, pausedQueues: [] as string[] },
    tailoring: { ...DEFAULT_TAILORING_CONFIG },
  };

  it('accepts full valid input', () => {
    expect(SettingsInputSchema.parse(valid)).toEqual(valid);
  });

  it('rejects missing field (no defaults)', () => {
    const { killSwitch: _omit, ...rest } = valid as any;
    const res = SettingsInputSchema.safeParse(rest);
    expect(res.success).toBe(false);
  });

  it('rejects missing nested field', () => {
    const bad = { ...valid, discovery: { enabled: true } };
    expect(SettingsInputSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects unknown key', () => {
    const bad = { ...valid, extra: true };
    expect(SettingsInputSchema.safeParse(bad).success).toBe(false);
  });

  it('does not apply defaults', () => {
    expect(SettingsSchema.parse({}).killSwitch).toBe(false);
    expect(SettingsInputSchema.safeParse({}).success).toBe(false);
  });

  it('rejects weight sum != 1', () => {
    const bad = {
      ...valid,
      matching: { ...valid.matching, weights: { ...valid.matching.weights, required_skills: 0.9 } },
    };
    const res = SettingsInputSchema.safeParse(bad);
    expect(res.success).toBe(false);
  });

  it('rejects reviewThreshold > eligibleThreshold', () => {
    const bad = {
      ...valid,
      matching: { ...valid.matching, eligibleThreshold: 50, reviewThreshold: 70 },
    };
    expect(SettingsInputSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects invalid interval', () => {
    const bad = { ...valid, discovery: { enabled: true, intervalMinutes: 1 } };
    expect(SettingsInputSchema.safeParse(bad).success).toBe(false);
  });
});

describe('normalizeProfileLinkUrl (B7)', () => {
  it('accepts https url', () => {
    expect(normalizeProfileLinkUrl('https://linkedin.com/in/foo')).toBe(
      'https://linkedin.com/in/foo',
    );
  });

  it('accepts bare domain for recognized host and prefixes https', () => {
    expect(normalizeProfileLinkUrl('linkedin.com/in/foo')).toBe('https://linkedin.com/in/foo');
    expect(normalizeProfileLinkUrl('github.com/user')).toBe('https://github.com/user');
  });

  it('accepts bare subdomain of recognized host', () => {
    expect(normalizeProfileLinkUrl('www.linkedin.com/in/foo')).toBe(
      'https://www.linkedin.com/in/foo',
    );
  });

  it('rejects bare domain not recognized', () => {
    expect(tryNormalizeProfileLinkUrl('evil.com/foo')).toBeNull();
  });

  it('keeps http/https scheme handling per spec (http is syntactically accepted by normalizer)', () => {
    const r = tryNormalizeProfileLinkUrl('http://linkedin.com/in/foo');
    expect(r).toBe('http://linkedin.com/in/foo');
  });

  it('rejects javascript/mailto/ftp schemes', () => {
    expect(tryNormalizeProfileLinkUrl('javascript:alert(1)')).toBeNull();
    expect(tryNormalizeProfileLinkUrl('mailto:a@b.com')).toBeNull();
    expect(tryNormalizeProfileLinkUrl('ftp://linkedin.com/in/foo')).toBeNull();
  });

  it('rejects empty/invalid', () => {
    expect(tryNormalizeProfileLinkUrl('')).toBeNull();
    expect(tryNormalizeProfileLinkUrl('   ')).toBeNull();
  });

  it('normalizes hostname lowercase', () => {
    expect(normalizeProfileLinkUrl('HTTPS://GitHub.com/User')).toBe('https://github.com/User');
  });
});

describe('PartialDateSchema / normalizePartialDate', () => {
  it('accepts valid month precision', () => {
    const r = PartialDateSchema.parse({ year: 2024, month: 2, precision: 'month', raw: '02/2024' });
    expect(r.month).toBe(2);
  });

  it('rejects month 0 or 13', () => {
    expect(
      PartialDateSchema.safeParse({ year: 2024, month: 0, precision: 'month', raw: 'x' }).success,
    ).toBe(false);
    expect(
      PartialDateSchema.safeParse({ year: 2024, month: 13, precision: 'month', raw: 'x' }).success,
    ).toBe(false);
  });

  it('rejects invalid calendar day (Feb 30)', () => {
    expect(
      PartialDateSchema.safeParse({ year: 2023, month: 2, day: 30, precision: 'day', raw: 'x' })
        .success,
    ).toBe(false);
  });

  it('accepts leap day', () => {
    expect(
      PartialDateSchema.safeParse({ year: 2024, month: 2, day: 29, precision: 'day', raw: 'x' })
        .success,
    ).toBe(true);
  });

  it('rejects non-leap Feb 29', () => {
    expect(
      PartialDateSchema.safeParse({ year: 2023, month: 2, day: 29, precision: 'day', raw: 'x' })
        .success,
    ).toBe(false);
  });

  it('rejects precision mismatch', () => {
    expect(
      PartialDateSchema.safeParse({ year: 2024, month: 2, day: 1, precision: 'month', raw: 'x' })
        .success,
    ).toBe(false);
    expect(PartialDateSchema.safeParse({ year: 2024, precision: 'month', raw: 'x' }).success).toBe(
      false,
    );
  });

  it('normalizePartialDate fills raw when missing', () => {
    const r = normalizePartialDate({ year: 2024, month: 3, precision: 'month' });
    expect(r.raw).toBe('2024-03');
  });
});

describe('assertSupportedParsedResumeSchemaVersion', () => {
  it('accepts same major, higher minor', () => {
    expect(() => assertSupportedParsedResumeSchemaVersion('1.0.0')).not.toThrow();
    expect(() => assertSupportedParsedResumeSchemaVersion('1.9.9')).not.toThrow();
  });

  it('rejects higher major', () => {
    expect(() => assertSupportedParsedResumeSchemaVersion('2.0.0')).toThrow();
  });

  it('rejects invalid version', () => {
    expect(() => assertSupportedParsedResumeSchemaVersion('x')).toThrow();
  });
});

describe('HealthDtoSchema', () => {
  it('validates ok/degraded shape', () => {
    expect(
      HealthDtoSchema.parse({
        status: 'ok',
        db: 'ok',
        version: '0.0.0',
        timestamp: new Date().toISOString(),
      }).status,
    ).toBe('ok');
    expect(
      HealthDtoSchema.safeParse({
        status: 'bad',
        db: 'ok',
        version: '0.0.0',
        timestamp: new Date().toISOString(),
      }).success,
    ).toBe(false);
  });
});
