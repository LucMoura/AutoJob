import { describe, expect, it } from 'vitest';
import { AppError, ErrorCode } from '@autojob/shared';
import {
  buildMatchResult,
  computeProfileSnapshotHash,
  matchRequirements,
  scoreMatch,
  validateMatchingConfig,
  DEFAULT_MATCHING_CONFIG,
  DEFAULT_MATCHING_WEIGHTS,
} from './index.js';
import type { ExtractedRequirement, MatchingConfig, MatchingProfile } from './index.js';

function makeProfile(overrides: Partial<MatchingProfile> = {}): MatchingProfile {
  return {
    profileId: 'p-1',
    resumeOriginalId: 'r-1',
    contact: {
      id: 'c-1',
      fullName: 'Ana Silva',
      email: 'ana@example.com',
      location: 'São Paulo, SP',
    },
    summaryVariants: [],
    skills: [
      { id: 'sk-ts', name: 'TypeScript', canonicalName: 'typescript' },
      { id: 'sk-node', name: 'Node.js', canonicalName: 'nodejs' },
      { id: 'sk-docker', name: 'Docker', canonicalName: 'docker' },
    ],
    experiences: [
      {
        id: 'exp-1',
        company: 'ACME',
        role: 'Backend Developer',
        startDate: { year: 2020, month: 1 },
        endDate: { year: 2024, month: 1 },
        isCurrent: false,
        bullets: ['Built APIs with Node.js and TypeScript'],
        skillsMentioned: ['typescript', 'nodejs'],
      },
    ],
    educations: [
      {
        id: 'edu-1',
        institution: 'USP',
        degree: 'Bacharelado em Ciência da Computação',
        fieldOfStudy: 'Ciência da Computação',
      },
    ],
    certifications: [
      { id: 'cert-1', name: 'AWS Certified Solutions Architect', issuer: 'Amazon Web Services' },
    ],
    languages: [
      {
        id: 'lang-en',
        language: 'English',
        languageNormalized: 'english',
        proficiency: 'advanced',
      },
      {
        id: 'lang-pt',
        language: 'Português',
        languageNormalized: 'portuguese',
        proficiency: 'native',
      },
    ],
    projects: [],
    ...overrides,
  };
}

function req(
  partial: Partial<ExtractedRequirement> &
    Pick<ExtractedRequirement, 'id' | 'category' | 'text' | 'level' | 'origin'>,
): ExtractedRequirement {
  return {
    isHardGate: false,
    confidence: 'high',
    evidence: { excerpt: partial.text, rule: 'test' },
    ...partial,
  };
}

describe('validateMatchingConfig (SC-1, EL-1)', () => {
  it('aceita config padrão', () => {
    expect(validateMatchingConfig(DEFAULT_MATCHING_CONFIG)).toEqual(DEFAULT_MATCHING_CONFIG);
  });

  it('rejeita soma de pesos != 1', () => {
    const bad: MatchingConfig = {
      ...DEFAULT_MATCHING_CONFIG,
      weights: { ...DEFAULT_MATCHING_WEIGHTS, required_skills: 0.9 },
    };
    try {
      validateMatchingConfig(bad);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe(ErrorCode.MATCHING_CONFIG_INVALID);
    }
  });

  it('rejeita peso fora do intervalo', () => {
    const bad: MatchingConfig = {
      ...DEFAULT_MATCHING_CONFIG,
      weights: { ...DEFAULT_MATCHING_WEIGHTS, required_skills: -0.1, preferred_skills: 0.5 },
    };
    expect(() => validateMatchingConfig(bad)).toThrowError(AppError);
  });

  it('rejeita reviewThreshold > eligibleThreshold (EL-1)', () => {
    const bad: MatchingConfig = {
      ...DEFAULT_MATCHING_CONFIG,
      eligibleThreshold: 50,
      reviewThreshold: 80,
    };
    expect(() => validateMatchingConfig(bad)).toThrowError(AppError);
  });

  it('rejeita threshold não inteiro', () => {
    const bad = {
      ...DEFAULT_MATCHING_CONFIG,
      eligibleThreshold: 70.5,
    } as unknown as MatchingConfig;
    expect(() => validateMatchingConfig(bad)).toThrowError(AppError);
  });
});

