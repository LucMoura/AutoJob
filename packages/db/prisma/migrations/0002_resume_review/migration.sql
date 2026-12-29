-- 0002_resume_review (SPEC-db-schema-initial v1.1.0 / SPEC-api-profile-resume v1.1.0, PR-4)
-- Forward: adiciona rascunho de revisão em resume_original + normaliza dados legados/seed.
-- Rollback (manual): remover CHECK/colunas; dados normalizados não são revertidos automaticamente.
-- Idempotência: ADD COLUMN usa IF NOT EXISTS; CHECK criado condicionalmente; UPDATEs são determinísticos.

ALTER TABLE "resume_original"
  ADD COLUMN IF NOT EXISTS "parsed_data" JSONB;

ALTER TABLE "resume_original"
  ADD COLUMN IF NOT EXISTS "review_revision" INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_resume_original_review_revision'
  ) THEN
    ALTER TABLE "resume_original"
      ADD CONSTRAINT "ck_resume_original_review_revision"
      CHECK ("review_revision" >= 0);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Normalização determinística de dados legados (idempotente)
-- ---------------------------------------------------------------------------

-- 1) Paths relativos POSIX ao storage root (remove prefixo legado "storage/").
UPDATE "resume_original"
SET
  "file_path" = regexp_replace("file_path", '^storage/', ''),
  "raw_text_path" = CASE
    WHEN "raw_text_path" IS NULL THEN NULL
    ELSE regexp_replace("raw_text_path", '^storage/', '')
  END
WHERE "file_path" LIKE 'storage/%' OR "raw_text_path" LIKE 'storage/%';

-- 2) Settings de seed/sistema: normaliza apenas linhas updated_by='system'.
--    Não toca linhas de usuário (updated_by <> 'system').
UPDATE "settings"
SET "value" = '{"required_skills":0.4,"preferred_skills":0.1,"experience_years":0.15,"education":0.1,"languages":0.1,"location_workmode":0.1,"certifications":0.05}'::jsonb
WHERE "key" = 'matching.weights'
  AND "updated_by" = 'system'
  AND "value" IS DISTINCT FROM '{"required_skills":0.4,"preferred_skills":0.1,"experience_years":0.15,"education":0.1,"languages":0.1,"location_workmode":0.1,"certifications":0.05}'::jsonb;

UPDATE "settings"
SET "value" = '{"maxExperiences":4,"maxBulletsPerExperience":4,"maxSkillsListed":20,"includeProjects":true,"includeCertifications":true,"orderExperiencesBy":"relevance"}'::jsonb
WHERE "key" = 'tailoring.config'
  AND "updated_by" = 'system'
  AND "value" IS DISTINCT FROM '{"maxExperiences":4,"maxBulletsPerExperience":4,"maxSkillsListed":20,"includeProjects":true,"includeCertifications":true,"orderExperiencesBy":"relevance"}'::jsonb;

-- 3) source_refs inválidos (seed legado com {section,evidence} ou shape não-SourceRef[]).
--    Critério de validade mínima: array JSONB cujos elementos são objetos contendo
--    resumeOriginalId, section, rawExcerpt (não vazio) e confidence.
--    Arrays já válidos são preservados. NULL é preservado.

-- skill: inválido -> reconstrói ref determinística quando há resume_original_id; senão [].
UPDATE "skill"
SET
  "source_refs" = CASE
    WHEN "resume_original_id" IS NOT NULL THEN jsonb_build_array(
      jsonb_build_object(
        'resumeOriginalId', "resume_original_id"::text,
        'section', 'skills',
        'rawExcerpt', "name",
        'confidence', 'high'
      )
    )
    ELSE '[]'::jsonb
  END,
  "edited_by_user" = CASE WHEN "resume_original_id" IS NULL THEN true ELSE "edited_by_user" END
WHERE "source_refs" IS NOT NULL
  AND (
    jsonb_typeof("source_refs") <> 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("source_refs") AS elem
      WHERE jsonb_typeof(elem) <> 'object'
        OR NOT (elem ? 'resumeOriginalId')
        OR NOT (elem ? 'section')
        OR NOT (elem ? 'rawExcerpt')
        OR NOT (elem ? 'confidence')
        OR COALESCE(elem->>'rawExcerpt', '') = ''
    )
  );

-- language
UPDATE "language"
SET
  "source_refs" = CASE
    WHEN "resume_original_id" IS NOT NULL THEN jsonb_build_array(
      jsonb_build_object(
        'resumeOriginalId', "resume_original_id"::text,
        'section', 'language',
        'rawExcerpt', "language",
        'confidence', 'high'
      )
    )
    ELSE '[]'::jsonb
  END,
  "edited_by_user" = CASE WHEN "resume_original_id" IS NULL THEN true ELSE "edited_by_user" END
WHERE "source_refs" IS NOT NULL
  AND (
    jsonb_typeof("source_refs") <> 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("source_refs") AS elem
      WHERE jsonb_typeof(elem) <> 'object'
        OR NOT (elem ? 'resumeOriginalId')
        OR NOT (elem ? 'section')
        OR NOT (elem ? 'rawExcerpt')
        OR NOT (elem ? 'confidence')
        OR COALESCE(elem->>'rawExcerpt', '') = ''
    )
  );

