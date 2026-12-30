import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MATCHING_WEIGHTS,
  DEFAULT_SETTINGS,
  DEFAULT_TAILORING_CONFIG,
  SourceRefSchema,
} from '@autojob/shared';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const schemaPath = resolve(pkgRoot, 'prisma/schema.prisma');
const migrationPath = resolve(pkgRoot, 'prisma/migrations/0001_init/migration.sql');
const migration0002Path = resolve(pkgRoot, 'prisma/migrations/0002_resume_review/migration.sql');
const seedPath = resolve(pkgRoot, 'prisma/seed.ts');

const schema = readFileSync(schemaPath, 'utf8');
const migration = readFileSync(migrationPath, 'utf8');
const migration0002 = readFileSync(migration0002Path, 'utf8');
const seed = readFileSync(seedPath, 'utf8');

describe('schema contract (SPEC-db / SPEC-shared)', () => {
  it('contém enums 1:1 do catálogo compartilhado', () => {
    const requiredEnums = [
      'enum QueueName',
      'enum TaskRunStatus',
      'enum JobStatus',
      'enum WorkMode',
      'enum SeniorityLevel',
      'enum ContractType',
      'enum EligibilityDecision',
      'enum RequirementCategory',
      'enum RequirementLevel',
      'enum MatchState',
      'enum ResumeOriginalStatus',
      'enum TailoredResumeStatus',
      'enum Confidence',
      'enum DatePrecision',
      'enum SkillLevel',
      'enum LanguageProficiency',
      'enum ApplyState',
      'enum EvidenceType',
      'enum PlatformSessionStatus',
      'enum ApplicationStatus',
      'enum ApplicationMode',
      'enum Actor',
      'enum JobSourceKind',
      'enum ResumeFormat',
      'enum LogLevel',
      'enum ResumeSection',
    ];

    for (const name of requiredEnums) {
      expect(schema, name).toContain(name);
    }
  });

  it('contém tabelas-chave do domínio e rastreabilidade', () => {
    const requiredModels = [
      'model Profile',
      'model ResumeOriginal',
      'model Skill',
      'model Experience',
      'model Education',
      'model Project',
      'model Certification',
      'model Language',
      'model SummaryVariant',
      'model JobSource',
      'model Job',
      'model JobAnalysis',
      'model TailoredResume',
      'model Application',
      'model ApplicationEvent',
      'model AutomationLog',
      'model TaskRun',
      'model Settings',
      'model PlatformSession',
    ];
    for (const name of requiredModels) {
      expect(schema, name).toContain(name);
    }
  });

  it('declara constraints/índices críticos no schema', () => {
    const mustHave = [
      '@@unique([email], map: "uq_profile_email")',
      '@@unique([fileHash], map: "uq_resume_original_file_hash")',
      '@@unique([profileId, nameNormalized], map: "uq_skill_profile_name")',
      '@@unique([profileId, languageNormalized], map: "uq_language_profile_language")',
      '@@unique([adapterId], map: "uq_job_source_adapter")',
      '@@unique([fingerprint], map: "uq_job_fingerprint")',
      '@@unique([jobSourceId, externalId], map: "uq_job_source_external")',
      '@@unique([jobId, matcherVersion, profileSnapshotHash], map: "uq_job_analysis_dedupe")',
      '@@unique([resumeOriginalId, jobId, templateVersion, planHash], map: "uq_tailored_resume_dedupe")',
      '@@unique([jobId, profileId], map: "uq_application_job_profile")',
      '@@unique([queue, idempotencyKey, attemptSeq], map: "uq_task_run_idempotency")',
      '@@unique([adapterId], map: "uq_platform_session_adapter")',
      '@@index([contentFingerprint], map: "idx_job_content_fingerprint")',
      '@@index([status, lastHeartbeatAt], map: "idx_task_run_stuck")',
    ];
    for (const token of mustHave) {
      expect(schema, token).toContain(token);
    }
  });

  it('migration SQL inclui CHECKs e partial unique manuais obrigatórios', () => {
    const requiredSql = [
      'ck_experience_end_after_start',
      'ck_experience_current_open',
      'ck_education_end_after_start',
      'ck_certification_expires_after_issued',
      'ck_job_last_seen_after_first',
      'ck_job_analysis_score',
      'ck_tailored_rendered_has_file',
      'ck_application_submitted_confirmed',
      'ck_application_paused_reason',
      'ck_task_run_progress',
      'ck_task_run_attempt_seq',
      'uq_summary_variant_primary',
      "\"confirmation\"->>'confirmed' = 'true'",
      "jsonb_typeof(\"confirmation\"->'evidence') = 'array'",
      'jsonb_array_length("confirmation"->\'evidence\') > 0',
      'WHERE "is_primary" = true',
    ];

    for (const token of requiredSql) {
      expect(migration, token).toContain(token);
    }
  });

  it('migration preserva rastreabilidade e semânticas críticas', () => {
    expect(migration).toContain('ON DELETE CASCADE ON UPDATE CASCADE'); // application_event -> application
    expect(migration).toContain('CREATE UNIQUE INDEX "uq_task_run_idempotency"');
    expect(migration).toContain('"attempt_seq" INTEGER NOT NULL DEFAULT 1');
    expect(migration).toContain('"status" "TailoredResumeStatus" NOT NULL DEFAULT \'planned\'');
  });
});