describe('matchRequirements - skills', () => {
  it('matched por canonical', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'skill',
          text: 'TypeScript',
          canonicalValue: 'typescript',
          level: 'required',
          origin: 'requirements_section',
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('matched');
    expect(matches[0].matchedBy[0].itemId).toBe('sk-ts');
    expect(matches[0].explanation).toContain('TypeScript');
  });

  it('partial por skill relacionada (docker -> kubernetes)', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'skill',
          text: 'Kubernetes',
          canonicalValue: 'kubernetes',
          level: 'required',
          origin: 'requirements_section',
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('partial');
    expect(matches[0].matchedBy[0].itemId).toBe('sk-docker');
    expect(matches[0].explanation.toLowerCase()).toContain('relacion');
  });

  it('missing quando skill não existe', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'skill',
          text: 'Terraform',
          canonicalValue: 'terraform',
          level: 'required',
          origin: 'requirements_section',
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('missing');
    expect(matches[0].matchedBy).toHaveLength(0);
  });
});

describe('matchRequirements - experience_years (MT-2)', () => {
  it('matched quando anos >= exigido', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'experience_years',
          text: '3 anos de experiência',
          canonicalValue: '3',
          level: 'required',
          origin: 'requirements_section',
        }),
      ],
      profile,
      { asOf: '2026-01-01T00:00:00Z' },
    );
    expect(matches[0].state).toBe('matched');
    expect(matches[0].matchedBy.length).toBeGreaterThan(0);
  });

  it('partial quando >= 70% do exigido', () => {
    const profile = makeProfile({
      experiences: [
        {
          id: 'exp-1',
          company: 'ACME',
          role: 'Dev',
          startDate: { year: 2023, month: 1 },
          endDate: { year: 2026, month: 1 },
          isCurrent: false,
          bullets: [],
          skillsMentioned: [],
        },
      ],
    });
    // 3 years actual vs 4 required = 75%
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'experience_years',
          text: '4 anos de experiência',
          canonicalValue: '4',
          level: 'required',
          origin: 'requirements_section',
        }),
      ],
      profile,
      { asOf: '2026-01-01T00:00:00Z' },
    );
    expect(matches[0].state).toBe('partial');
  });

  it('missing quando < 70%', () => {
    const profile = makeProfile({
      experiences: [
        {
          id: 'exp-1',
          company: 'ACME',
          role: 'Dev',
          startDate: { year: 2025, month: 1 },
          endDate: { year: 2026, month: 1 },
          isCurrent: false,
          bullets: [],
          skillsMentioned: [],
        },
      ],
    });
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'experience_years',
          text: '5 anos de experiência',
          canonicalValue: '5',
          level: 'required',
          origin: 'requirements_section',
        }),
      ],
      profile,
      { asOf: '2026-01-01T00:00:00Z' },
    );
    expect(matches[0].state).toBe('missing');
  });

  it('não duplica meses sobrepostos (união)', () => {
    const profile = makeProfile({
      experiences: [
        {
          id: 'e1',
          company: 'A',
          role: 'Dev',
          startDate: { year: 2020, month: 1 },
          endDate: { year: 2022, month: 1 },
          isCurrent: false,
          bullets: [],
        },
        {
          id: 'e2',
          company: 'B',
          role: 'Dev',
          startDate: { year: 2021, month: 1 },
          endDate: { year: 2023, month: 1 },
          isCurrent: false,
          bullets: [],
        },
      ],
    });
    // union is 3 years (2020-2023), not 4
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'experience_years',
          text: '4 anos de experiência',
          canonicalValue: '4',
          level: 'required',
          origin: 'requirements_section',
        }),
      ],
      profile,
      { asOf: '2026-01-01T00:00:00Z' },
    );
    expect(matches[0].state).toBe('partial'); // 3/4 = 75%
  });
});