-- summary_variant
UPDATE "summary_variant"
SET
  "source_refs" = CASE
    WHEN "resume_original_id" IS NOT NULL THEN jsonb_build_array(
      jsonb_build_object(
        'resumeOriginalId', "resume_original_id"::text,
        'section', 'summary',
        'rawExcerpt', "text",
        'confidence', 'high'
      )
    )
    ELSE '[]'::jsonb
  END,
  "edited_by_user" = CASE WHEN "resume_original_id" IS NULL THEN true ELSE "edited_by_user" END
WHERE "source_refs" IS NOT NULL
  AND (
    jsonb_typeof("source_refs") <> 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("source_refs") AS elem
      WHERE jsonb_typeof(elem) <> 'object'
        OR NOT (elem ? 'resumeOriginalId')
        OR NOT (elem ? 'section')
        OR NOT (elem ? 'rawExcerpt')
        OR NOT (elem ? 'confidence')
        OR COALESCE(elem->>'rawExcerpt', '') = ''
    )
  );

-- Demais tabelas canônicas com source_refs: normalização conservadora.
-- Arrays já válidos preservados; inválidos com resume_original_id NOT NULL viram
-- ref mínima determinística usando campo literal primário; sem resume_original_id viram [].
UPDATE "experience"
SET
  "source_refs" = CASE
    WHEN "resume_original_id" IS NOT NULL THEN jsonb_build_array(
      jsonb_build_object(
        'resumeOriginalId', "resume_original_id"::text,
        'section', 'experience',
        'rawExcerpt', "company",
        'confidence', 'high'
      )
    )
    ELSE '[]'::jsonb
  END,
  "edited_by_user" = CASE WHEN "resume_original_id" IS NULL THEN true ELSE "edited_by_user" END
WHERE "source_refs" IS NOT NULL
  AND (
    jsonb_typeof("source_refs") <> 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("source_refs") AS elem
      WHERE jsonb_typeof(elem) <> 'object'
        OR NOT (elem ? 'resumeOriginalId')
        OR NOT (elem ? 'section')
        OR NOT (elem ? 'rawExcerpt')
        OR NOT (elem ? 'confidence')
        OR COALESCE(elem->>'rawExcerpt', '') = ''
    )
  );

UPDATE "education"
SET
  "source_refs" = CASE
    WHEN "resume_original_id" IS NOT NULL THEN jsonb_build_array(
      jsonb_build_object(
        'resumeOriginalId', "resume_original_id"::text,
        'section', 'education',
        'rawExcerpt', "institution",
        'confidence', 'high'
      )
    )
    ELSE '[]'::jsonb
  END,
  "edited_by_user" = CASE WHEN "resume_original_id" IS NULL THEN true ELSE "edited_by_user" END
WHERE "source_refs" IS NOT NULL
  AND (
    jsonb_typeof("source_refs") <> 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("source_refs") AS elem
      WHERE jsonb_typeof(elem) <> 'object'
        OR NOT (elem ? 'resumeOriginalId')
        OR NOT (elem ? 'section')
        OR NOT (elem ? 'rawExcerpt')
        OR NOT (elem ? 'confidence')
        OR COALESCE(elem->>'rawExcerpt', '') = ''
    )
  );

UPDATE "project"
SET
  "source_refs" = CASE
    WHEN "resume_original_id" IS NOT NULL THEN jsonb_build_array(
      jsonb_build_object(
        'resumeOriginalId', "resume_original_id"::text,
        'section', 'project',
        'rawExcerpt', "name",
        'confidence', 'high'
      )
    )
    ELSE '[]'::jsonb
  END,
  "edited_by_user" = CASE WHEN "resume_original_id" IS NULL THEN true ELSE "edited_by_user" END
WHERE "source_refs" IS NOT NULL
  AND (
    jsonb_typeof("source_refs") <> 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("source_refs") AS elem
      WHERE jsonb_typeof(elem) <> 'object'
        OR NOT (elem ? 'resumeOriginalId')
        OR NOT (elem ? 'section')
        OR NOT (elem ? 'rawExcerpt')
        OR NOT (elem ? 'confidence')
        OR COALESCE(elem->>'rawExcerpt', '') = ''
    )
  );

UPDATE "certification"
SET
  "source_refs" = CASE
    WHEN "resume_original_id" IS NOT NULL THEN jsonb_build_array(
      jsonb_build_object(
        'resumeOriginalId', "resume_original_id"::text,
        'section', 'certification',
        'rawExcerpt', "name",
        'confidence', 'high'
      )
    )
    ELSE '[]'::jsonb
  END,
  "edited_by_user" = CASE WHEN "resume_original_id" IS NULL THEN true ELSE "edited_by_user" END
WHERE "source_refs" IS NOT NULL
  AND (
    jsonb_typeof("source_refs") <> 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements("source_refs") AS elem
      WHERE jsonb_typeof(elem) <> 'object'
        OR NOT (elem ? 'resumeOriginalId')
        OR NOT (elem ? 'section')
        OR NOT (elem ? 'rawExcerpt')
        OR NOT (elem ? 'confidence')
        OR COALESCE(elem->>'rawExcerpt', '') = ''
    )
  );
