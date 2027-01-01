import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chromium } from 'playwright-core';
import {
  ASSISTED_MANUAL_REQUIRED,
  AssistedManualActionRequiredError,
  createGenericAssistedApplyAdapter,
} from './index.js';
import type { ApplyContext } from './types.js';

const noopLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const LOGIN_HTML = `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8"><title>Entrar</title></head>
  <body>
    <h1>Faça login para continuar</h1>
    <form id="login-form" action="/login" method="post">
      <label>Email <input type="email" name="email" autocomplete="username" /></label>
      <label>Senha <input type="password" name="password" autocomplete="current-password" /></label>
      <button type="submit">Entrar</button>
    </form>
  </body>
</html>`;

const FORM_HTML = `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8"><title>Candidatura</title></head>
  <body>
    <h1>Candidatar-se à vaga</h1>
    <form id="apply-form">
      <label>Nome <input type="text" name="fullName" /></label>
      <label>Email <input type="email" name="email" /></label>
      <label>Currículo <input type="file" name="resume" /></label>
      <label>Mensagem <textarea name="message"></textarea></label>
      <button type="submit">Enviar candidatura</button>
    </form>
  </body>
</html>`;

async function canLaunch(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

function serveHtml(html: string): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('unexpected address');
      resolve({ server, url: `http://127.0.0.1:${addr.port}/job/123` });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function makeCtx(baseDir: string, url: string): ApplyContext {
  return {
    taskRunId: 'task-run-1',
    applicationId: 'app-1',
    jobId: 'job-1',
    job: {
      urlCanonical: url,
      title: 'Vaga Teste',
      company: 'Empresa Teste',
      externalId: 'ext-1',
    },
    tailoredResume: {
      filePath: path.join(baseDir, 'resume.pdf'),
      fileHash: 'hash-test',
      format: 'pdf',
    },
    platformSessionId: 'session-1',
    evidenceDir: path.join(baseDir, 'evidence'),
    answers: [],
    timeouts: { navMs: 15_000, actionMs: 10_000, confirmMs: 10_000 },
    logger: noopLogger,
    signal: new AbortController().signal,
  };
}

describe('createGenericAssistedApplyAdapter (MVP conservador)', () => {
  let tmpDir: string;
  let server: Server | null = null;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'autojob-generic-assisted-'));
  });

  afterEach(async () => {
    if (server) {
      await closeServer(server).catch(() => undefined);
      server = null;
    }
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('canHandle aceita apenas http/https', () => {
    const adapter = createGenericAssistedApplyAdapter();
    expect(adapter.id).toBe('generic-assisted');
    expect(adapter.name).toBe('Genérico (assistido)');
    expect(adapter.canHandle('https://example.com/jobs/1')).toBe(true);
    expect(adapter.canHandle('http://localhost:3000/job')).toBe(true);
    expect(adapter.canHandle('file:///tmp/form.html')).toBe(false);
    expect(adapter.canHandle('ftp://example.com/x')).toBe(false);
    expect(adapter.canHandle('not-a-url')).toBe(false);
  });

  it('detecta estado login em fixture local (sem rede externa) e pausa segura (não submete)', async () => {
    if (!(await canLaunch())) return;

    const served = await serveHtml(LOGIN_HTML);
    server = served.server;

    const ctx = makeCtx(tmpDir, served.url);
    const adapter = createGenericAssistedApplyAdapter({ headless: true });

    try {
      await adapter.start(ctx);
      const state = await adapter.detectState();
      expect(state).toBe('login');

      // conservador: não preenche/submete automaticamente
      await expect(adapter.fill({ fullName: 'A', email: 'a@b.test' }, [])).rejects.toBeInstanceOf(
        AssistedManualActionRequiredError,
      );
      await expect(adapter.attachResume(ctx.tailoredResume.filePath)).rejects.toMatchObject({
        code: ASSISTED_MANUAL_REQUIRED,
      });
      const validation = await adapter.validate();
      expect(validation.ok).toBe(false);
      expect(validation.issues[0]?.message).toContain(ASSISTED_MANUAL_REQUIRED);
      await expect(adapter.submit()).rejects.toBeInstanceOf(AssistedManualActionRequiredError);

      // confirmação por padrão NÃO confirma
      const confirmation = await adapter.confirm();
      expect(confirmation.confirmed).toBe(false);
      expect(confirmation.method).toBe('none');
    } finally {
      await adapter.stop();
    }
  });

  it('confirm só confirma quando marcador explícito é fornecido e encontrado', async () => {
    if (!(await canLaunch())) return;

    const served = await serveHtml(FORM_HTML);
    server = served.server;

    const ctx = makeCtx(tmpDir, served.url);
    const adapter = createGenericAssistedApplyAdapter({
      headless: true,
      confirmationMarker: 'Candidatar-se à vaga',
    });

    try {
      await adapter.start(ctx);
      const state = await adapter.detectState();
      expect(state).toBe('form');

      const confirmation = await adapter.confirm();
      expect(confirmation.confirmed).toBe(true);
      expect(confirmation.method).toBe('success_marker');
      expect(confirmation.marker).toContain('Candidatar');
      expect(confirmation.evidence.length).toBeGreaterThanOrEqual(1);
    } finally {
      await adapter.stop();
    }
  });

  it('confirm retorna not confirmed quando marcador explícito não bate', async () => {
    if (!(await canLaunch())) return;

    const served = await serveHtml(FORM_HTML);
    server = served.server;

    const ctx = makeCtx(tmpDir, served.url);
    const adapter = createGenericAssistedApplyAdapter({
      headless: true,
      confirmationMarker: 'CANDIDATURA_ENVIADA_COM_SUCESSO_QUE_NAO_EXISTE',
    });

    try {
      await adapter.start(ctx);
      const confirmation = await adapter.confirm();
      expect(confirmation.confirmed).toBe(false);
      expect(confirmation.method).toBe('none');
    } finally {
      await adapter.stop();
    }
  });
});
