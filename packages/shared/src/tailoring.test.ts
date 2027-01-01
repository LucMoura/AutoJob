import { describe, expect, it } from 'vitest';
import {
  IntegrityCheckSchema,
  TailoringMatchInputSchema,
  TailoringOperationSchema,
  TailoringPlanSchema,
  type IntegrityCheck,
  type TailoringMatchInput,
  type TailoringPlan,
} from './index.js';

const validPlan: TailoringPlan = {
  schemaVersion: '1.0.0',
  planId: '11111111-1111-4111-8111-111111111111',
  resumeOriginalId: '22222222-2222-4222-8222-222222222222',
  profileId: '33333333-3333-4333-8333-333333333333',
  jobId: '44444444-4444-4444-8444-444444444444',
  jobAnalysisId: '55555555-5555-4555-8555-555555555555',
  template: { id: 'classic-ats', version: '1.0.0' },
  operations: [
    {
      op: 'select',
      itemId: 'exp-1',
      section: 'experience',
      reason: { matchedRequirements: ['req-1'], relevanceScore: 0.9 },
    },
    { op: 'reorder', section: 'skills', orderedIds: ['s1', 's2'] },
    { op: 'highlight', itemId: 's1', section: 'skills', mode: 'bold' },
    { op: 'truncate', itemId: 'exp-1', section: 'experience', maxBullets: 3 },
    { op: 'set-summary-variant', summaryVariantId: 'sum-1' },
  ],
  inputsHash: 'a'.repeat(64),
  planHash: 'b'.repeat(64),
  createdAt: '2026-12-30T12:00:00.000Z',
};

describe('TailoringPlanSchema', () => {
  it('parses a valid plan (all operation types)', () => {
    const parsed = TailoringPlanSchema.parse(validPlan);
    expect(parsed.planId).toBe(validPlan.planId);
    expect(parsed.operations).toHaveLength(5);
  });

  it('accepts forward-compat extra fields on versioned plan', () => {
    const parsed = TailoringPlanSchema.parse({ ...validPlan, futureField: 'ok' });
    expect((parsed as Record<string, unknown>).futureField).toBe('ok');
  });

  it('rejects invalid plan (bad uuid / missing required)', () => {
    expect(() => TailoringPlanSchema.parse({ ...validPlan, planId: 'not-a-uuid' })).toThrow();
    const { jobId: _omit, ...missing } = validPlan;
    expect(() => TailoringPlanSchema.parse(missing)).toThrow();
  });

  it('rejects unknown schemaVersion', () => {
    expect(() => TailoringPlanSchema.parse({ ...validPlan, schemaVersion: '2.0.0' })).toThrow();
  });
});

describe('TailoringOperationSchema', () => {
  it('rejects invalid operation discriminant/payload', () => {
    expect(() => TailoringOperationSchema.parse({ op: 'delete', itemId: 'x' })).toThrow();
    expect(() =>
      TailoringOperationSchema.parse({
        op: 'highlight',
        itemId: 'x',
        section: 'skills',
        mode: 'italic',
      }),
    ).toThrow();
    expect(() =>
      TailoringOperationSchema.parse({ op: 'select', itemId: 'x', section: 'skills', reason: {} }),
    ).toThrow();
  });
});

describe('IntegrityCheckSchema', () => {
  it('parses a valid integrity check', () => {
    const value: IntegrityCheck = {
      ok: false,
      tailoredResumeId: '66666666-6666-4666-8666-666666666666',
      planHash: 'c'.repeat(64),
      templateId: 'classic-ats',
      templateVersion: '1.0.0',
      checkedAt: '2026-12-30T12:00:00.000Z',
      checkerVersion: '1.0.0',
      violations: [
        {
          code: 'INVENTED_SKILL',
          message: 'Skill não encontrada no canônico',
          path: 'skills[0]',
          expected: 'TypeScript',
          found: 'Rust',
        },
      ],
    };
    const parsed = IntegrityCheckSchema.parse(value);
    expect(parsed.ok).toBe(false);
    expect(parsed.violations[0]?.code).toBe('INVENTED_SKILL');
  });

  it('rejects invalid integrity check', () => {
    expect(() =>
      IntegrityCheckSchema.parse({
        ok: true,
        tailoredResumeId: 'bad',
        planHash: 'x',
        templateId: 't',
        templateVersion: '1',
        checkedAt: 'not-a-date',
        checkerVersion: '1',
        violations: [],
      }),
    ).toThrow();
    expect(() =>
      IntegrityCheckSchema.parse({
        ok: true,
        tailoredResumeId: '66666666-6666-4666-8666-666666666666',
        planHash: 'x',
        templateId: 't',
        templateVersion: '1',
        checkedAt: '2026-12-30T12:00:00.000Z',
        checkerVersion: '1',
        violations: [{ code: 'NOPE', message: 'x' }],
      }),
    ).toThrow();
  });
});

describe('TailoringMatchInputSchema', () => {
  it('parses a valid minimal match input and tolerates extra fields', () => {
    const value: TailoringMatchInput = {
      schemaVersion: '1.0.0',
      jobId: '44444444-4444-4444-8444-444444444444',
      jobAnalysisId: '55555555-5555-4555-8555-555555555555',
      requirements: [
        {
          id: 'r1',
          category: 'skill',
          text: 'TypeScript',
          canonicalValue: 'typescript',
          level: 'required',
        },
      ],
      matches: [
        {
          requirementId: 'r1',
          state: 'matched',
          matchedBy: [{ kind: 'skill', itemId: 'skill-1', evidence: { source: 'profile' } }],
        },
      ],
      matched: ['r1'],
      partial: [],
      missing: [],
    };
    const parsed = TailoringMatchInputSchema.parse({
      ...value,
      // forward-compat extra field (future MatchResult shape)
      score: 0.82,
      requirements: [{ ...value.requirements[0], futureMeta: true }],
    });
    expect(parsed.jobId).toBe(value.jobId);
    expect((parsed as Record<string, unknown>).score).toBe(0.82);
    expect((parsed.requirements[0] as Record<string, unknown>).futureMeta).toBe(true);
  });

  it('rejects invalid match input', () => {
    expect(() =>
      TailoringMatchInputSchema.parse({
        schemaVersion: '1.0.0',
        jobId: 'bad',
        requirements: [],
        matches: [],
      }),
    ).toThrow();
    expect(() =>
      TailoringMatchInputSchema.parse({
        schemaVersion: '1.0.0',
        jobId: '44444444-4444-4444-8444-444444444444',
        requirements: [{ id: 'r1', category: 'nope', text: 'x', level: 'required' }],
        matches: [],
      }),
    ).toThrow();
  });
});
