import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chromium } from 'playwright-core';
import {
  captureEvidence,
  closePersistentContextSafely,
  detectApplyState,
  detectApplyStateFromSignals,
  formatEvidenceTimestamp,
  openPersistentContext,
  sha256BytesHex,
} from './index.js';
import type { PageLike } from './index.js';

const FIXTURE_FORM_HTML = `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8"><title>Candidatura - Vaga Dev</title></head>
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

const FIXTURE_LOGIN_HTML = `<!doctype html>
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

const FIXTURE_UNKNOWN_HTML = `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8"><title>Página</title></head>
  <body>
    <h1>Bem-vindo</h1>
    <p>Conteúdo genérico sem formulário de candidatura ou login.</p>
  </body>
</html>`;

const FIXTURE_CAPTCHA_HTML = `<!doctype html>
<html><head><title>Segurança</title></head>
<body>
  <h1>Verificação</h1>
  <div class="g-recaptcha" data-sitekey="x"></div>
</body></html>`;

const FIXTURE_MFA_HTML = `<!doctype html>
<html><head><title>2FA</title></head>
<body>
  <h1>Autenticação em duas etapas</h1>
  <form>
    <label>Código de verificação <input type="text" name="otp" autocomplete="one-time-code" /></label>
    <button type="submit">Verificar</button>
  </form>
</body></html>`;

function makeMockPage(
  html: string,
  url = 'https://example.test/jobs/1',
): PageLike & { title(): Promise<string> } {
  return {
    url: () => url,
    content: async () => html,
    title: async () => {
      const m = html.match(/<title>([^<]*)<\/title>/i);
      return m?.[1] ?? '';
    },
    screenshot: async () => Buffer.from('fake-png-bytes'),
  };
}

describe('detectApplyState (básico)', () => {
  it('detecta form de candidatura', async () => {
    const page = makeMockPage(FIXTURE_FORM_HTML);
    await expect(detectApplyState(page)).resolves.toBe('form');
  });

  it('detecta login por campo de senha', async () => {
    const page = makeMockPage(FIXTURE_LOGIN_HTML, 'https://example.test/login');
    await expect(detectApplyState(page)).resolves.toBe('login');
  });

  it('retorna unknown quando não reconhece estado de apply', async () => {
    const page = makeMockPage(FIXTURE_UNKNOWN_HTML);
    await expect(detectApplyState(page)).resolves.toBe('unknown');
  });

  it('sinaliza captcha (pausa segura, sem bypass)', () => {
    expect(
      detectApplyStateFromSignals({
        url: 'https://x.test',
        html: FIXTURE_CAPTCHA_HTML,
        title: 'Segurança',
      }),
    ).toBe('captcha');
  });

  it('sinaliza mfa (pausa segura, sem bypass)', () => {
    expect(
      detectApplyStateFromSignals({ url: 'https://x.test', html: FIXTURE_MFA_HTML, title: '2FA' }),
    ).toBe('mfa');
  });

  it('sinaliza mfa por texto two-factor (regressão)', () => {
    expect(
      detectApplyStateFromSignals({
        url: 'https://x.test',
        html: '<html><body><h1>Two-factor authentication</h1><p>Enter code</p></body></html>',
        title: 'Security',
      }),
    ).toBe('mfa');
  });
});

