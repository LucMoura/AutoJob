import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from 'playwright-core';
import type { ConfirmationResult, Evidence } from '@autojob/shared';
import { captureEvidence as captureEvidenceHelper } from '../evidence.js';
import { detectApplyState } from '../detect.js';
import { closePersistentContextSafely, openPersistentContext } from '../session.js';
import type {
  ApplyAdapter,
  ApplyAnswer,
  ApplyContext,
  ApplyProfile,
  ApplyState,
  ValidationResult,
} from '../types.js';
import type { PersistentSession } from '../session.js';

/** Marcador determinístico usado no HTML e na detecção/canHandle. */
export const TEST_LOCAL_MARKER = 'autojob-test-local-apply';

export const TEST_LOCAL_FORM_HTML = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <title>Candidatura - AutoJob Test Local</title>
  </head>
  <body data-autojob-test-local="apply-form">
    <main>
      <h1>Candidatar-se à vaga</h1>
      <p id="job-title">Desenvolvedor(a) Teste</p>
      <form id="apply-form" action="__SUCCESS_URL__" method="get">
        <label for="fullName">Nome completo *</label>
        <input id="fullName" name="fullName" type="text" required />

        <label for="email">Email *</label>
        <input id="email" name="email" type="email" required />

        <label for="phone">Telefone *</label>
        <input id="phone" name="phone" type="tel" required />

        <label for="resume">Currículo (PDF/DOCX) *</label>
        <input id="resume" name="resume" type="file" accept=".pdf,.docx" required />

        <label for="coverLetter">Mensagem</label>
        <textarea id="coverLetter" name="coverLetter" rows="4"></textarea>

        <button id="submit-application" type="submit">Enviar candidatura</button>
      </form>
    </main>
  </body>
</html>`;

export const TEST_LOCAL_SUCCESS_HTML = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <title>Candidatura enviada - AutoJob Test Local</title>
  </head>
  <body data-autojob-test-local="apply-success">
    <main>
      <h1 data-testid="application-confirmation">Candidatura enviada com sucesso</h1>
      <p id="confirmation-message">Recebemos sua candidatura. Obrigado por se candidatar.</p>
      <p class="confirmation-code">Protocolo: AJB-TEST-LOCAL-0001</p>
    </main>
  </body>
</html>`;

export interface TestLocalFixture {
  dir: string;
  formPath: string;
  successPath: string;
  formUrl: string;
  successUrl: string;
}

/**
 * Grava a fixture (form + success) em disco e retorna caminhos/URLs file://.
 * Útil para testes e2e locais sem rede.
 */
export async function writeTestLocalFixture(dir: string): Promise<TestLocalFixture> {
  await mkdir(dir, { recursive: true });
  const formPath = path.join(dir, 'apply-form.html');
  const successPath = path.join(dir, 'apply-success.html');
  const formHtml = TEST_LOCAL_FORM_HTML.replace('__SUCCESS_URL__', 'apply-success.html');
  await writeFile(formPath, formHtml, 'utf8');
  await writeFile(successPath, TEST_LOCAL_SUCCESS_HTML, 'utf8');
  return {
    dir,
    formPath,
    successPath,
    formUrl: pathToFileURL(formPath).toString(),
    successUrl: pathToFileURL(successPath).toString(),
  };
}

export interface CreateTestLocalApplyAdapterOptions {
  /**
   * URL da fixture (file://...). Quando omitida, usa ctx.job.urlCanonical no start().
   * Útil para testes que criam o adapter antes de conhecer o caminho.
   */
  fixtureUrl?: string;
  /**
   * Diretório do perfil persistente do browser. Se omitido, usa ctx.userDataDir (quando presente)
   * ou um fallback determinístico sob o diretório de evidências.
   */
  userDataDir?: string;
  /** Default true (seguro para CI). */
  headless?: boolean;
  /** Canal/executável Playwright opcionais (herdados pelo runner/ambiente). */
  executablePath?: string;
  channel?: string;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

function matchesPattern(haystack: string, pattern: string): boolean {
  const normalizedHaystack = normalizeText(haystack);
  const raw = pattern.trim();
  if (!raw) return false;
  // tenta regex primeiro (determinístico, sem flags externas)
  try {
    const re = new RegExp(raw, 'i');
    if (re.test(haystack) || re.test(normalizedHaystack)) return true;
  } catch {
    // padrão não-regex: cai para match textual normalizado
  }
  return normalizedHaystack.includes(normalizeText(raw));
}

function isFileOrMarkerUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.startsWith('file:') ||
    lower.includes(TEST_LOCAL_MARKER) ||
    lower.includes('test-local-apply')
  );
}

