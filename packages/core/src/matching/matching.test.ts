import { describe, expect, it } from 'vitest';
import { AppError, ErrorCode } from '@autojob/shared';
import {
  DEFAULT_MATCHING_CONFIG,
  DEFAULT_MATCHING_WEIGHTS,
  MATCH_RESULT_SCHEMA_VERSION,
  MATCHER_VERSION,
  TAXONOMY_VERSION,
  areSkillsRelated,
  containsTokenNormalized,
  findSkillsInText,
  getDefaultSkillsTaxonomy,
  getSkillByCanonical,
  loadSkillsTaxonomy,
  matchSkillEntryInText,
  normalizeForMatch,
  validateSkillEntry,
} from './index.js';
import type {
  ExtractedRequirement,
  MatchResult,
  MatchingConfig,
  RequirementMatch,
} from './index.js';

describe('normalizeForMatch (TX-1)', () => {
  it('lowercase, remove acentos e colapsa espaços', () => {
    expect(normalizeForMatch('  TypeScript  ')).toBe('typescript');
    expect(normalizeForMatch('Comunicação   Avançada')).toBe('comunicacao avancada');
    expect(normalizeForMatch('NODE.JS')).toBe('node.js');
    expect(normalizeForMatch('  pós-graduação ')).toBe('pos-graduacao');
  });
});

describe('loadSkillsTaxonomy', () => {
  it('carrega e valida a taxonomia padrão', () => {
    const taxonomy = getDefaultSkillsTaxonomy();
    expect(taxonomy.version).toBe(TAXONOMY_VERSION);
    expect(taxonomy.entries.length).toBeGreaterThanOrEqual(10);
    expect(taxonomy.byCanonical.get('typescript')?.label).toBe('TypeScript');
    expect(taxonomy.byCanonical.get('nodejs')?.category).toBe('framework');
  });

  it('rejeita raiz que não é array', () => {
    expect(() => loadSkillsTaxonomy({})).toThrowError(AppError);
    try {
      loadSkillsTaxonomy({});
    } catch (err) {
      const e = err as AppError;
      expect(e.code).toBe(ErrorCode.MATCHING_TAXONOMY_INVALID);
    }
  });

  it('rejeita canonical duplicado', () => {
    const data = [
      { canonical: 'react', label: 'React', category: 'framework', synonyms: [] },
      { canonical: 'react', label: 'React 2', category: 'framework', synonyms: [] },
    ];
    expect(() => loadSkillsTaxonomy(data)).toThrowError(AppError);
    try {
      loadSkillsTaxonomy(data);
    } catch (err) {
      expect((err as AppError).code).toBe(ErrorCode.MATCHING_TAXONOMY_INVALID);
    }
  });

  it('rejeita entrada inválida (categoria desconhecida)', () => {
    expect(() =>
      loadSkillsTaxonomy([{ canonical: 'x', label: 'X', category: 'invalid', synonyms: [] }]),
    ).toThrowError(AppError);
  });

  it('rejeita aliasesRegex inválida', () => {
    expect(() =>
      loadSkillsTaxonomy([
        { canonical: 'x', label: 'X', category: 'tool', synonyms: [], aliasesRegex: ['[invalid'] },
      ]),
    ).toThrowError(AppError);
  });
});

describe('validateSkillEntry', () => {
  it('normaliza canonical e synonyms', () => {
    const entry = validateSkillEntry(
      {
        canonical: ' TypeScript ',
        label: 'TypeScript',
        category: 'language',
        synonyms: [' TS ', 'Type Script'],
      },
      0,
    );
    expect(entry.canonical).toBe('typescript');
    expect(entry.synonyms).toContain('ts');
    expect(entry.synonyms).toContain('type script');
  });
});

describe('matchSkillEntryInText (TX-1)', () => {
  const taxonomy = getDefaultSkillsTaxonomy();
  const ts = getSkillByCanonical(taxonomy, 'typescript')!;
  const node = getSkillByCanonical(taxonomy, 'nodejs')!;
  const js = getSkillByCanonical(taxonomy, 'javascript')!;
  const aws = getSkillByCanonical(taxonomy, 'aws')!;

  it('casa por canonical', () => {
    const m = matchSkillEntryInText('Experiência com TypeScript avançado', ts);
    expect(m?.matchedBy).toBe('canonical');
    expect(m?.matchedToken).toBe('typescript');
  });

  it('casa por synonym (ts)', () => {
    const m = matchSkillEntryInText('Conhecimento em TS e testes', ts);
    expect(m?.matchedBy).toBe('synonym');
    expect(m?.matchedToken).toBe('ts');
  });

  it('casa por synonym com espaço (type script)', () => {
    const m = matchSkillEntryInText('Usamos type script no projeto', ts);
    expect(m?.matchedBy).toBe('synonym');
  });

  it('casa por aliasesRegex (TS maiúsculo no texto original)', () => {
    const m = matchSkillEntryInText('TS', ts);
    expect(m).not.toBeNull();
  });

  it('casa node.js por synonym', () => {
    expect(matchSkillEntryInText('Backend com Node.js e APIs', node)?.entry.canonical).toBe(
      'nodejs',
    );
    expect(matchSkillEntryInText('Experiência em NodeJS', node)).not.toBeNull();
  });

  it('não casa dentro de palavra maior (fronteira)', () => {
    // "ts" não deve casar em "cats"
    const m = matchSkillEntryInText('I love cats', ts);
    // "ts" como token isolado não aparece; aliasesRegex \bTS\b também não casa "cats"
    expect(m).toBeNull();
  });

  it('não casa javascript dentro de typescript por acidente do canonical', () => {
    // javascript canonical não deve aparecer como token isolado em "typescript" (fronteira falha)
    const m = matchSkillEntryInText('typescript only', js);
    expect(m).toBeNull();
  });

  it('casa aliasesRegex case-insensitive (AWS)', () => {
    expect(matchSkillEntryInText('experiência com aws', aws)).not.toBeNull();
    expect(matchSkillEntryInText('Experiência com AWS', aws)).not.toBeNull();
  });

  it('retorna null para texto vazio', () => {
    expect(matchSkillEntryInText('   ', ts)).toBeNull();
  });
});

