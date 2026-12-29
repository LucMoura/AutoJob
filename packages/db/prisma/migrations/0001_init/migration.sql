-- 0001_init (SPEC-db-schema-initial v1.0.0 / ADR-0002)
-- Forward: cria enums, tabelas, índices, FKs e constraints manuais (CHECK/partial unique).
-- Rollback (dev): `npx prisma migrate reset` (destrutivo) ou DROP SCHEMA public CASCADE; CREATE SCHEMA public;
-- Rollback (manual): dropar constraints/indexes/tabelas/enums em ordem inversa desta migration.
-- Nota: migration não-idempotente por padrão (padrão Prisma). Aplicar em banco limpo/controle de migrations.


-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "QueueName" AS ENUM ('discover', 'analyze', 'tailor', 'apply', 'maintenance');

-- CreateEnum
CREATE TYPE "TaskRunStatus" AS ENUM ('queued', 'running', 'succeeded', 'failed', 'paused', 'cancelled');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('discovered', 'analyzed', 'applied', 'closed', 'stale', 'archived');

-- CreateEnum
CREATE TYPE "WorkMode" AS ENUM ('remote', 'hybrid', 'onsite', 'unknown');

-- CreateEnum
CREATE TYPE "SeniorityLevel" AS ENUM ('intern', 'junior', 'mid', 'senior', 'lead', 'unknown');

-- CreateEnum
CREATE TYPE "ContractType" AS ENUM ('clt', 'pj', 'contract', 'temporary', 'internship', 'unknown');

-- CreateEnum
CREATE TYPE "EligibilityDecision" AS ENUM ('eligible', 'review', 'not_eligible');

-- CreateEnum
CREATE TYPE "RequirementCategory" AS ENUM ('skill', 'experience_years', 'education', 'certification', 'language', 'location', 'work_mode', 'authorization', 'other');

-- CreateEnum
CREATE TYPE "RequirementLevel" AS ENUM ('required', 'preferred');

-- CreateEnum
CREATE TYPE "MatchState" AS ENUM ('matched', 'partial', 'missing', 'unknown');

-- CreateEnum
CREATE TYPE "ResumeOriginalStatus" AS ENUM ('parsing', 'parsed', 'needs_review', 'confirmed', 'failed');

-- CreateEnum
CREATE TYPE "TailoredResumeStatus" AS ENUM ('planned', 'rendered', 'validated', 'failed', 'archived');

-- CreateEnum
CREATE TYPE "Confidence" AS ENUM ('high', 'medium', 'low');

-- CreateEnum
CREATE TYPE "DatePrecision" AS ENUM ('day', 'month', 'year');

-- CreateEnum
CREATE TYPE "SkillLevel" AS ENUM ('basic', 'intermediate', 'advanced', 'expert');

-- CreateEnum
CREATE TYPE "LanguageProficiency" AS ENUM ('basic', 'intermediate', 'advanced', 'fluent', 'native', 'unknown');

-- CreateEnum
CREATE TYPE "ApplyState" AS ENUM ('login', 'captcha', 'mfa', 'form', 'closed', 'unknown');

-- CreateEnum
CREATE TYPE "EvidenceType" AS ENUM ('screenshot', 'html', 'text', 'url');

-- CreateEnum
CREATE TYPE "PlatformSessionStatus" AS ENUM ('unknown', 'valid', 'expired', 'locked', 'error');