class TestLocalApplyAdapter implements ApplyAdapter {
  readonly id = 'test-local';
  readonly name = 'Teste Local (fixture)';

  private readonly options: CreateTestLocalApplyAdapterOptions;
  private session: PersistentSession | null = null;
  private page: Page | null = null;
  private ctx: ApplyContext | null = null;

  constructor(options: CreateTestLocalApplyAdapterOptions = {}) {
    this.options = options;
  }

  canHandle(url: string): boolean {
    return isFileOrMarkerUrl(url);
  }

  async start(ctx: ApplyContext): Promise<void> {
    this.ctx = ctx;
    const ctxUserDataDir = (ctx as unknown as { userDataDir?: string }).userDataDir;
    const userDataDir =
      this.options.userDataDir ??
      ctxUserDataDir ??
      path.join(ctx.evidenceDir, '..', 'browser-profile');
    this.session = await openPersistentContext({
      userDataDir,
      headless: this.options.headless ?? true,
      executablePath: this.options.executablePath,
      channel: this.options.channel,
      timeoutMs: ctx.timeouts.navMs,
    });
    this.page = await this.session.context.newPage();
    this.page.setDefaultTimeout(ctx.timeouts.actionMs);
    this.page.setDefaultNavigationTimeout(ctx.timeouts.navMs);

    const targetUrl = this.options.fixtureUrl ?? ctx.job.urlCanonical;
    if (!this.canHandle(targetUrl)) {
      throw new Error(`test-local adapter só suporta fixture local/file URL: ${targetUrl}`);
    }
    await this.page.goto(targetUrl, { waitUntil: 'load' });
  }

  private requirePage(): Page {
    if (!this.page) {
      throw new Error('Adapter não iniciado: chame start() antes.');
    }
    return this.page;
  }

  private requireCtx(): ApplyContext {
    if (!this.ctx) {
      throw new Error('Adapter não iniciado: contexto ausente.');
    }
    return this.ctx;
  }

  async detectState(): Promise<ApplyState> {
    const page = this.requirePage();
    return detectApplyState(page);
  }

  async fill(profile: ApplyProfile, answers: ApplyAnswer[]): Promise<void> {
    const page = this.requirePage();

    const fullName = page.locator('#fullName');
    if (await fullName.count()) await fullName.fill(profile.fullName);

    const email = page.locator('#email');
    if (await email.count()) await email.fill(profile.email);

    const phone = page.locator('#phone');
    if ((await phone.count()) && profile.phone) await phone.fill(profile.phone);

    // Respostas determinísticas: aplica por padrão de pergunta em campos de texto/textarea conhecidos.
    for (const answer of answers) {
      if (answer.kind === 'boolean') continue; // fixture simples não tem checkbox; ignorar com segurança
      const coverLetter = page.locator('#coverLetter');
      if (await coverLetter.count()) {
        const label = 'mensagem cover letter carta apresentacao';
        if (
          matchesPattern(label, answer.questionPattern) ||
          matchesPattern(answer.questionPattern, 'mensagem')
        ) {
          const current = await coverLetter.inputValue();
          if (!current) await coverLetter.fill(String(answer.answer));
        }
      }
      // Campo genérico por name/id correspondente ao padrão
      const byName = page.locator(
        `input[name*="${answer.questionPattern.replace(/[^a-zA-Z0-9_-]/g, '')}" i], textarea[name*="${answer.questionPattern.replace(/[^a-zA-Z0-9_-]/g, '')}" i]`,
      );
      if ((await byName.count()) > 0) {
        const first = byName.first();
        const tag = await first
          .evaluate((el) => ((el as unknown as { tagName: string }).tagName ?? '').toLowerCase())
          .catch(() => '');
        if (tag === 'input' || tag === 'textarea') {
          const current = await first.inputValue().catch(() => '');
          if (!current) await first.fill(String(answer.answer));
        }
      }
    }
  }