describe('0002_resume_review (SPEC-db v1.1.0 / PR-4)', () => {
  it('schema declara parsed_data/review_revision e CHECK de review_revision', () => {
    expect(schema).toContain('parsedData     Json?');
    expect(schema).toContain('@map("parsed_data")');
    expect(schema).toContain('reviewRevision Int');
    expect(schema).toContain('@map("review_revision")');
    expect(schema).toContain('@default(0)');
    expect(schema).toContain('ck_resume_original_review_revision');
    // B4: education.location reservada
    expect(schema).toContain('Reservado/não usado na Fase 1 (B4)');
  });

  it('migration 0002 adiciona colunas e CHECK nomeado', () => {
    expect(migration0002).toContain('ADD COLUMN IF NOT EXISTS "parsed_data" JSONB');
    expect(migration0002).toContain(
      'ADD COLUMN IF NOT EXISTS "review_revision" INTEGER NOT NULL DEFAULT 0',
    );
    expect(migration0002).toContain('ck_resume_original_review_revision');
    expect(migration0002).toContain('CHECK ("review_revision" >= 0)');
  });

  it('migration 0002 normaliza paths legados removendo prefixo storage/', () => {
    expect(migration0002).toContain("regexp_replace(\"file_path\", '^storage/', '')");
    expect(migration0002).toContain("regexp_replace(\"raw_text_path\", '^storage/', '')");
    expect(migration0002).toContain(
      'WHERE "file_path" LIKE \'storage/%\' OR "raw_text_path" LIKE \'storage/%\'',
    );
  });

  it('migration 0002 normaliza settings legados apenas para updated_by=system', () => {
    expect(migration0002).toContain('WHERE "key" = \'matching.weights\'');
    expect(migration0002).toContain('WHERE "key" = \'tailoring.config\'');
    expect(migration0002).toContain('AND "updated_by" = \'system\'');
    // não deve tocar usuário
    expect(migration0002).not.toContain("updated_by = 'user'");
  });

  it('migration 0002 corrige source_refs inválidos de forma conservadora/determinística', () => {
    for (const table of [
      'skill',
      'language',
      'summary_variant',
      'experience',
      'education',
      'project',
      'certification',
    ]) {
      expect(migration0002, table).toContain(`UPDATE "${table}"`);
    }
    expect(migration0002).toContain('jsonb_typeof("source_refs") <> \'array\'');
    expect(migration0002).toContain("NOT (elem ? 'resumeOriginalId')");
    expect(migration0002).toContain("NOT (elem ? 'rawExcerpt')");
    expect(migration0002).toContain("NOT (elem ? 'confidence')");
    // fallback conservador sem resume_original_id
    expect(migration0002).toContain("ELSE '[]'::jsonb");
  });
});

