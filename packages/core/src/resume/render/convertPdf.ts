/**
 * Conversão DOCX -> PDF via LibreOffice (headless).
 * - Runner injetável para testes (não depender de LibreOffice real).
 * - Sem IA/LLM; IO restrito à conversão.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppError, ErrorCode } from '@autojob/shared';

export interface SofficeRunArgs {
  sofficePath: string;
  args: string[];
  timeoutMs: number;
}

export interface SofficeRunResult {
  exitCode: number | null;
  stdout?: string;
  stderr?: string;
  /** true quando o processo excedeu timeout (runner pode sinalizar). */
  timedOut?: boolean;
}

export type SofficeRunner = (input: SofficeRunArgs) => Promise<SofficeRunResult>;

export interface ConvertDocxToPdfInput {
  docxBuffer: Buffer;
  outputDir: string;
  baseName: string;
  sofficePath?: string;
  runner?: SofficeRunner;
  timeoutMs?: number;
}

export interface ConvertDocxToPdfResult {
  pdfBuffer: Buffer;
  pdfPath: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;

function toAppRenderError(
  message: string,
  details?: Record<string, unknown>,
  cause?: unknown,
): AppError {
  return new AppError({
    code: ErrorCode.TEMPLATE_RENDER_FAILED,
    message,
    statusCode: 500,
    retryable: true,
    details,
    cause,
  });
}

export const defaultSofficeRunner: SofficeRunner = async ({ sofficePath, args, timeoutMs }) => {
  return await new Promise<SofficeRunResult>((resolve) => {
    let settled = false;
    const child = execFile(
      sofficePath,
      args,
      {
        timeout: timeoutMs,
        // Buffer suficiente para mensagens de erro; não usamos stdout como payload.
        maxBuffer: 1024 * 1024,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (settled) return;
        settled = true;
        if (error) {
          const err = error as NodeJS.ErrnoException & {
            code?: number | string;
            killed?: boolean;
            signal?: string;
          };
          const timedOut = err.killed === true || err.signal === 'SIGTERM';
          // Quando execFile falha, exitCode pode vir no objeto error (number) ou indefinido.
          const exitCode = typeof err.code === 'number' ? err.code : null;
          resolve({
            exitCode,
            stdout: typeof stdout === 'string' ? stdout : undefined,
            stderr: typeof stderr === 'string' ? stderr : err.message || undefined,
            timedOut,
          });
          return;
        }
        resolve({
          exitCode: 0,
          stdout: typeof stdout === 'string' ? stdout : undefined,
          stderr: typeof stderr === 'string' ? stderr : undefined,
          timedOut: false,
        });
      },
    );

    // Segurança extra: se o processo não reportar erro de timeout por algum motivo.
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      resolve({
        exitCode: null,
        stderr: err instanceof Error ? err.message : String(err),
        timedOut: false,
      });
    });
  });
};

function assertSafeBaseName(baseName: string): string {
  const trimmed = baseName.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\')
  ) {
    throw toAppRenderError('Nome base inválido para conversão PDF.', { baseName });
  }
  return trimmed;
}

export async function convertDocxToPdf(
  input: ConvertDocxToPdfInput,
): Promise<ConvertDocxToPdfResult> {
  if (!Buffer.isBuffer(input.docxBuffer) || input.docxBuffer.byteLength === 0) {
    throw toAppRenderError('Buffer DOCX inválido para conversão PDF.', {
      reason: 'INVALID_DOCX_BUFFER',
    });
  }

  const outputDir = path.resolve(input.outputDir);
  const baseName = assertSafeBaseName(input.baseName);
  const sofficePath = (input.sofficePath ?? 'soffice').trim() || 'soffice';
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw toAppRenderError('Timeout inválido para conversão PDF.', { timeoutMs });
  }

  const runner = input.runner ?? defaultSofficeRunner;
  const docxPath = path.join(outputDir, `${baseName}.docx`);
  const pdfPath = path.join(outputDir, `${baseName}.pdf`);

  await mkdir(outputDir, { recursive: true });
  await writeFile(docxPath, input.docxBuffer);

  const args = [
    '--headless',
    '--norestore',
    '--nofirststartwizard',
    '--nologo',
    '--nodefault',
    '--nolockcheck',
    '--convert-to',
    'pdf',
    '--outdir',
    outputDir,
    docxPath,
  ];

  let result: SofficeRunResult;
  try {
    result = await runner({ sofficePath, args, timeoutMs });
  } catch (err) {
    throw toAppRenderError(
      'Falha ao executar conversão DOCX->PDF.',
      {
        reason: 'RUNNER_EXCEPTION',
        sofficePath,
      },
      err,
    );
  }

  if (result.timedOut) {
    throw toAppRenderError('Conversão DOCX->PDF excedeu o tempo limite.', {
      reason: 'TIMEOUT',
      timeoutMs,
      sofficePath,
    });
  }

  if (result.exitCode !== 0) {
    throw toAppRenderError('Conversão DOCX->PDF falhou.', {
      reason: 'NON_ZERO_EXIT',
      exitCode: result.exitCode,
      sofficePath,
      stderr: typeof result.stderr === 'string' ? result.stderr.slice(0, 500) : undefined,
    });
  }

  let pdfBuffer: Buffer;
  try {
    pdfBuffer = await readFile(pdfPath);
  } catch (err) {
    throw toAppRenderError(
      'PDF não foi gerado pela conversão DOCX->PDF.',
      {
        reason: 'PDF_NOT_FOUND',
        pdfPath,
      },
      err,
    );
  }

  if (pdfBuffer.byteLength === 0) {
    throw toAppRenderError('PDF gerado está vazio.', {
      reason: 'PDF_EMPTY',
      pdfPath,
    });
  }

  return { pdfBuffer, pdfPath };
}
