import { mkdir } from 'node:fs/promises';
import type { BrowserContext } from 'playwright-core';
import { chromium } from 'playwright-core';

export interface OpenPersistentContextOptions {
  /** Diretório do perfil persistente (ex.: storage/sessions/<adapterId>/). */
  userDataDir: string;
  /** Default true (seguro para CI/servidor). */
  headless?: boolean;
  /** Caminho do executável do Chromium/Chrome, se não usar o bundled. */
  executablePath?: string;
  /** Canal (ex.: 'chrome', 'chromium') quando suportado pelo ambiente. */
  channel?: string;
  /** Timeout padrão de navegação/ações (ms). */
  timeoutMs?: number;
  /** Viewport determinístico. */
  viewport?: { width: number; height: number };
  /** Locale; default pt-BR. */
  locale?: string;
}

export interface PersistentSession {
  context: BrowserContext;
  userDataDir: string;
  close: () => Promise<void>;
}

/**
 * Abre um BrowserContext persistente (userDataDir) via Playwright.
 * O perfil NÃO é apagado ao fechar (cookies/sessão ficam no userDataDir).
 */
export async function openPersistentContext(
  options: OpenPersistentContextOptions,
): Promise<PersistentSession> {
  const {
    userDataDir,
    headless = true,
    executablePath,
    channel,
    timeoutMs = 30_000,
    viewport = { width: 1280, height: 720 },
    locale = 'pt-BR',
  } = options;

  await mkdir(userDataDir, { recursive: true });

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless,
    ...(executablePath ? { executablePath } : {}),
    ...(channel ? { channel } : {}),
    viewport,
    locale,
  });

  context.setDefaultTimeout(timeoutMs);
  context.setDefaultNavigationTimeout(timeoutMs);

  return {
    context,
    userDataDir,
    close: async () => {
      await closePersistentContextSafely(context);
    },
  };
}

/**
 * Fecha o context sem apagar o perfil de sessão.
 * Nunca propaga erro de close (cleanup best-effort).
 */
export async function closePersistentContextSafely(
  context: Pick<BrowserContext, 'close'> | null | undefined,
): Promise<void> {
  if (!context) return;
  try {
    await context.close();
  } catch {
    // best-effort: não apagar perfil; falha de close não deve mascarar erro original
  }
}
