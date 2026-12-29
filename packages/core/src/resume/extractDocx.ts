import { readFile } from 'node:fs/promises';
import path from 'node:path';
import mammoth from 'mammoth';
import { normalizeExtractedText, splitNonEmptyLines, splitParagraphs } from './normalize.js';
import type { DocxExtractionResult, ResumeFileInput } from './types.js';

async function toBuffer(input: ResumeFileInput): Promise<Buffer> {
  if (typeof input === 'string') {
    const resolved = path.resolve(input);
    return readFile(resolved);
  }
  if (input instanceof Uint8Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) {
    return Buffer.from(input);
  }
  throw new Error(
    'Entrada de DOCX inválida: esperado caminho (string), Uint8Array ou ArrayBuffer.',
  );
}

function formatMammothMessage(message: unknown): string | null {
  if (!message || typeof message !== 'object') return null;
  const record = message as Record<string, unknown>;
  const type = typeof record['type'] === 'string' ? record['type'] : 'warning';
  const text = typeof record['message'] === 'string' ? record['message'].trim() : '';
  if (!text) return null;
  return `[${type}] ${text}`;
}

export async function extractDocxText(input: ResumeFileInput): Promise<DocxExtractionResult> {
  const buffer = await toBuffer(input);
  if (buffer.byteLength === 0) {
    throw new Error('DOCX inválido: arquivo vazio.');
  }

  let result: { value: string; messages: unknown[] };
  try {
    result = await mammoth.extractRawText({ buffer });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'erro desconhecido';
    throw new Error(`Falha ao abrir DOCX: ${message}`);
  }

  const warnings: string[] = [];
  const messages = Array.isArray(result.messages) ? result.messages : [];
  for (const msg of messages) {
    const formatted = formatMammothMessage(msg);
    if (formatted) warnings.push(formatted);
  }

  const text = normalizeExtractedText(result.value ?? '');
  const lines = splitNonEmptyLines(text);
  const paragraphs = splitParagraphs(text);

  if (!text) {
    warnings.push('Nenhum texto extraível foi encontrado no DOCX.');
  }

  return {
    kind: 'docx',
    text,
    lines,
    paragraphs,
    warnings,
  };
}