describe('findSkillsInText', () => {
  it('encontra múltiplas skills sem duplicata', () => {
    const taxonomy = getDefaultSkillsTaxonomy();
    const matches = findSkillsInText('Vaga para React, Node.js e TypeScript (TS)', taxonomy);
    const canonicals = matches.map((m) => m.entry.canonical).sort();
    expect(canonicals).toContain('react');
    expect(canonicals).toContain('nodejs');
    expect(canonicals).toContain('typescript');
    // sem duplicatas
    expect(new Set(canonicals).size).toBe(canonicals.length);
  });

  it('não encontra skill ausente', () => {
    const taxonomy = getDefaultSkillsTaxonomy();
    const matches = findSkillsInText('Procuramos gerente de projetos', taxonomy);
    const canonicals = matches.map((m) => m.entry.canonical);
    expect(canonicals).not.toContain('python');
    expect(canonicals).not.toContain('java');
  });
});

describe('containsTokenNormalized', () => {
  it('respeita fronteira de palavra', () => {
    const text = normalizeForMatch('React e React Native');
    expect(containsTokenNormalized(text, 'react')).toBe(true);
    expect(containsTokenNormalized(text, 'angular')).toBe(false);
  });

  it('token vazio retorna false', () => {
    expect(containsTokenNormalized('qualquer coisa', '')).toBe(false);
  });
});

describe('getSkillByCanonical / areSkillsRelated', () => {
  it('busca por canonical normalizando input', () => {
    const taxonomy = getDefaultSkillsTaxonomy();
    expect(getSkillByCanonical(taxonomy, 'TypeScript')?.canonical).toBe('typescript');
    expect(getSkillByCanonical(taxonomy, 'inexistente')).toBeUndefined();
  });

  it('relacionamento é bidirecional pela declaração (1 salto)', () => {
    const taxonomy = getDefaultSkillsTaxonomy();
    // typescript declara related javascript
    expect(areSkillsRelated(taxonomy, 'typescript', 'javascript')).toBe(true);
    expect(areSkillsRelated(taxonomy, 'javascript', 'typescript')).toBe(true);
    // docker <-> kubernetes
    expect(areSkillsRelated(taxonomy, 'docker', 'kubernetes')).toBe(true);
    // sem relação
    expect(areSkillsRelated(taxonomy, 'python', 'react')).toBe(false);
    // mesma skill
    expect(areSkillsRelated(taxonomy, 'react', 'react')).toBe(false);
  });
});

describe('tipos base (shape)', () => {
  it('DEFAULT_MATCHING_CONFIG tem pesos somando 1 e thresholds válidos', () => {
    const cfg: MatchingConfig = {
      ...DEFAULT_MATCHING_CONFIG,
      weights: { ...DEFAULT_MATCHING_WEIGHTS },
    };
    const sum = Object.values(cfg.weights).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 6);
    expect(cfg.eligibleThreshold).toBe(70);
    expect(cfg.reviewThreshold).toBe(50);
    expect(cfg.reviewThreshold).toBeLessThanOrEqual(cfg.eligibleThreshold);
  });

  it('constrói ExtractedRequirement/RequirementMatch/MatchResult mínimos', () => {
    const req: ExtractedRequirement = {
      id: 'r1',
      category: 'skill',
      text: 'TypeScript',
      canonicalValue: 'typescript',
      level: 'required',
      isHardGate: false,
      confidence: 'high',
      origin: 'requirements_section',
      evidence: { excerpt: '- TypeScript avançado', rule: 'R-SKILL' },
    };
    const match: RequirementMatch = {
      requirementId: 'r1',
      state: 'matched',
      matchedBy: [
        { kind: 'skill', itemId: 'sk-1', evidence: "skill 'typescript' confirmada no perfil" },
      ],
      explanation: 'Você possui TypeScript no perfil.',
    };
    const result: MatchResult = {
      schemaVersion: MATCH_RESULT_SCHEMA_VERSION,
      matcherVersion: MATCHER_VERSION,
      taxonomyVersion: TAXONOMY_VERSION,
      jobId: 'job-1',
      profileSnapshotHash: 'abc123',
      computedAt: '2026-12-28T12:00:00Z',
      requirements: [req],
      matches: [match],
      breakdown: {
        total: 100,
        dimensions: [
          {
            key: 'required_skills',
            weight: 1,
            score: 100,
            contribution: 100,
            requirementIds: ['r1'],
            neutral: false,
          },
        ],
      },
      matched: ['r1'],
      partial: [],
      missing: [],
      blockers: [],
      eligibility: 'eligible',
      explanation: 'Score 100/100 — Elegível.',
      warnings: [],
    };

    expect(result.schemaVersion).toBe('1.0.0');
    expect(result.breakdown.total).toBe(100);
    expect(result.matches[0].matchedBy[0].itemId).toBe('sk-1');
  });
});
