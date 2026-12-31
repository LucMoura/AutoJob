import { Router } from 'express';
import { AppError, ErrorCode } from '@autojob/shared';
import { z } from 'zod';
import type { createSettingsService } from '../services/settings-service.js';

const PauseBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

const KillSwitchBodySchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict();

const EmptyBodySchema = z.object({}).strict();

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Dados inválidos',
      statusCode: 400,
      retryable: false,
      details: {
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      },
    });
  }
  return parsed.data;
}

function toSettingsInput(settings: {
  killSwitch: boolean;
  discovery: { enabled: boolean; intervalMinutes: number };
  matching: {
    weights: {
      required_skills: number;
      preferred_skills: number;
      experience_years: number;
      education: number;
      languages: number;
      location_workmode: number;
      certifications: number;
    };
    eligibleThreshold: number;
    reviewThreshold: number;
  };
  apply: {
    mode: 'manual' | 'approved' | 'auto';
    dailyLimit: number;
    pausedQueues: Array<'discover' | 'analyze' | 'tailor' | 'apply' | 'maintenance'>;
  };
  tailoring: {
    maxExperiences: number;
    maxBulletsPerExperience: number;
    maxSkillsListed: number;
    includeProjects: boolean;
    includeCertifications: boolean;
    orderExperiencesBy: 'recency' | 'relevance';
  };
}) {
  return {
    killSwitch: settings.killSwitch,
    discovery: {
      enabled: settings.discovery.enabled,
      intervalMinutes: settings.discovery.intervalMinutes,
    },
    matching: {
      weights: { ...settings.matching.weights },
      eligibleThreshold: settings.matching.eligibleThreshold,
      reviewThreshold: settings.matching.reviewThreshold,
    },
    apply: {
      mode: settings.apply.mode,
      dailyLimit: settings.apply.dailyLimit,
      pausedQueues: [...settings.apply.pausedQueues],
    },
    tailoring: { ...settings.tailoring },
  };
}

export function createControlRouter(service: ReturnType<typeof createSettingsService>): Router {
  const router = Router();

  router.post('/control/apply/pause', async (req, res) => {
    // body optional {reason?:string}
    const body = req.body ?? {};
    parseOrThrow(PauseBodySchema, body);
    const current = await service.get();
    const input = toSettingsInput(current);
    const paused = new Set(input.apply.pausedQueues);
    paused.add('apply');
    input.apply.pausedQueues = Array.from(paused) as typeof input.apply.pausedQueues;
    const data = await service.put(input);
    res.json({ data });
  });

  router.post('/control/apply/resume', async (req, res) => {
    // no body expected; accept empty object / undefined
    const body = req.body ?? {};
    parseOrThrow(EmptyBodySchema, body);
    const current = await service.get();
    const input = toSettingsInput(current);
    input.apply.pausedQueues = input.apply.pausedQueues.filter((q) => q !== 'apply');
    const data = await service.put(input);
    res.json({ data });
  });

  router.post('/control/kill-switch', async (req, res) => {
    const body = parseOrThrow(KillSwitchBodySchema, req.body);
    const current = await service.get();
    const input = toSettingsInput(current);
    input.killSwitch = body.enabled;
    const data = await service.put(input);
    res.json({ data });
  });

  return router;
}
