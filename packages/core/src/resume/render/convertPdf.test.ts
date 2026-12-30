import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { convertDocxToPdf } from './convertPdf.js';

async function makeTmpDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'autojob-convertpdf-'));
}

describe('convertDocxToPdf', () => {
  it('converte com runner mockado (sucesso)', async () => {
    const outDir = await makeTmpDir();
    const docxBuffer = Buffer.from('fake-docx');

    const result = await convertDocxToPdf({
      docxBuffer,
      outputDir: outDir,
      baseName: 'cv-teste',
      sofficePath: '/usr/bin/soffice',
      timeoutMs: 5000,
      runner: async ({ args, sofficePath }) => {
        // valida argumentos essenciais
        expect(sofficePath).toBe('/usr/bin/soffice');
        expect(args).toContain('--headless');
        expect(args).toContain('--convert-to');
        expect(args).toContain('pdf');
        expect(args).toContain('--outdir');
        expect(args).toContain(outDir);
        const docxPath = args[args.length - 1];
        expect(docxPath).toBe(path.join(outDir, 'cv-teste.docx'));

        // simula LibreOffice: escreve o PDF de saída
        await writeFile(path.join(outDir, 'cv-teste.pdf'), Buffer.from('%PDF-1.4 fake'));
        return { exitCode: 0, stdout: 'convert ok', stderr: '' };
      },
    });

    expect(result.pdfPath).toBe(path.join(outDir, 'cv-teste.pdf'));
    expect(result.pdfBuffer.toString('utf8')).toContain('%PDF-1.4');

    // garante que o DOCX foi materializado para o runner
    const writtenDocx = await readFile(path.join(outDir, 'cv-teste.docx'));
    expect(writtenDocx.equals(docxBuffer)).toBe(true);
  });

  it('lança TEMPLATE_RENDER_FAILED quando runner retorna exit != 0', async () => {
    const outDir = await makeTmpDir();

    await expect(
      convertDocxToPdf({
        docxBuffer: Buffer.from('fake-docx'),
        outputDir: outDir,
        baseName: 'cv-fail',
        runner: async () => ({ exitCode: 1, stderr: 'boom' }),
      }),
    ).rejects.toMatchObject({
      name: 'AppError',
      code: 'TEMPLATE_RENDER_FAILED',
      statusCode: 500,
      retryable: true,
      details: expect.objectContaining({ reason: 'NON_ZERO_EXIT', exitCode: 1 }),
    });
  });

  it('lança TEMPLATE_RENDER_FAILED quando runner sinaliza timeout', async () => {
    const outDir = await makeTmpDir();

    await expect(
      convertDocxToPdf({
        docxBuffer: Buffer.from('fake-docx'),
        outputDir: outDir,
        baseName: 'cv-timeout',
        timeoutMs: 10,
        runner: async () => ({ exitCode: null, timedOut: true, stderr: 'killed' }),
      }),
    ).rejects.toMatchObject({
      name: 'AppError',
      code: 'TEMPLATE_RENDER_FAILED',
      retryable: true,
      details: expect.objectContaining({ reason: 'TIMEOUT', timeoutMs: 10 }),
    });
  });

  it('lança TEMPLATE_RENDER_FAILED quando runner lança exceção', async () => {
    const outDir = await makeTmpDir();

    await expect(
      convertDocxToPdf({
        docxBuffer: Buffer.from('fake-docx'),
        outputDir: outDir,
        baseName: 'cv-exception',
        runner: async () => {
          throw new Error('spawn failed');
        },
      }),
    ).rejects.toMatchObject({
      code: 'TEMPLATE_RENDER_FAILED',
      retryable: true,
      details: expect.objectContaining({ reason: 'RUNNER_EXCEPTION' }),
    });
  });

  it('lança TEMPLATE_RENDER_FAILED quando PDF não é gerado', async () => {
    const outDir = await makeTmpDir();

    await expect(
      convertDocxToPdf({
        docxBuffer: Buffer.from('fake-docx'),
        outputDir: outDir,
        baseName: 'cv-missing',
        runner: async () => ({ exitCode: 0 }),
      }),
    ).rejects.toMatchObject({
      code: 'TEMPLATE_RENDER_FAILED',
      retryable: true,
      details: expect.objectContaining({ reason: 'PDF_NOT_FOUND' }),
    });
  });

  it('rejeita buffer DOCX inválido', async () => {
    const outDir = await makeTmpDir();
    await expect(
      convertDocxToPdf({
        docxBuffer: Buffer.alloc(0),
        outputDir: outDir,
        baseName: 'x',
        runner: async () => ({ exitCode: 0 }),
      }),
    ).rejects.toMatchObject({
      code: 'TEMPLATE_RENDER_FAILED',
      retryable: true,
    });
  });
});