describe('matchRequirements - education/certification/language/location/authorization/other', () => {
  it('education matched quando grau >= exigido', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'education',
          text: 'Ensino superior completo',
          canonicalValue: 'bachelor',
          level: 'required',
          origin: 'requirements_section',
          isHardGate: true,
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('matched');
  });

  it('education partial quando grau inferior', () => {
    const profile = makeProfile({
      educations: [{ id: 'edu-t', institution: 'ETEC', degree: 'Técnico em Informática' }],
    });
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'education',
          text: 'Bacharelado',
          canonicalValue: 'bachelor',
          level: 'required',
          origin: 'requirements_section',
          isHardGate: true,
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('partial');
  });

  it('certification matched por família', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'certification',
          text: 'Certificação AWS',
          canonicalValue: 'aws',
          level: 'preferred',
          origin: 'requirements_section',
        }),
      ],
      profile,
      { asOf: '2026-01-01T00:00:00Z' },
    );
    expect(matches[0].state).toBe('matched');
    expect(matches[0].matchedBy[0].itemId).toBe('cert-1');
  });

  it('certification missing quando não existe', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'certification',
          text: 'PMP',
          canonicalValue: 'pmp',
          level: 'required',
          origin: 'requirements_section',
          isHardGate: true,
        }),
      ],
      profile,
      { asOf: '2026-01-01T00:00:00Z' },
    );
    expect(matches[0].state).toBe('missing');
  });

  it('language matched quando proficiência >= exigida', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'language',
          text: 'Inglês avançado',
          canonicalValue: 'english:avancado',
          level: 'required',
          origin: 'requirements_section',
          isHardGate: true,
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('matched');
  });

  it('language partial quando idioma existe sem proficiência registrada', () => {
    const profile = makeProfile({
      languages: [{ id: 'l1', language: 'English', languageNormalized: 'english' }],
    });
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'language',
          text: 'Inglês fluente',
          canonicalValue: 'english:fluente',
          level: 'required',
          origin: 'requirements_section',
          isHardGate: true,
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('partial');
  });

  it('language missing quando ausente', () => {
    const profile = makeProfile({ languages: [] });
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'language',
          text: 'Espanhol',
          canonicalValue: 'spanish',
          level: 'required',
          origin: 'requirements_section',
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('missing');
  });

  it('work_mode remote => matched', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'work_mode',
          text: 'Remoto',
          canonicalValue: 'remote',
          level: 'preferred',
          origin: 'description',
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('matched');
  });

  it('location unknown quando perfil sem localização e vaga presencial', () => {
    const profile = makeProfile({ contact: { id: 'c1', fullName: 'Ana' }, location: undefined });
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'location',
          text: 'Presencial em Curitiba - PR',
          canonicalValue: 'onsite',
          level: 'required',
          origin: 'requirements_section',
          isHardGate: true,
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('unknown');
  });

  it('authorization unknown quando não declarada (MT-1)', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'authorization',
          text: 'Autorização de trabalho',
          canonicalValue: 'work_authorization',
          level: 'required',
          origin: 'requirements_section',
          isHardGate: true,
          confidence: 'high',
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('unknown');
  });

  it('authorization matched quando declarada', () => {
    const profile = makeProfile({ workAuthorization: 'authorized' });
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'authorization',
          text: 'Autorização de trabalho',
          canonicalValue: 'work_authorization',
          level: 'required',
          origin: 'requirements_section',
          isHardGate: true,
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('matched');
  });

  it('other => unknown', () => {
    const profile = makeProfile();
    const matches = matchRequirements(
      [
        req({
          id: 'r1',
          category: 'other',
          text: 'Disponibilidade para viagens',
          level: 'required',
          origin: 'requirements_section',
          confidence: 'low',
        }),
      ],
      profile,
    );
    expect(matches[0].state).toBe('unknown');
  });
});