-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('draft', 'pending_approval', 'approved', 'in_progress', 'paused', 'submitted', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "ApplicationMode" AS ENUM ('manual', 'approved', 'auto');

-- CreateEnum
CREATE TYPE "Actor" AS ENUM ('user', 'system', 'worker', 'automation');

-- CreateEnum
CREATE TYPE "JobSourceKind" AS ENUM ('scraper', 'api', 'rss');

-- CreateEnum
CREATE TYPE "ResumeFormat" AS ENUM ('pdf', 'docx');

-- CreateEnum
CREATE TYPE "LogLevel" AS ENUM ('debug', 'info', 'warn', 'error');

-- CreateEnum
CREATE TYPE "ResumeSection" AS ENUM ('contact', 'summary', 'skills', 'experience', 'education', 'certification', 'language', 'project', 'other');

-- CreateTable
CREATE TABLE "profile" (
    "id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "location" TEXT,
    "headline" TEXT,
    "summary_text" TEXT,
    "links" JSONB,
    "authorization_status" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resume_original" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "file_path" TEXT NOT NULL,
    "file_hash" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "parser_version" TEXT,
    "parsed_at" TIMESTAMPTZ(6),
    "raw_text_path" TEXT,
    "status" "ResumeOriginalStatus" NOT NULL,
    "warnings" JSONB,
    "error" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "resume_original_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "resume_original_id" UUID,
    "name" TEXT NOT NULL,
    "name_normalized" TEXT NOT NULL,
    "canonical_name" TEXT,
    "level" "SkillLevel",
    "edited_by_user" BOOLEAN NOT NULL DEFAULT false,
    "source_refs" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "skill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "experience" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "resume_original_id" UUID,
    "company" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "location" TEXT,
    "start_date" TIMESTAMPTZ(6),
    "start_precision" "DatePrecision",
    "end_date" TIMESTAMPTZ(6),
    "end_precision" "DatePrecision",
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "bullets" JSONB NOT NULL,
    "skills_mentioned" JSONB,
    "edited_by_user" BOOLEAN NOT NULL DEFAULT false,
    "source_refs" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "experience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "education" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "resume_original_id" UUID,
    "institution" TEXT NOT NULL,
    "degree" TEXT,
    "field_of_study" TEXT,
    "start_date" TIMESTAMPTZ(6),
    "end_date" TIMESTAMPTZ(6),
    "location" TEXT,
    "edited_by_user" BOOLEAN NOT NULL DEFAULT false,
    "source_refs" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "education_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "resume_original_id" UUID,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "url" TEXT,
    "start_date" TIMESTAMPTZ(6),
    "end_date" TIMESTAMPTZ(6),
    "skills_mentioned" JSONB,
    "edited_by_user" BOOLEAN NOT NULL DEFAULT false,
    "source_refs" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certification" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "resume_original_id" UUID,
    "name" TEXT NOT NULL,
    "issuer" TEXT,
    "issued_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "credential_id" TEXT,
    "edited_by_user" BOOLEAN NOT NULL DEFAULT false,
    "source_refs" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "certification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "language" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "resume_original_id" UUID,
    "language" TEXT NOT NULL,
    "language_normalized" TEXT NOT NULL,
    "proficiency" "LanguageProficiency",
    "edited_by_user" BOOLEAN NOT NULL DEFAULT false,
    "source_refs" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "language_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "summary_variant" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "resume_original_id" UUID,
    "text" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "edited_by_user" BOOLEAN NOT NULL DEFAULT false,
    "source_refs" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "summary_variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_source" (
    "id" UUID NOT NULL,
    "adapter_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "JobSourceKind" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB NOT NULL,
    "adapter_version" TEXT,
    "last_discovery_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "job_source_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job" (
    "id" UUID NOT NULL,
    "job_source_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "url_raw" TEXT NOT NULL,
    "url_canonical" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "content_fingerprint" TEXT NOT NULL,
    "location" TEXT,
    "work_mode" "WorkMode" NOT NULL DEFAULT 'unknown',
    "contract_type" "ContractType",
    "seniority_level" "SeniorityLevel",
    "posted_at" TIMESTAMPTZ(6),
    "description_text" TEXT,
    "requirements_text" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'discovered',
    "raw_payload" JSONB,
    "first_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_analysis" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "score" INTEGER NOT NULL,
    "eligibility" "EligibilityDecision" NOT NULL,
    "breakdown" JSONB NOT NULL,
    "requirements" JSONB NOT NULL,
    "matches" JSONB NOT NULL,
    "blockers" JSONB NOT NULL,
    "explanation" TEXT NOT NULL,
    "matcher_version" TEXT NOT NULL,
    "taxonomy_version" TEXT NOT NULL,
    "profile_snapshot_hash" TEXT NOT NULL,
    "warnings" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_analysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tailored_resume" (
    "id" UUID NOT NULL,
    "resume_original_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "job_analysis_id" UUID NOT NULL,
    "template_id" TEXT NOT NULL,
    "template_version" TEXT NOT NULL,
    "plan" JSONB NOT NULL,
    "plan_hash" TEXT NOT NULL,
    "inputs_hash" TEXT NOT NULL,
    "file_path" TEXT,
    "file_hash" TEXT,
    "format" "ResumeFormat",
    "integrity_check" JSONB,
    "status" "TailoredResumeStatus" NOT NULL DEFAULT 'planned',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tailored_resume_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "tailored_resume_id" UUID NOT NULL,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'draft',
    "mode" "ApplicationMode" NOT NULL,
    "paused_reason" TEXT,
    "fail_reason" JSONB,
    "submitted_at" TIMESTAMPTZ(6),
    "confirmed_at" TIMESTAMPTZ(6),
    "confirmation" JSONB,
    "last_task_run_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_event" (
    "id" BIGSERIAL NOT NULL,
    "application_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "from_status" "ApplicationStatus",
    "to_status" "ApplicationStatus",
    "actor" "Actor" NOT NULL,
    "task_run_id" UUID,
    "payload" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "application_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_log" (
    "id" BIGSERIAL NOT NULL,
    "task_run_id" UUID,
    "application_id" UUID,
    "job_source_id" UUID,
    "adapter_id" TEXT NOT NULL,
    "adapter_version" TEXT,
    "step" TEXT NOT NULL,
    "state" "ApplyState",
    "level" "LogLevel" NOT NULL,
    "message" TEXT NOT NULL,
    "evidence_path" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_run" (
    "id" UUID NOT NULL,
    "queue" "QueueName" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "attempt_seq" INTEGER NOT NULL DEFAULT 1,
    "bullmq_job_id" TEXT,
    "status" "TaskRunStatus" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "progress" INTEGER,
    "payload" JSONB,
    "job_id" UUID,
    "application_id" UUID,
    "job_source_id" UUID,
    "error" JSONB,
    "queued_at" TIMESTAMPTZ(6) NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "last_heartbeat_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "task_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by" "Actor" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "platform_session" (
    "id" UUID NOT NULL,
    "adapter_id" TEXT NOT NULL,
    "user_data_dir" TEXT NOT NULL,
    "status" "PlatformSessionStatus" NOT NULL DEFAULT 'unknown',
    "last_checked_at" TIMESTAMPTZ(6),
    "locked_at" TIMESTAMPTZ(6),
    "locked_by_task_run_id" UUID,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_profile_email" ON "profile"("email");

-- CreateIndex
CREATE INDEX "idx_resume_original_profile" ON "resume_original"("profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_resume_original_file_hash" ON "resume_original"("file_hash");

-- CreateIndex
CREATE INDEX "idx_skill_profile" ON "skill"("profile_id");

-- CreateIndex
CREATE INDEX "idx_skill_resume_original" ON "skill"("resume_original_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_skill_profile_name" ON "skill"("profile_id", "name_normalized");

-- CreateIndex
CREATE INDEX "idx_experience_profile" ON "experience"("profile_id");

-- CreateIndex
CREATE INDEX "idx_experience_resume_original" ON "experience"("resume_original_id");

-- CreateIndex
CREATE INDEX "idx_education_profile" ON "education"("profile_id");

-- CreateIndex
CREATE INDEX "idx_education_resume_original" ON "education"("resume_original_id");

-- CreateIndex
CREATE INDEX "idx_project_profile" ON "project"("profile_id");

-- CreateIndex
CREATE INDEX "idx_project_resume_original" ON "project"("resume_original_id");

-- CreateIndex
CREATE INDEX "idx_certification_profile" ON "certification"("profile_id");

-- CreateIndex
CREATE INDEX "idx_certification_resume_original" ON "certification"("resume_original_id");

-- CreateIndex
CREATE INDEX "idx_language_profile" ON "language"("profile_id");

-- CreateIndex
CREATE INDEX "idx_language_resume_original" ON "language"("resume_original_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_language_profile_language" ON "language"("profile_id", "language_normalized");

-- CreateIndex
CREATE INDEX "idx_summary_variant_profile" ON "summary_variant"("profile_id");

-- CreateIndex
CREATE INDEX "idx_summary_variant_resume_original" ON "summary_variant"("resume_original_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_job_source_adapter" ON "job_source"("adapter_id");

-- CreateIndex
CREATE INDEX "idx_job_content_fingerprint" ON "job"("content_fingerprint");

-- CreateIndex
CREATE INDEX "idx_job_status_created" ON "job"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_job_posted" ON "job"("posted_at");

-- CreateIndex
CREATE INDEX "idx_job_source" ON "job"("job_source_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_job_fingerprint" ON "job"("fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "uq_job_source_external" ON "job"("job_source_id", "external_id");

-- CreateIndex
CREATE INDEX "idx_job_analysis_job_created" ON "job_analysis"("job_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_job_analysis_profile" ON "job_analysis"("profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_job_analysis_dedupe" ON "job_analysis"("job_id", "matcher_version", "profile_snapshot_hash");

-- CreateIndex
CREATE INDEX "idx_tailored_resume_job" ON "tailored_resume"("job_id");

-- CreateIndex
CREATE INDEX "idx_tailored_resume_status" ON "tailored_resume"("status");

-- CreateIndex
CREATE INDEX "idx_tailored_resume_profile" ON "tailored_resume"("profile_id");

-- CreateIndex
CREATE INDEX "idx_tailored_resume_analysis" ON "tailored_resume"("job_analysis_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_tailored_resume_dedupe" ON "tailored_resume"("resume_original_id", "job_id", "template_version", "plan_hash");

-- CreateIndex
CREATE INDEX "idx_application_status" ON "application"("status");

-- CreateIndex
CREATE INDEX "idx_application_profile_created" ON "application"("profile_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_application_tailored_resume" ON "application"("tailored_resume_id");

-- CreateIndex
CREATE INDEX "idx_application_last_task_run" ON "application"("last_task_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_application_job_profile" ON "application"("job_id", "profile_id");

-- CreateIndex
CREATE INDEX "idx_application_event_app" ON "application_event"("application_id", "id");

-- CreateIndex
CREATE INDEX "idx_application_event_created" ON "application_event"("created_at");

-- CreateIndex
CREATE INDEX "idx_application_event_task_run" ON "application_event"("task_run_id");

-- CreateIndex
CREATE INDEX "idx_automation_log_task" ON "automation_log"("task_run_id");

-- CreateIndex
CREATE INDEX "idx_automation_log_app" ON "automation_log"("application_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_automation_log_created" ON "automation_log"("created_at");

-- CreateIndex
CREATE INDEX "idx_automation_log_job_source" ON "automation_log"("job_source_id");

-- CreateIndex
CREATE INDEX "idx_task_run_stuck" ON "task_run"("status", "last_heartbeat_at");

-- CreateIndex
CREATE INDEX "idx_task_run_queue_created" ON "task_run"("queue", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_task_run_job" ON "task_run"("job_id");

-- CreateIndex
CREATE INDEX "idx_task_run_application" ON "task_run"("application_id");

-- CreateIndex
CREATE INDEX "idx_task_run_job_source" ON "task_run"("job_source_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_task_run_idempotency" ON "task_run"("queue", "idempotency_key", "attempt_seq");

-- CreateIndex
CREATE INDEX "idx_platform_session_locked_by" ON "platform_session"("locked_by_task_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_platform_session_adapter" ON "platform_session"("adapter_id");

-- AddForeignKey
ALTER TABLE "resume_original" ADD CONSTRAINT "resume_original_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill" ADD CONSTRAINT "skill_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill" ADD CONSTRAINT "skill_resume_original_id_fkey" FOREIGN KEY ("resume_original_id") REFERENCES "resume_original"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "experience" ADD CONSTRAINT "experience_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "experience" ADD CONSTRAINT "experience_resume_original_id_fkey" FOREIGN KEY ("resume_original_id") REFERENCES "resume_original"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "education" ADD CONSTRAINT "education_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "education" ADD CONSTRAINT "education_resume_original_id_fkey" FOREIGN KEY ("resume_original_id") REFERENCES "resume_original"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_resume_original_id_fkey" FOREIGN KEY ("resume_original_id") REFERENCES "resume_original"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certification" ADD CONSTRAINT "certification_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certification" ADD CONSTRAINT "certification_resume_original_id_fkey" FOREIGN KEY ("resume_original_id") REFERENCES "resume_original"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "language" ADD CONSTRAINT "language_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "language" ADD CONSTRAINT "language_resume_original_id_fkey" FOREIGN KEY ("resume_original_id") REFERENCES "resume_original"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "summary_variant" ADD CONSTRAINT "summary_variant_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "summary_variant" ADD CONSTRAINT "summary_variant_resume_original_id_fkey" FOREIGN KEY ("resume_original_id") REFERENCES "resume_original"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job" ADD CONSTRAINT "job_job_source_id_fkey" FOREIGN KEY ("job_source_id") REFERENCES "job_source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_analysis" ADD CONSTRAINT "job_analysis_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tailored_resume" ADD CONSTRAINT "tailored_resume_resume_original_id_fkey" FOREIGN KEY ("resume_original_id") REFERENCES "resume_original"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tailored_resume" ADD CONSTRAINT "tailored_resume_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tailored_resume" ADD CONSTRAINT "tailored_resume_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tailored_resume" ADD CONSTRAINT "tailored_resume_job_analysis_id_fkey" FOREIGN KEY ("job_analysis_id") REFERENCES "job_analysis"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application" ADD CONSTRAINT "application_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application" ADD CONSTRAINT "application_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application" ADD CONSTRAINT "application_tailored_resume_id_fkey" FOREIGN KEY ("tailored_resume_id") REFERENCES "tailored_resume"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application" ADD CONSTRAINT "application_last_task_run_id_fkey" FOREIGN KEY ("last_task_run_id") REFERENCES "task_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_event" ADD CONSTRAINT "application_event_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_event" ADD CONSTRAINT "application_event_task_run_id_fkey" FOREIGN KEY ("task_run_id") REFERENCES "task_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_log" ADD CONSTRAINT "automation_log_task_run_id_fkey" FOREIGN KEY ("task_run_id") REFERENCES "task_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_log" ADD CONSTRAINT "automation_log_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_log" ADD CONSTRAINT "automation_log_job_source_id_fkey" FOREIGN KEY ("job_source_id") REFERENCES "job_source"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_run" ADD CONSTRAINT "task_run_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "job"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_run" ADD CONSTRAINT "task_run_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "application"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_run" ADD CONSTRAINT "task_run_job_source_id_fkey" FOREIGN KEY ("job_source_id") REFERENCES "job_source"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_session" ADD CONSTRAINT "platform_session_locked_by_task_run_id_fkey" FOREIGN KEY ("locked_by_task_run_id") REFERENCES "task_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Manual constraints (não expressáveis no schema.prisma) — SPEC-db-schema-initial §4
-- Política anti-drift: manter esta lista espelhada em comentários no schema.prisma.
-- ---------------------------------------------------------------------------

-- experience
ALTER TABLE "experience"
  ADD CONSTRAINT "ck_experience_end_after_start"
  CHECK ("end_date" IS NULL OR "start_date" IS NULL OR "end_date" >= "start_date");

ALTER TABLE "experience"
  ADD CONSTRAINT "ck_experience_current_open"
  CHECK ("is_current" = false OR "end_date" IS NULL);

-- education
ALTER TABLE "education"
  ADD CONSTRAINT "ck_education_end_after_start"
  CHECK ("end_date" IS NULL OR "start_date" IS NULL OR "end_date" >= "start_date");

-- certification
ALTER TABLE "certification"
  ADD CONSTRAINT "ck_certification_expires_after_issued"
  CHECK ("expires_at" IS NULL OR "issued_at" IS NULL OR "expires_at" >= "issued_at");

-- job
ALTER TABLE "job"
  ADD CONSTRAINT "ck_job_last_seen_after_first"
  CHECK ("last_seen_at" >= "first_seen_at");

-- job_analysis
ALTER TABLE "job_analysis"
  ADD CONSTRAINT "ck_job_analysis_score"
  CHECK ("score" BETWEEN 0 AND 100);

-- tailored_resume (failed permitido sem arquivo; qualquer outro status exige file_path)
ALTER TABLE "tailored_resume"
  ADD CONSTRAINT "ck_tailored_rendered_has_file"
  CHECK ("status" IN ('planned', 'failed') OR "file_path" IS NOT NULL);

-- application: submitted exige confirmação real + evidência não vazia (reforçado no DB)
ALTER TABLE "application"
  ADD CONSTRAINT "ck_application_submitted_confirmed"
  CHECK (
    "status" <> 'submitted'
    OR (
      "confirmed_at" IS NOT NULL
      AND "submitted_at" IS NOT NULL
      AND "confirmation" IS NOT NULL
      AND "confirmation"->>'confirmed' = 'true'
      AND jsonb_typeof("confirmation"->'evidence') = 'array'
      AND jsonb_array_length("confirmation"->'evidence') > 0
    )
  );

ALTER TABLE "application"
  ADD CONSTRAINT "ck_application_paused_reason"
  CHECK ("status" <> 'paused' OR "paused_reason" IS NOT NULL);

-- task_run
ALTER TABLE "task_run"
  ADD CONSTRAINT "ck_task_run_progress"
  CHECK ("progress" IS NULL OR ("progress" BETWEEN 0 AND 100));

ALTER TABLE "task_run"
  ADD CONSTRAINT "ck_task_run_attempt_seq"
  CHECK ("attempt_seq" >= 1);

-- summary_variant: no máximo 1 primary por perfil (partial unique)
CREATE UNIQUE INDEX "uq_summary_variant_primary"
  ON "summary_variant" ("profile_id")
  WHERE "is_primary" = true;
