import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractPdfText } from './extractPdf.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(here, '__fixtures__', 'sample-resume.pdf');
const configuredRealPdf = process.env.AUTOJOB_LOCAL_RESUME_PDF;
const realPdfPath = configuredRealPdf ? path.resolve(configuredRealPdf) : null;
const hasRealPdf = realPdfPath !== null && existsSync(realPdfPath);

describe('extractPdfText', () => {
  it('extrai texto normalizado e metadados básicos de PDF (path)', async () => {
    const result = await extractPdfText(fixturePath);

    expect(result.kind).toBe('pdf');
    expect(result.pageCount).toBe(2);
    expect(result.pages).toHaveLength(2);
    expect(result.pages[0]?.pageNumber).toBe(1);
    expect(result.pages[1]?.pageNumber).toBe(2);
    expect(result.text).toContain('Jane Doe');
    expect(result.text).toContain('Software Engineer');
    expect(result.text).toContain('jane.doe@example.com');
    expect(result.text).toContain('Acme Corp - Developer - 2020 to 2023');
    expect(result.pages[0]?.lines).toContain('Jane Doe');
    expect(result.warnings).toEqual([]);
    // Metadados são opcionais; o importante é o campo existir.
    expect(result.metadata).toBeTypeOf('object');
  });

  it('aceita Uint8Array (buffer)', async () => {
    const bytes = await readFile(fixturePath);
    const result = await extractPdfText(
      new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    );

    expect(result.pageCount).toBe(2);
    expect(result.text).toContain('Jane Doe');
  });

  it('aceita ArrayBuffer', async () => {
    const bytes = await readFile(fixturePath);
    const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const result = await extractPdfText(arrayBuffer);

    expect(result.pageCount).toBe(2);
    expect(result.text).toContain('TypeScript, Node.js, SQL');
  });

  it('falha com mensagem clara para arquivo vazio', async () => {
    await expect(extractPdfText(new Uint8Array())).rejects.toThrow('PDF inválido: arquivo vazio.');
  });

  it('falha com mensagem clara para entrada inválida', async () => {
    // @ts-expect-error - validação runtime
    await expect(extractPdfText(123)).rejects.toThrow('Entrada de PDF inválida');
  });

  it('falha com mensagem clara para PDF corrompido', async () => {
    const garbage = new TextEncoder().encode('not a pdf');
    await expect(extractPdfText(garbage)).rejects.toThrow(/Falha ao abrir PDF:/);
  });

  it('respeita limite de páginas (maxPdfPages)', async () => {
    await expect(extractPdfText(fixturePath, { maxPdfPages: 1 })).rejects.toThrow(
      'PDF excede o limite de páginas suportado (2 > 1).',
    );
  });

  it('rejeita maxPdfPages inválido', async () => {
    await expect(extractPdfText(fixturePath, { maxPdfPages: 0 })).rejects.toThrow(
      'Opção maxPdfPages inválida',
    );
  });

  const realPdfIt = hasRealPdf ? it : it.skip;
  realPdfIt(
    'extração manual/local de PDF real via AUTOJOB_LOCAL_RESUME_PDF (sem vazar conteúdo)',
    async () => {
      if (!realPdfPath) throw new Error('AUTOJOB_LOCAL_RESUME_PDF não configurado');
      // Teste estrutural apenas: não imprime nem asserta conteúdo pessoal.
      const result = await extractPdfText(realPdfPath);
      expect(result.kind).toBe('pdf');
      expect(result.pageCount).toBeGreaterThan(0);
      expect(result.text.length).toBeGreaterThan(0);
      expect(result.pages.length).toBe(result.pageCount);
      // Garantia: warnings é array (pode conter avisos legítimos).
      expect(Array.isArray(result.warnings)).toBe(true);
    },
  );
});