describe('scoreMatch / buildMatchResult', () => {
  const baseReqs: ExtractedRequirement[] = [
    req({
      id: 'r-ts',
      category: 'skill',
      text: 'TypeScript',
      canonicalValue: 'typescript',
      level: 'required',
      origin: 'requirements_section',
    }),
    req({
      id: 'r-node',
      category: 'skill',
      text: 'Node.js',
      canonicalValue: 'nodejs',
      level: 'required',
      origin: 'requirements_section',
    }),
    req({
      id: 'r-k8s',
      category: 'skill',
      text: 'Kubernetes',
      canonicalValue: 'kubernetes',
      level: 'preferred',
      origin: 'requirements_section',
    }),
    req({
      id: 'r-terraform',
      category: 'skill',
      text: 'Terraform',
      canonicalValue: 'terraform',
      level: 'required',
      origin: 'requirements_section',
    }),
    req({
      id: 'r-years',
      category: 'experience_years',
      text: '3 anos de experiência',
      canonicalValue: '3',
      level: 'required',
      origin: 'requirements_section',
    }),
    req({
      id: 'r-edu',
      category: 'education',
      text: 'Bacharelado',
      canonicalValue: 'bachelor',
      level: 'required',
      origin: 'requirements_section',
      isHardGate: true,
    }),
    req({
      id: 'r-en',
      category: 'language',
      text: 'Inglês avançado',
      canonicalValue: 'english:avancado',
      level: 'required',
      origin: 'requirements_section',
      isHardGate: true,
    }),
  ];

  it('calcula score, breakdown e listas', () => {
    const profile = makeProfile();
    const matches = matchRequirements(baseReqs, profile, { asOf: '2026-01-01T00:00:00Z' });
    const scored = scoreMatch({
      requirements: baseReqs,
      matches,
      profile,
      config: DEFAULT_MATCHING_CONFIG,
      asOf: '2026-01-01T00:00:00Z',
    });

    expect(scored.matched).toContain('r-ts');
    expect(scored.matched).toContain('r-node');
    expect(scored.matched).toContain('r-years');
    expect(scored.matched).toContain('r-edu');
    expect(scored.matched).toContain('r-en');
    expect(scored.partial).toContain('r-k8s');
    expect(scored.missing).toContain('r-terraform');

    expect(scored.breakdown.total).toBeGreaterThanOrEqual(0);
    expect(scored.breakdown.total).toBeLessThanOrEqual(100);
    expect(Number.isInteger(scored.breakdown.total)).toBe(true);

    const reqSkills = scored.breakdown.dimensions.find((d) => d.key === 'required_skills');
    expect(reqSkills).toBeDefined();
    expect(reqSkills!.neutral).toBe(false);
    // 2 matched + 0.5*0 out of 3 required skills = 66.67
    expect(reqSkills!.score).toBeCloseTo(66.7, 0);

    const prefSkills = scored.breakdown.dimensions.find((d) => d.key === 'preferred_skills');
    expect(prefSkills!.score).toBeCloseTo(50, 0); // partial

    // weights renormalized? all 7 dimensions present? education/languages/experience/skills/certs/location
    // certs and location not present in reqs => neutral
    const certDim = scored.breakdown.dimensions.find((d) => d.key === 'certifications');
    expect(certDim!.neutral).toBe(true);
    expect(certDim!.weight).toBe(0);

    // active weights renormalized (no certs, no location_workmode)
    const activeWeightSum = scored.breakdown.dimensions
      .filter((d) => !d.neutral)
      .reduce((a, d) => a + d.weight, 0);
    expect(activeWeightSum).toBeCloseTo(1, 1);
  });

  it('buildMatchResult monta resultado completo e determinístico', () => {
    const profile = makeProfile();
    const input = {
      jobId: 'job-1',
      profile,
      requirements: baseReqs,
      computedAt: '2026-12-28T12:00:00Z',
      config: DEFAULT_MATCHING_CONFIG,
      asOf: '2026-01-01T00:00:00Z',
    };
    const a = buildMatchResult(input);
    const b = buildMatchResult(input);
    expect(a).toEqual(b);
    expect(a.schemaVersion).toBe('1.0.0');
    expect(a.matcherVersion).toBe('0.1.0');
    expect(a.jobId).toBe('job-1');
    expect(a.profileSnapshotHash).toBe(computeProfileSnapshotHash(profile));
    expect(a.computedAt).toBe('2026-12-28T12:00:00Z');
    expect(a.eligibility).toBe('eligible');
    expect(a.explanation).toContain('Score');
    expect(a.explanation).toContain('Elegível');
    expect(a.explanation).toContain('Requisitos atendidos');
    expect(a.explanation).toContain('Bloqueadores: nenhum.');
  });

  it('EX-3: zero requisitos => review, score 0, warning MATCHING_NO_REQUIREMENTS', () => {
    const profile = makeProfile();
    const result = buildMatchResult({
      jobId: 'job-empty',
      profile,
      requirements: [],
      computedAt: '2026-12-28T12:00:00Z',
      asOf: '2026-01-01T00:00:00Z',
    });
    expect(result.breakdown.total).toBe(0);
    expect(result.breakdown.dimensions).toHaveLength(0);
    expect(result.eligibility).toBe('review');
    expect(result.warnings.some((w) => w.code === 'MATCHING_NO_REQUIREMENTS')).toBe(true);
    expect(result.matched).toHaveLength(0);
  });

  it('SC-2: renormaliza pesos quando dimensões neutras', () => {
    const profile = makeProfile();
    // only required skills
    const reqs: ExtractedRequirement[] = [
      req({
        id: 'r1',
        category: 'skill',
        text: 'TypeScript',
        canonicalValue: 'typescript',
        level: 'required',
        origin: 'requirements_section',
      }),
    ];
    const result = buildMatchResult({
      jobId: 'j',
      profile,
      requirements: reqs,
      computedAt: '2026-01-01T00:00:00Z',
    });
    const active = result.breakdown.dimensions.filter((d) => !d.neutral);
    expect(active).toHaveLength(1);
    expect(active[0].key).toBe('required_skills');
    expect(active[0].weight).toBe(1);
    expect(result.breakdown.total).toBe(100);
  });
});

