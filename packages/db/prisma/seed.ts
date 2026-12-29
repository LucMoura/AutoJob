/**
 * Seed mínimo idempotente (ADR-0002 §4 / SPEC-db §4).
 * Dados fictícios explícitos — NUNCA currículo real / PII real.
 * Idempotente por upsert em chaves naturais (email, adapter_id, key, file_hash).
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const now = new Date('2026-01-01T00:00:00.000Z');

  const profile = await prisma.profile.upsert({
    where: { email: 'candidate.fixture@example.com' },
    update: { fullName: 'Candidato Fixture', headline: 'Desenvolvedor(a) Full Stack' },
    create: {
      fullName: 'Candidato Fixture',
      email: 'candidate.fixture@example.com',
      phone: '+55 11 90000-0000',
      location: 'São Paulo, SP',
      headline: 'Desenvolvedor(a) Full Stack',
      summaryText: 'Profissional fictício para ambiente de desenvolvimento e testes.',
      links: [{ label: 'GitHub', url: 'https://github.com/example-fixture' }],
      authorizationStatus: 'authorized_to_work',
    },
  });

  const resumeOriginal = await prisma.resumeOriginal.upsert({
    where: { fileHash: 'sha256:fixture-resume-original-0001' },
    update: { status: 'confirmed', parsedAt: now },
    create: {
      profileId: profile.id,
      filePath: 'storage/resumes/original/fixture-resume-original-0001.pdf',
      fileHash: 'sha256:fixture-resume-original-0001',
      mimeType: 'application/pdf',
      sizeBytes: 12345,
      parserVersion: 'fixture-v1',
      parsedAt: now,
      rawTextPath: 'storage/resumes/raw/fixture-resume-original-0001.txt',
      status: 'confirmed',
      warnings: [],
    },
  });

  await prisma.skill.upsert({
    where: {
      uq_skill_profile_name: {
        profileId: profile.id,
        nameNormalized: 'typescript',
      },
    },
    update: { name: 'TypeScript', canonicalName: 'TypeScript', level: 'advanced' },
    create: {
      profileId: profile.id,
      resumeOriginalId: resumeOriginal.id,
      name: 'TypeScript',
      nameNormalized: 'typescript',
      canonicalName: 'TypeScript',
      level: 'advanced',
      editedByUser: false,
      sourceRefs: [{ section: 'skills', evidence: 'TypeScript' }],
    },
  });

  await prisma.language.upsert({
    where: {
      uq_language_profile_language: {
        profileId: profile.id,
        languageNormalized: 'ingles',
      },
    },
    update: { language: 'Inglês', proficiency: 'intermediate' },
    create: {
      profileId: profile.id,
      resumeOriginalId: resumeOriginal.id,
      language: 'Inglês',
      languageNormalized: 'ingles',
      proficiency: 'intermediate',
      editedByUser: false,
      sourceRefs: [{ section: 'language', evidence: 'Inglês intermediário' }],
    },
  });

  // summary_variant: garantir no máximo 1 primary (partial unique). Upsert por id determinístico.
  const summaryId = '00000000-0000-0000-0000-000000000101';
  await prisma.summaryVariant.upsert({
    where: { id: summaryId },
    update: { text: 'Resumo fictício confirmado pelo usuário.', isPrimary: true },
    create: {
      id: summaryId,
      profileId: profile.id,
      resumeOriginalId: resumeOriginal.id,
      text: 'Resumo fictício confirmado pelo usuário.',
      isPrimary: true,
      editedByUser: true,
      sourceRefs: [{ section: 'summary', evidence: 'Resumo confirmado' }],
    },
  });

  const jobSource = await prisma.jobSource.upsert({
    where: { adapterId: 'fixture-local' },
    update: { name: 'Fixture Local', enabled: true },
    create: {
      adapterId: 'fixture-local',
      name: 'Fixture Local',
      kind: 'scraper',
      enabled: true,
      config: { baseUrl: 'https://jobs.fixture.local', keywords: ['typescript'] },
      adapterVersion: 'fixture-v1',
      lastDiscoveryAt: now,
    },
  });

  const jobs = [
    {
      externalId: 'fx-001',
      title: 'Desenvolvedor TypeScript Jr',
      company: 'Empresa Fictícia A',
      urlRaw: 'https://jobs.fixture.local/vagas/fx-001?utm_source=test',
      urlCanonical: 'https://jobs.fixture.local/vagas/fx-001',
      fingerprint: 'sha256:fixture-job-fx-001',
      contentFingerprint: 'sha256:fixture-content-fx-001',
      location: 'Remoto',
      workMode: 'remote' as const,
      seniorityLevel: 'junior' as const,
      descriptionText: 'Vaga fictícia para testes de pipeline.',
      status: 'discovered' as const,
    },
    {
      externalId: 'fx-002',
      title: 'Desenvolvedor Node.js Pleno',
      company: 'Empresa Fictícia B',
      urlRaw: 'https://jobs.fixture.local/vagas/fx-002',
      urlCanonical: 'https://jobs.fixture.local/vagas/fx-002',
      fingerprint: 'sha256:fixture-job-fx-002',
      contentFingerprint: 'sha256:fixture-content-fx-002',
      location: 'São Paulo, SP',
      workMode: 'hybrid' as const,
      seniorityLevel: 'mid' as const,
      descriptionText: 'Vaga fictícia para testes de matching.',
      status: 'discovered' as const,
    },
    {
      externalId: 'fx-003',
      title: 'Engenheiro de Software',
      company: 'Empresa Fictícia C',
      urlRaw: 'https://jobs.fixture.local/vagas/fx-003',
      urlCanonical: 'https://jobs.fixture.local/vagas/fx-003',
      fingerprint: 'sha256:fixture-job-fx-003',
      contentFingerprint: 'sha256:fixture-content-fx-003',
      location: 'Belo Horizonte, MG',
      workMode: 'onsite' as const,
      seniorityLevel: 'senior' as const,
      descriptionText: 'Vaga fictícia para testes de dedupe/status.',
      status: 'discovered' as const,
    },
  ];

  for (const job of jobs) {
    await prisma.job.upsert({
      where: {
        uq_job_source_external: {
          jobSourceId: jobSource.id,
          externalId: job.externalId,
        },
      },
      update: {
        title: job.title,
        company: job.company,
        urlRaw: job.urlRaw,
        urlCanonical: job.urlCanonical,
        fingerprint: job.fingerprint,
        contentFingerprint: job.contentFingerprint,
        location: job.location,
        workMode: job.workMode,
        seniorityLevel: job.seniorityLevel,
        descriptionText: job.descriptionText,
        status: job.status,
        lastSeenAt: now,
      },
      create: {
        jobSourceId: jobSource.id,
        externalId: job.externalId,
        title: job.title,
        company: job.company,
        urlRaw: job.urlRaw,
        urlCanonical: job.urlCanonical,
        fingerprint: job.fingerprint,
        contentFingerprint: job.contentFingerprint,
        location: job.location,
        workMode: job.workMode,
        seniorityLevel: job.seniorityLevel,
        descriptionText: job.descriptionText,
        status: job.status,
        rawPayload: { fixture: true, externalId: job.externalId },
        firstSeenAt: now,
        lastSeenAt: now,
      },
    });
  }

  const settingsDefaults: Array<{ key: string; value: unknown }> = [
    { key: 'kill_switch', value: false },
    { key: 'discovery.enabled', value: true },
    { key: 'discovery.interval_minutes', value: 60 },
    { key: 'matching.weights', value: { skill: 0.4, experience: 0.3, education: 0.1, language: 0.1, location: 0.1 } },
    { key: 'matching.eligible_threshold', value: 70 },
    { key: 'matching.review_threshold', value: 50 },
    { key: 'apply.mode', value: 'approved' },
    { key: 'apply.daily_limit', value: 10 },
    { key: 'apply.paused_queues', value: [] },
    { key: 'tailoring.config', value: { maxExperiences: 5, maxBulletsPerExperience: 4, maxSkillsListed: 20, includeProjects: true, includeCertifications: true, orderExperiencesBy: 'recency' } },
  ];

  for (const entry of settingsDefaults) {
    await prisma.settings.upsert({
      where: { key: entry.key },
      update: {}, // idempotente: não sobrescreve valor já configurado
      create: {
        key: entry.key,
        value: entry.value as object,
        updatedBy: 'system',
      },
    });
  }

  console.log('Seed OK:', { profile: profile.id, jobSource: jobSource.adapterId, jobs: jobs.length });
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
