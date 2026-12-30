/**
 * Seed mínimo idempotente (ADR-0002 §4 / SPEC-db §4.2 / SPEC-api-profile-resume §3.7).
 * Dados fictícios explícitos — NUNCA currículo real / PII real.
 * Idempotente por upsert em chaves naturais (email, adapter_id, key, file_hash).
 */
import { PrismaClient } from '@prisma/client';
import { DEFAULT_SETTINGS } from '@autojob/shared';

/** Chaves canônicas de settings (SPEC-api-profile-resume §3.5) derivadas da fonte única. */
function settingsDefaultsFromShared(): Array<{ key: string; value: unknown }> {
  return [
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
}

async function main() {
  const prisma = new PrismaClient();
  try {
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
        // Caminho relativo POSIX ao storage root (sem prefixo `storage/`).
        filePath: 'resumes/original/fixture-resume-original-0001.pdf',
        fileHash: 'sha256:fixture-resume-original-0001',
        mimeType: 'application/pdf',
        sizeBytes: 12345,
        parserVersion: 'fixture-v1',
        parsedAt: now,
        rawTextPath: 'resumes/raw/fixture-resume-original-0001.txt',
        status: 'confirmed',
        warnings: [],
      },
    });

    await prisma.skill.upsert({
      where: {
        profileId_nameNormalized: {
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
        sourceRefs: [
          {
            resumeOriginalId: resumeOriginal.id,
            section: 'skills',
            rawExcerpt: 'TypeScript',
            confidence: 'high',
          },
        ],
      },
    });

    await prisma.language.upsert({
      where: {
        profileId_languageNormalized: {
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
        sourceRefs: [
          {
            resumeOriginalId: resumeOriginal.id,
            section: 'language',
            rawExcerpt: 'Inglês intermediário',
            confidence: 'high',
          },
        ],
      },
    });

    // summary_variant: garantir no máximo 1 primary (partial unique). Upsert por id determinístico.
    const summaryId = '00000000-0000-0000-0000-000000000101';
    const summaryText = 'Resumo fictício confirmado pelo usuário.';
    await prisma.summaryVariant.upsert({
      where: { id: summaryId },
      update: { text: summaryText, isPrimary: true },
      create: {
        id: summaryId,
        profileId: profile.id,
        resumeOriginalId: resumeOriginal.id,
        text: summaryText,
        isPrimary: true,
        editedByUser: true,
        sourceRefs: [
          {
            resumeOriginalId: resumeOriginal.id,
            section: 'summary',
            rawExcerpt: summaryText,
            confidence: 'high',
          },
        ],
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
          jobSourceId_externalId: {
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

    for (const entry of settingsDefaultsFromShared()) {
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

    console.log('Seed OK:', {
      profile: profile.id,
      jobSource: jobSource.adapterId,
      jobs: jobs.length,
    });
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  });
}