  async attachResume(filePath: string): Promise<void> {
    const page = this.requirePage();
    const input = page
      .locator('#resume, input[type="file"][name="resume"], input[type="file"]')
      .first();
    await input.setInputFiles(filePath);
  }

  async validate(): Promise<ValidationResult> {
    const page = this.requirePage();
    const issues: { field: string; message: string }[] = [];

    const requiredTextFields: Array<{ selector: string; field: string; label: string }> = [
      { selector: '#fullName', field: 'fullName', label: 'Nome completo' },
      { selector: '#email', field: 'email', label: 'Email' },
      { selector: '#phone', field: 'phone', label: 'Telefone' },
    ];

    for (const { selector, field, label } of requiredTextFields) {
      const loc = page.locator(selector);
      if ((await loc.count()) === 0) {
        issues.push({ field, message: `${label} não encontrado no formulário.` });
        continue;
      }
      const value = (await loc.inputValue()).trim();
      if (!value) {
        issues.push({ field, message: `${label} é obrigatório.` });
      }
    }

    const resume = page.locator('#resume, input[type="file"]').first();
    if ((await resume.count()) === 0) {
      issues.push({ field: 'resume', message: 'Campo de currículo não encontrado.' });
    } else {
      const fileCount = await resume.evaluate((el) => {
        const input = el as unknown as { files?: { length: number } | null };
        return input.files?.length ?? 0;
      });
      if (fileCount < 1) {
        issues.push({ field: 'resume', message: 'Currículo é obrigatório.' });
      }
    }

    return { ok: issues.length === 0, issues };
  }

  async submit(): Promise<void> {
    const page = this.requirePage();
    const ctx = this.requireCtx();
    // Clica enviar; a navegação para a página de confirmação é esperada (form action local).
    await Promise.all([
      page.waitForURL(/apply-success\.html/i, { timeout: ctx.timeouts.navMs }),
      page
        .locator('#submit-application, button[type="submit"], input[type="submit"]')
        .first()
        .click(),
    ]);
  }

  async confirm(): Promise<ConfirmationResult> {
    const page = this.requirePage();
    const ctx = this.requireCtx();
    const confirmationLocator = page.locator('[data-testid="application-confirmation"]');
    const successBody = page.locator('[data-autojob-test-local="apply-success"]');

    const isVisible = await confirmationLocator
      .first()
      .isVisible()
      .catch(() => false);
    const hasSuccessBody = await successBody
      .first()
      .isVisible()
      .catch(() => false);
    const headingText = isVisible
      ? ((await confirmationLocator.first().textContent()) ?? '').trim()
      : '';
    const url = page.url();
    const urlLooksLikeSuccess = /apply-success\.html/i.test(url);

    const confirmed =
      (isVisible && /candidatura enviada com sucesso/i.test(headingText)) ||
      (hasSuccessBody && urlLooksLikeSuccess);

    const evidence: Evidence[] = await captureEvidenceHelper({
      evidenceDir: ctx.evidenceDir,
      label: confirmed ? 'confirmation' : 'confirmation-missing',
      page,
      includeScreenshot: true,
      includeHtml: true,
      includeUrl: true,
      text: confirmed ? headingText : `confirmation_not_found:url=${url}`,
    });

    if (!confirmed) {
      return {
        confirmed: false,
        method: 'none',
        evidence,
        message: 'Confirmação real não detectada na fixture local.',
      };
    }

    return {
      confirmed: true,
      confirmedAt: new Date().toISOString(),
      method: 'success_marker',
      marker: headingText || 'application-confirmation',
      evidence,
      message: 'Candidatura confirmada pela fixture local (marcador determinístico).',
    };
  }

  async captureEvidence(label: string): Promise<Evidence[]> {
    const page = this.requirePage();
    const ctx = this.requireCtx();
    return captureEvidenceHelper({
      evidenceDir: ctx.evidenceDir,
      label,
      page,
      includeScreenshot: true,
      includeHtml: true,
      includeUrl: true,
    });
  }

  async stop(): Promise<void> {
    const session = this.session;
    this.page = null;
    this.session = null;
    this.ctx = null;
    await closePersistentContextSafely(session?.context ?? null);
  }
}

export function createTestLocalApplyAdapter(
  options: CreateTestLocalApplyAdapterOptions = {},
): ApplyAdapter {
  return new TestLocalApplyAdapter(options);
}