describe('blockers e elegibilidade (EL-1..EL-3, MT-1)', () => {
  it('hardGate missing high => not_eligible', () => {
    const profile = makeProfile({ educations: [] });
    const reqs: ExtractedRequirement[] = [
      req({
        id: 'r1',
        category: 'skill',
        text: 'TypeScript',
        canonicalValue: 'typescript',
        level: 'required',
        origin: 'requirements_section',
      }),
      req({
        id: 'r-edu',
        category: 'education',
        text: 'Bacharelado',
        canonicalValue: 'bachelor',
        level: 'required',
        origin: 'requirements_section',
        isHardGate: true,
        confidence: 'high',
      }),
    ];
    const result = buildMatchResult({
      jobId: 'j',
      profile,
      requirements: reqs,
      computedAt: '2026-01-01T00:00:00Z',
    });
    expect(
      result.blockers.some((b) => b.requirementId === 'r-edu' && b.reason === 'missing_hard_gate'),
    ).toBe(true);
    expect(result.eligibility).toBe('not_eligible');
  });

  it('hardGate unknown (authorization não declarada) => review, não reprova (MT-1)', () => {
    const profile = makeProfile(); // no workAuthorization
    const reqs: ExtractedRequirement[] = [
      req({
        id: 'r1',
        category: 'skill',
        text: 'TypeScript',
        canonicalValue: 'typescript',
        level: 'required',
        origin: 'requirements_section',
      }),
      req({
        id: 'r-auth',
        category: 'authorization',
        text: 'Autorização de trabalho',
        canonicalValue: 'work_authorization',
        level: 'required',
        origin: 'requirements_section',
        isHardGate: true,
        confidence: 'high',
      }),
    ];
    const result = buildMatchResult({
      jobId: 'j',
      profile,
      requirements: reqs,
      computedAt: '2026-01-01T00:00:00Z',
    });
    const authBlocker = result.blockers.find((b) => b.requirementId === 'r-auth');
    expect(authBlocker?.reason).toBe('unknown_hard_gate');
    expect(result.eligibility).toBe('review');
  });

  it('hardGate missing medium confidence => review (EL-3), não not_eligible', () => {
    const profile = makeProfile({ certifications: [] });
    const reqs: ExtractedRequirement[] = [
      req({
        id: 'r1',
        category: 'skill',
        text: 'TypeScript',
        canonicalValue: 'typescript',
        level: 'required',
        origin: 'requirements_section',
      }),
      req({
        id: 'r-cert',
        category: 'certification',
        text: 'Certificação AWS',
        canonicalValue: 'aws',
        level: 'required',
        origin: 'requirements_section',
        isHardGate: true,
        confidence: 'medium',
      }),
    ];
    const result = buildMatchResult({
      jobId: 'j',
      profile,
      requirements: reqs,
      computedAt: '2026-01-01T00:00:00Z',
      asOf: '2026-01-01T00:00:00Z',
    });
    expect(
      result.blockers.some((b) => b.requirementId === 'r-cert' && b.reason === 'missing_hard_gate'),
    ).toBe(true);
    expect(result.eligibility).toBe('review');
  });

  it('score abaixo de reviewThreshold sem blockers => not_eligible', () => {
    const profile = makeProfile({
      skills: [],
      experiences: [],
      educations: [],
      languages: [],
      certifications: [],
    });
    const reqs: ExtractedRequirement[] = [
      req({
        id: 'r1',
        category: 'skill',
        text: 'Python',
        canonicalValue: 'python',
        level: 'required',
        origin: 'requirements_section',
      }),
      req({
        id: 'r2',
        category: 'skill',
        text: 'Java',
        canonicalValue: 'java',
        level: 'required',
        origin: 'requirements_section',
      }),
    ];
    const result = buildMatchResult({
      jobId: 'j',
      profile,
      requirements: reqs,
      computedAt: '2026-01-01T00:00:00Z',
    });
    expect(result.breakdown.total).toBe(0);
    expect(result.eligibility).toBe('not_eligible');
  });

  it('thresholds: score entre review e eligible => review', () => {
    const profile = makeProfile({
      skills: [{ id: 'sk-ts', name: 'TypeScript', canonicalName: 'typescript' }],
      experiences: [],
      educations: [],
      languages: [],
      certifications: [],
    });
    // 1 of 2 required skills matched => 50% on required_skills (only dimension) => total 50
    const reqs: ExtractedRequirement[] = [
      req({
        id: 'r1',
        category: 'skill',
        text: 'TypeScript',
        canonicalValue: 'typescript',
        level: 'required',
        origin: 'requirements_section',
      }),
      req({
        id: 'r2',
        category: 'skill',
        text: 'Python',
        canonicalValue: 'python',
        level: 'required',
        origin: 'requirements_section',
      }),
    ];
    const result = buildMatchResult({
      jobId: 'j',
      profile,
      requirements: reqs,
      computedAt: '2026-01-01T00:00:00Z',
    });
    expect(result.breakdown.total).toBe(50);
    expect(result.eligibility).toBe('review');
  });
});

