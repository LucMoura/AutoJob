import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractDocxText } from './extractDocx.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(here, '__fixtures__', 'sample-resume.docx');

describe('extractDocxText', () => {
  it('extrai texto normalizado e linhas de DOCX (path)', async () => {
    const result = await extractDocxText(fixturePath);

    expect(result.kind).toBe('docx');
    expect(result.text).toContain('Jane Doe');
    expect(result.text).toContain('Software Engineer');
    expect(result.text).toContain('jane.doe@example.com');
    expect(result.text).toContain('TypeScript, Node.js, SQL');
    expect(result.text).toContain('Acme Corp - Developer - 2020 to 2023');
    expect(result.lines).toEqual([
      'Jane Doe',
      'Software Engineer',
      'Email: jane.doe@example.com',
      'Skills',
      'TypeScript, Node.js, SQL',
      'Experience',
      'Acme Corp - Developer - 2020 to 2023',
      '- Built APIs and services.',
    ]);
    expect(result.paragraphs.length).toBeGreaterThan(0);
    expect(result.warnings).toEqual([]);
  });

  it('aceita Buffer/Uint8Array', async () => {
    const bytes = await readFile(fixturePath);
    const result = await extractDocxText(bytes);

    expect(result.kind).toBe('docx');
    expect(result.lines).toContain('Jane Doe');
  });

  it('aceita ArrayBuffer', async () => {
    const bytes = await readFile(fixturePath);
    const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const result = await extractDocxText(arrayBuffer);

    expect(result.text).toContain('Built APIs and services.');
  });

  it('falha com mensagem clara para arquivo vazio', async () => {
    await expect(extractDocxText(new Uint8Array())).rejects.toThrow(
      'DOCX inválido: arquivo vazio.',
    );
  });

  it('falha com mensagem clara para entrada inválida', async () => {
    // @ts-expect-error - validação runtime
    await expect(extractDocxText({})).rejects.toThrow('Entrada de DOCX inválida');
  });

  it('falha com mensagem clara para DOCX corrompido', async () => {
    const garbage = new Uint8Array([1, 2, 3, 4, 5]);
    await expect(extractDocxText(garbage)).rejects.toThrow(/Falha ao abrir DOCX:/);
  });
});
