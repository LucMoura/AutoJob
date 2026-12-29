import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const schemaPath = resolve(pkgRoot, 'prisma/schema.prisma');
const migrationPath = resolve(pkgRoot, 'prisma/migrations/0001_init/migration.sql');

const schema = readFileSync(schemaPath, 'utf8');
const migration = readFileSync(migrationPath, 'utf8');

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
    expect(migration).toContain("ON DELETE CASCADE ON UPDATE CASCADE"); // application_event -> application
    expect(migration).toContain('CREATE UNIQUE INDEX "uq_task_run_idempotency"');
    expect(migration).toContain('"attempt_seq" INTEGER NOT NULL DEFAULT 1');
    expect(migration).toContain('"status" "TailoredResumeStatus" NOT NULL DEFAULT \'planned\'');
  });
});