describe('determinismo e perfil não confirmado', () => {
  it('mesma entrada => mesma saída (inclui explanation)', () => {
    const profile = makeProfile();
    const reqs: ExtractedRequirement[] = [
      req({
        id: 'r1',
        category: 'skill',
        text: 'TypeScript',
        canonicalValue: 'typescript',
        level: 'required',
        origin: 'requirements_section',
      }),
      req({
        id: 'r2',
        category: 'language',
        text: 'Inglês avançado',
        canonicalValue: 'english:avancado',
        level: 'required',
        origin: 'requirements_section',
        isHardGate: true,
      }),
    ];
    const input = {
      jobId: 'job-x',
      profile,
      requirements: reqs,
      computedAt: '2026-01-01T00:00:00Z',
      asOf: '2026-01-01T00:00:00Z',
    };
    const a = buildMatchResult(input);
    const b = buildMatchResult(input);
    expect(a).toEqual(b);
    expect(a.explanation).toBe(b.explanation);
  });

  it('config inválida => MATCHING_CONFIG_INVALID', () => {
    const profile = makeProfile();
    const bad = { ...DEFAULT_MATCHING_CONFIG, reviewThreshold: 90, eligibleThreshold: 10 };
    expect(() =>
      buildMatchResult({
        jobId: 'j',
        profile,
        requirements: [],
        computedAt: '2026-01-01T00:00:00Z',
        config: bad,
      }),
    ).toThrowError(AppError);
    try {
      buildMatchResult({
        jobId: 'j',
        profile,
        requirements: [],
        computedAt: '2026-01-01T00:00:00Z',
        config: bad,
      });
    } catch (e) {
      expect((e as AppError).code).toBe(ErrorCode.MATCHING_CONFIG_INVALID);
    }
  });

  it('perfil explicitamente não confirmado => MATCHING_PROFILE_NOT_CONFIRMED', () => {
    const profile = makeProfile();
    expect(() =>
      buildMatchResult({
        jobId: 'j',
        profile,
        requirements: [],
        computedAt: '2026-01-01T00:00:00Z',
        profileConfirmed: false,
      }),
    ).toThrowError(AppError);
    try {
      buildMatchResult({
        jobId: 'j',
        profile,
        requirements: [],
        computedAt: '2026-01-01T00:00:00Z',
        profileConfirmed: false,
      });
    } catch (e) {
      expect((e as AppError).code).toBe(ErrorCode.MATCHING_PROFILE_NOT_CONFIRMED);
    }
  });
});
