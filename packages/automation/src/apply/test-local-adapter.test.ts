import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chromium } from 'playwright-core';
import {
  createTestLocalApplyAdapter,
  writeTestLocalFixture,
  TEST_LOCAL_MARKER,
} from './index.js';
import type { ApplyContext } from './types.js';

const noopLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

async function canLaunch(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

function makeCtx(baseDir: string, formUrl: string, resumePath: string): ApplyContext {
  return {
    taskRunId: 'task-run-1',
    applicationId: 'app-1',
    jobId: 'job-1',
    job: {
      urlCanonical: formUrl,
      title: 'Desenvolvedor(a) Teste',
      company: 'Empresa Teste',
      externalId: 'ext-1',
    },
    tailoredResume: { filePath: resumePath, fileHash: 'hash-test', format: 'pdf' },
    platformSessionId: 'session-1',
    evidenceDir: path.join(baseDir, 'evidence'),
    answers: [
      { questionPattern: 'mensagem', answer: 'Tenho interesse na vaga.', kind: 'text' },
    ],
    timeouts: { navMs: 15_000, actionMs: 10_000, confirmMs: 10_000 },
    logger: noopLogger,
    signal: new AbortController().signal,
  };
}

describe('createTestLocalApplyAdapter (e2e local, sem rede)', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'autojob-apply-local-'));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('canHandle aceita file:// e marker local', () => {
    const adapter = createTestLocalApplyAdapter();
    expect(adapter.id).toBe('test-local');
    expect(adapter.canHandle('file:///tmp/apply-form.html')).toBe(true);
    expect(adapter.canHandle(`https://example.test/${TEST_LOCAL_MARKER}`)).toBe(true);
    expect(adapter.canHandle('https://example.test/jobs/1')).toBe(false);
  });

  it('executa start->fill->attach->validate->submit->confirm com sucesso e evidências', async () => {
    if (!(await canLaunch())) {
      // Ambiente sem browser instalado; build/testes unitários de base cobrem o resto.
      return;
    }

    const fixture = await writeTestLocalFixture(path.join(tmpDir, 'fixture'));
    const resumePath = path.join(tmpDir, 'resume.pdf');
    // PDF mínimo fake (conteúdo não é validado pelo browser, apenas anexado).
    await writeFile(resumePath, Buffer.from('%PDF-1.4\n% AutoJob test resume\n'));

    const ctx = makeCtx(tmpDir, fixture.formUrl, resumePath);
    const adapter = createTestLocalApplyAdapter({ headless: true });

    try {
      await adapter.start(ctx);

      const initialState = await adapter.detectState();
      expect(initialState).toBe('form');

      await adapter.fill(
        { fullName: 'Maria Silva', email: 'maria@example.test', phone: '11999999999' },
        ctx.answers,
      );
      await adapter.attachResume(resumePath);

      const validation = await adapter.validate();
      expect(validation.ok).toBe(true);
      expect(validation.issues).toEqual([]);

      const preSubmitEvidence = await adapter.captureEvidence('pre-submit');
      expect(preSubmitEvidence.length).toBeGreaterThanOrEqual(2);
      const preShot = preSubmitEvidence.find((e) => e.type === 'screenshot');
      expect(preShot?.path).toBeTruthy();
      await expect(readFile(preShot!.path!)).resolves.toBeInstanceOf(Buffer);

      await adapter.submit();

      const confirmation = await adapter.confirm();
      expect(confirmation.confirmed).toBe(true);
      expect(confirmation.method).toBe('success_marker');
      expect(confirmation.marker).toContain('Candidatura enviada com sucesso');
      expect(confirmation.confirmedAt).toBeTruthy();
      expect(confirmation.evidence.length).toBeGreaterThanOrEqual(2);

      const confShot = confirmation.evidence.find((e) => e.type === 'screenshot');
      const confHtml = confirmation.evidence.find((e) => e.type === 'html');
      const confUrl = confirmation.evidence.find((e) => e.type === 'url');
      expect(confShot?.path).toContain('confirmation');
      expect(confHtml?.path).toContain('confirmation');
      expect(confUrl?.value).toContain('apply-success.html');

      // Evidências reais persistidas em disco
      const shotBytes = await readFile(confShot!.path!);
      expect(shotBytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      const html = await readFile(confHtml!.path!, 'utf8');
      expect(html).toContain('data-testid="application-confirmation"');
      expect(html).toContain('Candidatura enviada com sucesso');
    } finally {
      await adapter.stop();
    }
  });

  it('validate falha de forma determinística quando campos obrigatórios estão vazios', async () => {
    if (!(await canLaunch())) {
      return;
    }

    const fixture = await writeTestLocalFixture(path.join(tmpDir, 'fixture'));
    const resumePath = path.join(tmpDir, 'resume.pdf');
    await writeFile(resumePath, Buffer.from('%PDF-1.4\n% AutoJob test resume\n'));

    const ctx = makeCtx(tmpDir, fixture.formUrl, resumePath);
    const adapter = createTestLocalApplyAdapter({ headless: true });

    try {
      await adapter.start(ctx);
      // Não preenche nada, não anexa currículo
      const validation = await adapter.validate();
      expect(validation.ok).toBe(false);
      const fields = validation.issues.map((i) => i.field);
      expect(fields).toContain('fullName');
      expect(fields).toContain('email');
      expect(fields).toContain('phone');
      expect(fields).toContain('resume');
    } finally {
      await adapter.stop();
    }
  });
});
