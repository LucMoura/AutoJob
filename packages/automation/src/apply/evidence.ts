import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Evidence } from '@autojob/shared';

/**
 * Interface mínima de Page (compatível com Playwright) para captura de evidência.
 * Não expõe conteúdo sensível além do que é explicitamente capturado.
 */
export interface PageLike {
  screenshot(options?: { fullPage?: boolean; type?: 'png' }): Promise<Buffer>;
  content(): Promise<string>;
  url(): string;
}

export interface CaptureEvidenceOptions {
  /** Diretório base (ex.: storage/evidence/<applicationId>/). */
  evidenceDir: string;
  /** Rótulo (ex.: 'pre-submit', 'confirmation', 'unknown-state'). */
  label: string;
  page: PageLike;
  /** Default true. */
  includeScreenshot?: boolean;
  /** Default true. */
  includeHtml?: boolean;
  /** Default true. */
  includeUrl?: boolean;
  /** Trecho de texto opcional (máx 500 chars). */
  text?: string;
  /** Para testes/injeção determinística; default: Date.now(). */
  now?: () => Date;
}

export function sha256BytesHex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Timestamp compacto para nome de arquivo (UTC, seguro para FS). */
export function formatEvidenceTimestamp(date: Date): string {
  // 20261228T140305Z
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    'T' +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z'
  );
}

function sanitizeLabel(label: string): string {
  const cleaned = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'evidence';
}

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/**
 * Captura evidências (screenshot/html/url/text) de uma página Playwright.
 * Grava arquivos em evidenceDir e retorna metadados com hash sha256.
 * Nunca lança conteúdo no log; apenas retorna metadados.
 */
export async function captureEvidence(options: CaptureEvidenceOptions): Promise<Evidence[]> {
  const {
    evidenceDir,
    label,
    page,
    includeScreenshot = true,
    includeHtml = true,
    includeUrl = true,
    text,
    now = () => new Date(),
  } = options;

  await ensureDir(evidenceDir);

  const capturedDate = now();
  const ts = formatEvidenceTimestamp(capturedDate);
  const safeLabel = sanitizeLabel(label);
  const base = `${ts}-${safeLabel}`;
  const capturedAt = capturedDate.toISOString();
  const evidences: Evidence[] = [];

  if (includeScreenshot) {
    const buffer = await page.screenshot({ fullPage: true, type: 'png' });
    const fileName = `${base}.png`;
    const filePath = path.join(evidenceDir, fileName);
    await writeFile(filePath, buffer);
    evidences.push({
      type: 'screenshot',
      path: filePath,
      hash: sha256BytesHex(buffer),
      capturedAt,
      label,
    });
  }

  if (includeHtml) {
    const html = await page.content();
    const fileName = `${base}.html`;
    const filePath = path.join(evidenceDir, fileName);
    await writeFile(filePath, html, 'utf8');
    evidences.push({
      type: 'html',
      path: filePath,
      hash: sha256BytesHex(html),
      capturedAt,
      label,
    });
  }

  if (includeUrl) {
    const url = page.url();
    evidences.push({
      type: 'url',
      value: url,
      hash: sha256BytesHex(url),
      capturedAt,
      label,
    });
  }

  if (text !== undefined) {
    const snippet = text.slice(0, 500);
    evidences.push({
      type: 'text',
      value: snippet,
      hash: sha256BytesHex(snippet),
      capturedAt,
      label,
    });
  }

  return evidences;
}

/**
 * Captura "segura" para uso em caminhos de erro/pausa: nunca propaga falha de captura.
 * Retorna [] se a captura falhar (o chamador decide como tratar CF-2).
 */
export async function captureEvidenceSafe(
  options: CaptureEvidenceOptions,
): Promise<Evidence[]> {
  try {
    return await captureEvidence(options);
  } catch {
    return [];
  }
}