describe('captureEvidence', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'autojob-evidence-'));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('captura screenshot + html + url com hashes e arquivos persistidos', async () => {
    const fixedNow = new Date('2026-12-28T14:03:05.000Z');
    const page = makeMockPage(FIXTURE_FORM_HTML, 'https://example.test/jobs/123');

    const evidences = await captureEvidence({
      evidenceDir: tmpDir,
      label: 'pre-submit',
      page,
      now: () => fixedNow,
    });

    expect(evidences).toHaveLength(3);
    const [shot, html, url] = evidences;

    expect(shot.type).toBe('screenshot');
    expect(shot.label).toBe('pre-submit');
    expect(shot.path).toContain('20261228T140305Z-pre-submit.png');
    expect(shot.hash).toBe(sha256BytesHex(Buffer.from('fake-png-bytes')));
    expect(shot.capturedAt).toBe(fixedNow.toISOString());
    await expect(readFile(shot.path!)).resolves.toEqual(Buffer.from('fake-png-bytes'));

    expect(html.type).toBe('html');
    expect(html.path).toContain('20261228T140305Z-pre-submit.html');
    expect(html.hash).toBe(sha256BytesHex(FIXTURE_FORM_HTML));
    await expect(readFile(html.path!, 'utf8')).resolves.toBe(FIXTURE_FORM_HTML);

    expect(url.type).toBe('url');
    expect(url.value).toBe('https://example.test/jobs/123');
    expect(url.hash).toBe(sha256BytesHex('https://example.test/jobs/123'));
  });

  it('sanitiza label e inclui text opcional (máx 500 chars)', async () => {
    const page = makeMockPage(FIXTURE_UNKNOWN_HTML, 'https://example.test/x');
    const evidences = await captureEvidence({
      evidenceDir: tmpDir,
      label: '  Weird Label / !  ',
      page,
      includeScreenshot: false,
      includeHtml: false,
      includeUrl: false,
      text: 'x'.repeat(600),
      now: () => new Date('2026-01-02T03:04:05Z'),
    });

    expect(evidences).toHaveLength(1);
    expect(evidences[0].type).toBe('text');
    expect(evidences[0].value).toHaveLength(500);
    expect(evidences[0].label).toBe('  Weird Label / !  ');
  });

  it('formatEvidenceTimestamp é determinístico em UTC', () => {
    expect(formatEvidenceTimestamp(new Date('2026-12-28T14:03:05.000Z'))).toBe('20261228T140305Z');
  });
});

// Integração real com Playwright (sem rede): abre fixture HTML local.
// Roda apenas se um executável Chromium/Chrome estiver disponível.
describe('Playwright (fixture HTML local, sem rede)', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'autojob-pw-'));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  async function canLaunch(): Promise<boolean> {
    try {
      const browser = await chromium.launch({ headless: true });
      await browser.close();
      return true;
    } catch {
      return false;
    }
  }

  it('abre fixture local e valida detectState + captureEvidence', async () => {
    if (!(await canLaunch())) {
      // Ambiente sem browser instalado; os testes de mock acima cobrem a lógica.
      return;
    }

    const formPath = path.join(tmpDir, 'form.html');
    const loginPath = path.join(tmpDir, 'login.html');
    const unknownPath = path.join(tmpDir, 'unknown.html');
    await writeFile(formPath, FIXTURE_FORM_HTML, 'utf8');
    await writeFile(loginPath, FIXTURE_LOGIN_HTML, 'utf8');
    await writeFile(unknownPath, FIXTURE_UNKNOWN_HTML, 'utf8');

    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    try {
      const page = await context.newPage();

      await page.goto(pathToFileURL(formPath).toString());
      await expect(detectApplyState(page)).resolves.toBe('form');

      const evidenceDir = path.join(tmpDir, 'evidence');
      const evidences = await captureEvidence({
        evidenceDir,
        label: 'pre-submit',
        page,
        now: () => new Date('2026-12-28T14:03:05Z'),
      });
      expect(evidences.find((e) => e.type === 'screenshot')?.path).toBeTruthy();
      expect(evidences.find((e) => e.type === 'html')?.path).toBeTruthy();
      expect(evidences.find((e) => e.type === 'url')?.value).toContain('form.html');
      // screenshot é um PNG real
      const shot = evidences.find((e) => e.type === 'screenshot')!;
      const bytes = await readFile(shot.path!);
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

      await page.goto(pathToFileURL(loginPath).toString());
      await expect(detectApplyState(page)).resolves.toBe('login');

      await page.goto(pathToFileURL(unknownPath).toString());
      await expect(detectApplyState(page)).resolves.toBe('unknown');
    } finally {
      await closePersistentContextSafely(context);
      await browser.close();
    }
  });

  it('openPersistentContext abre e fecha com segurança (sem apagar perfil)', async () => {
    if (!(await canLaunch())) {
      return;
    }

    const userDataDir = path.join(tmpDir, 'session-profile');
    const session = await openPersistentContext({
      userDataDir,
      headless: true,
      timeoutMs: 5_000,
    });
    try {
      const page = await session.context.newPage();
      await page.setContent(FIXTURE_FORM_HTML, { waitUntil: 'load' });
      await expect(detectApplyState(page)).resolves.toBe('form');
    } finally {
      await session.close();
    }

    // fechar de novo é seguro (idempotente best-effort)
    await closePersistentContextSafely(null);
  });
});
