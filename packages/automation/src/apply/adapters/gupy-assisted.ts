import path from 'node:path';
import type { Page } from 'playwright-core';
import type { ConfirmationResult, Evidence } from '@autojob/shared';
import { captureEvidence as captureEvidenceHelper, captureEvidenceSafe } from '../evidence.js';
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
import { AssistedManualActionRequiredError, ASSISTED_MANUAL_REQUIRED } from './generic-assisted.js';

export interface CreateGupyAssistedApplyAdapterOptions {
  /**
   * Marcador de confirmação explícito (texto/regex string). Quando fornecido,
   * confirm() verifica sua presença na página. Quando omitido, confirm() NUNCA
   * confirma automaticamente (retorna not confirmed).
   */
  confirmationMarker?: string | RegExp;
  /** Diretório do perfil persistente do browser. Default: derivado do ctx. */
  userDataDir?: string;
  /** Default true (seguro para CI/servidor). */
  headless?: boolean;
  executablePath?: string;
  channel?: string;
  /**
   * SOMENTE PARA TESTES locais: permite navegar para http://127.0.0.1/localhost
   * com fixture HTML. Default false. Não afeta canHandle() (que permanece restrito a gupy.io).
   */
  allowLocalFixtureUrls?: boolean;
}

function isGupyUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'gupy.io' || host.endsWith('.gupy.io');
  } catch {
    return false;
  }
}

function isLocalFixtureUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

function markerMatches(
  content: string,
  marker: string | RegExp,
): { matched: boolean; snippet?: string } {
  if (marker instanceof RegExp) {
    const m = content.match(marker);
    return m ? { matched: true, snippet: m[0].slice(0, 200) } : { matched: false };
  }
  const needle = marker.trim();
  if (!needle) return { matched: false };
  const hay = normalizeText(content);
  const n = normalizeText(needle);
  if (hay.includes(n)) {
    const idx = hay.indexOf(n);
    const rawIdx = Math.max(0, idx);
    const snippet = content.slice(rawIdx, rawIdx + Math.min(needle.length, 200));
    return { matched: true, snippet: snippet || needle };
  }
  try {
    const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const m = content.match(re);
    if (m) return { matched: true, snippet: m[0].slice(0, 200) };
  } catch {
    // ignora
  }
  return { matched: false };
}

class GupyAssistedApplyAdapter implements ApplyAdapter {
  readonly id = 'gupy-assisted';
  readonly name = 'Gupy (assistido)';

  private readonly options: CreateGupyAssistedApplyAdapterOptions;
  private session: PersistentSession | null = null;
  private page: Page | null = null;
  private ctx: ApplyContext | null = null;

  constructor(options: CreateGupyAssistedApplyAdapterOptions = {}) {
    this.options = options;
  }

  canHandle(url: string): boolean {
    return isGupyUrl(url);
  }

  async start(ctx: ApplyContext): Promise<void> {
    this.ctx = ctx;
    const targetUrl = ctx.job.urlCanonical;
    const allowed =
      this.canHandle(targetUrl) ||
      (this.options.allowLocalFixtureUrls === true && isLocalFixtureUrl(targetUrl));
    if (!allowed) {
      throw new Error(`gupy-assisted adapter só suporta URLs da Gupy (gupy.io): ${targetUrl}`);
    }

    const ctxUserDataDir = (ctx as unknown as { userDataDir?: string }).userDataDir;
    const userDataDir =
      this.options.userDataDir ??
      ctxUserDataDir ??
      path.join(ctx.evidenceDir, '..', 'browser-profile', this.id);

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

    ctx.logger.info(
      { url: targetUrl, jobId: ctx.jobId },
      'gupy-assisted: abrindo página da vaga (modo assistido, sem submissão automática)',
    );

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

  async fill(_profile: ApplyProfile, _answers: ApplyAnswer[]): Promise<void> {
    // Conservador: nunca preencher/submeter automaticamente.
    this.requirePage();
    throw new AssistedManualActionRequiredError('fill');
  }

  async attachResume(_filePath: string): Promise<void> {
    // Conservador: nunca fazer upload automaticamente.
    this.requirePage();
    throw new AssistedManualActionRequiredError('attachResume');
  }

  async validate(): Promise<ValidationResult> {
    // Conservador: não há validação automática segura para formulário Gupy assistido.
    // Retorna inválido com issue explícita para bloquear qualquer submit orquestrado.
    this.requirePage();
    return {
      ok: false,
      issues: [
        {
          field: '_form',
          message: `${ASSISTED_MANUAL_REQUIRED}: validação/submissão automática não suportada no adaptador Gupy assistido. Revise e envie manualmente.`,
        },
      ],
    };
  }

  async submit(): Promise<void> {
    // Conservador: NUNCA clicar submit automaticamente.
    this.requirePage();
    throw new AssistedManualActionRequiredError('submit');
  }

  async confirm(): Promise<ConfirmationResult> {
    const page = this.requirePage();
    const ctx = this.requireCtx();
    const marker = this.options.confirmationMarker;

    // Por padrão (sem marker explícito) => NÃO confirma.
    if (
      marker === undefined ||
      marker === null ||
      (typeof marker === 'string' && marker.trim() === '')
    ) {
      const evidence = await captureEvidenceSafe({
        evidenceDir: ctx.evidenceDir,
        label: 'confirmation-not-requested',
        page,
        includeScreenshot: true,
        includeHtml: true,
        includeUrl: true,
        text: 'gupy-assisted: confirmação não verificada (nenhum marcador explícito fornecido).',
      });
      return {
        confirmed: false,
        method: 'none',
        evidence,
        message:
          'Confirmação não realizada: adaptador Gupy assistido não confirma automaticamente. Forneça confirmationMarker explícito após verificação manual.',
      };
    }

    const [html, url] = await Promise.all([page.content(), Promise.resolve(page.url())]);
    const title = typeof page.title === 'function' ? await page.title().catch(() => '') : '';
    const haystack = `${title}\n${url}\n${html}`;
    const match = markerMatches(haystack, marker);

    const evidence = await captureEvidenceHelper({
      evidenceDir: ctx.evidenceDir,
      label: match.matched ? 'confirmation-marker' : 'confirmation-missing',
      page,
      includeScreenshot: true,
      includeHtml: true,
      includeUrl: true,
      text: match.matched
        ? `marker_detectado:${match.snippet ?? String(marker)}`
        : `marker_nao_detectado:${String(marker)}`,
    });

    if (!match.matched) {
      return {
        confirmed: false,
        method: 'none',
        evidence,
        message: 'Marcador de confirmação explícito não encontrado na página.',
      };
    }

    return {
      confirmed: true,
      confirmedAt: new Date().toISOString(),
      method: 'success_marker',
      marker: match.snippet ?? String(marker),
      evidence,
      message: 'Confirmação detectada pelo marcador explícito fornecido (modo assistido).',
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

/**
 * Adaptador Gupy assistido (conservador).
 * - Domínios: *.gupy.io / gupy.io.
 * - Abre a página da vaga e detecta o estado.
 * - NÃO preenche, NÃO anexa, NÃO submete automaticamente.
 * - Confirmação só quando um marcador explícito é fornecido e encontrado.
 * - Pausa segura: login/captcha/mfa/unknown são detectados via detectState().
 */
export function createGupyAssistedApplyAdapter(
  options: CreateGupyAssistedApplyAdapterOptions = {},
): ApplyAdapter {
  return new GupyAssistedApplyAdapter(options);
}