describe('drift de defaults/seed (SPEC-db v1.1.0 / M2/M3/M12)', () => {
  function parseSqlJsonLiteral(sql: string, key: string): unknown {
    // captura o literal JSON usado no UPDATE ... WHERE "key" = '<key>'
    const re = new RegExp(
      `SET "value" = '((?:\\{[^']+\\}))'::jsonb\\s+WHERE "key" = '${key.replace('.', '\\.')}'`,
      'm',
    );
    const m = sql.match(re);
    expect(m, `literal SQL para ${key}`).not.toBeNull();
    return JSON.parse(m![1]!);
  }

  it('literais da migration 0002 são deep-equal aos defaults de @autojob/shared', () => {
    expect(parseSqlJsonLiteral(migration0002, 'matching.weights')).toEqual(
      DEFAULT_MATCHING_WEIGHTS,
    );
    expect(parseSqlJsonLiteral(migration0002, 'tailoring.config')).toEqual(
      DEFAULT_TAILORING_CONFIG,
    );
  });

  it('seed deriva settings da fonte única DEFAULT_SETTINGS e não usa literais legados', () => {
    expect(seed).toContain("import { DEFAULT_SETTINGS } from '@autojob/shared'");
    expect(seed).toContain('DEFAULT_SETTINGS.matching.weights');
    expect(seed).toContain('DEFAULT_SETTINGS.tailoring');
    // paths sem prefixo storage/
    expect(seed).toContain("filePath: 'resumes/original/fixture-resume-original-0001.pdf'");
    expect(seed).toContain("rawTextPath: 'resumes/raw/fixture-resume-original-0001.txt'");
    expect(seed).not.toContain('storage/resumes/original/');
    expect(seed).not.toContain('storage/resumes/raw/');
    // sem literal legado antigo de pesos
    expect(seed).not.toContain('skill: 0.4, experience: 0.3');
    expect(seed).not.toContain('maxExperiences: 5');
  });

  it('source_refs do seed são SourceRef[] válidos (shape canônico)', () => {
    const sourceRefs: unknown[] = [
      {
        resumeOriginalId: '00000000-0000-0000-0000-000000000001',
        section: 'skills',
        rawExcerpt: 'TypeScript',
        confidence: 'high',
      },
      {
        resumeOriginalId: '00000000-0000-0000-0000-000000000001',
        section: 'language',
        rawExcerpt: 'Inglês intermediário',
        confidence: 'high',
      },
      {
        resumeOriginalId: '00000000-0000-0000-0000-000000000001',
        section: 'summary',
        rawExcerpt: 'Resumo fictício confirmado pelo usuário.',
        confidence: 'high',
      },
    ];

    for (const ref of sourceRefs) {
      expect(SourceRefSchema.safeParse(ref).success).toBe(true);
    }

    // seed contém os campos obrigatórios do SourceRef
    expect(seed).toContain('resumeOriginalId: resumeOriginal.id');
    expect(seed).toContain("rawExcerpt: 'TypeScript'");
    expect(seed).toContain("rawExcerpt: 'Inglês intermediário'");
    expect(seed).toContain('rawExcerpt: summaryText');
    expect(seed).toContain("confidence: 'high'");
    expect(seed).not.toContain("evidence: 'TypeScript'");
  });

  it('settings defaults do shared continuam sendo a fonte esperada pelo seed', () => {
    const settings = [
      { key: 'kill_switch', value: DEFAULT_SETTINGS.killSwitch },
      { key: 'discovery.enabled', value: DEFAULT_SETTINGS.discovery.enabled },
      { key: 'discovery.interval_minutes', value: DEFAULT_SETTINGS.discovery.intervalMinutes },
      { key: 'matching.weights', value: DEFAULT_SETTINGS.matching.weights },
      { key: 'matching.eligible_threshold', value: DEFAULT_SETTINGS.matching.eligibleThreshold },
      { key: 'matching.review_threshold', value: DEFAULT_SETTINGS.matching.reviewThreshold },
      { key: 'apply.mode', value: DEFAULT_SETTINGS.apply.mode },
      { key: 'apply.daily_limit', value: DEFAULT_SETTINGS.apply.dailyLimit },
      { key: 'apply.paused_queues', value: DEFAULT_SETTINGS.apply.pausedQueues },
      { key: 'tailoring.config', value: DEFAULT_SETTINGS.tailoring },
    ];
    expect(settings).toHaveLength(10);
    expect(settings.find((s) => s.key === 'matching.weights')?.value).toEqual(
      DEFAULT_MATCHING_WEIGHTS,
    );
    expect(settings.find((s) => s.key === 'tailoring.config')?.value).toEqual(
      DEFAULT_TAILORING_CONFIG,
    );
  });
});
