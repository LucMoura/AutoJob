import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { normalizeExtractedText, splitNonEmptyLines } from './normalize.js';
import type {
  ExtractionOptions,
  PdfExtractionMetadata,
  PdfExtractionResult,
  PdfPageExtraction,
  ResumeFileInput,
} from './types.js';

const DEFAULT_MAX_PDF_PAGES = 200;

type PdfDocumentInitParameters = Parameters<typeof pdfjs.getDocument>[0];
type PdfLoadingTask = ReturnType<typeof pdfjs.getDocument>;
type PdfDocument = Awaited<PdfLoadingTask['promise']>;

interface PdfTextItem {
  str: string;
  transform?: number[];
  width?: number;
  hasEOL?: boolean;
}

interface PdfTextMarkedContent {
  type: string;
}

type PdfTextContentItem = PdfTextItem | PdfTextMarkedContent;

function isTextItem(item: PdfTextContentItem): item is PdfTextItem {
  return typeof (item as PdfTextItem).str === 'string';
}

async function toUint8Array(input: ResumeFileInput): Promise<Uint8Array> {
  if (typeof input === 'string') {
    const resolved = path.resolve(input);
    const buffer = await readFile(resolved);
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  throw new Error('Entrada de PDF inválida: esperado caminho (string), Uint8Array ou ArrayBuffer.');
}

function stripControlChars(value: string): string {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (!(code <= 0x1f || code === 0x7f)) result += value[i];
  }
  return result;
}

function normalizeMetadataValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = stripControlChars(value).trim();
  return normalized.length > 0 ? normalized : undefined;
}

/**
 * Agrupa itens de texto em linhas usando a coordenada Y.
 * Tolerância pequena para lidar com variações de baseline.
 */
function groupItemsIntoLines(items: PdfTextItem[]): string[] {
  const positioned = items
    .map((item) => {
      const transform = Array.isArray(item.transform) ? item.transform : [];
      const x = typeof transform[4] === 'number' ? transform[4] : 0;
      const y = typeof transform[5] === 'number' ? transform[5] : 0;
      const str = typeof item.str === 'string' ? item.str.replace(/\u00A0/g, ' ') : '';
      return { str, x, y, hasEOL: item.hasEOL === true };
    })
    .filter((item) => item.str.length > 0);

  if (positioned.length === 0) return [];

  // Ordena por Y desc (topo->baixo), depois X asc.
  positioned.sort((a, b) => {
    const yDiff = b.y - a.y;
    if (Math.abs(yDiff) > 2) return yDiff;
    return a.x - b.x;
  });

  type LineBucket = { y: number; items: { x: number; str: string; hasEOL: boolean }[] };
  const lines: LineBucket[] = [];
  const yTolerance = 2.5;

  for (const item of positioned) {
    const current = lines[lines.length - 1];
    if (!current || Math.abs(current.y - item.y) > yTolerance) {
      lines.push({ y: item.y, items: [{ x: item.x, str: item.str, hasEOL: item.hasEOL }] });
    } else {
      current.items.push({ x: item.x, str: item.str, hasEOL: item.hasEOL });
    }
  }

  return lines
    .map((line) => {
      line.items.sort((a, b) => a.x - b.x);
      let text = '';
      for (let i = 0; i < line.items.length; i++) {
        const part = line.items[i];
        if (!part) continue;
        const chunk = part.str;
        if (!chunk) continue;
        if (text.length === 0) {
          text = chunk;
        } else {
          // Evita duplicar espaço quando o próprio chunk já traz.
          const needsSpace = !/\s$/.test(text) && !/^\s/.test(chunk);
          text += (needsSpace ? ' ' : '') + chunk;
        }
        if (part.hasEOL && i < line.items.length - 1) {
          text += '\n';
        }
      }
      return text;
    })
    .flatMap((line) => line.split('\n'))
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0);
}

async function extractPageText(
  doc: PdfDocument,
  pageNumber: number,
): Promise<{ lines: string[]; warning?: string }> {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent({
    includeMarkedContent: false,
    disableNormalization: false,
  });

  const rawItems = Array.isArray(content.items) ? (content.items as PdfTextContentItem[]) : [];
  const textItems = rawItems.filter(isTextItem);
  const lines = groupItemsIntoLines(textItems);

  if (typeof page.cleanup === 'function') {
    page.cleanup();
  }

  if (lines.length === 0) {
    return {
      lines: [],
      warning: `Página ${pageNumber} sem texto extraível (pode ser imagem/scan).`,
    };
  }

  return { lines };
}

export async function extractPdfText(
  input: ResumeFileInput,
  options: ExtractionOptions = {},
): Promise<PdfExtractionResult> {
  const data = await toUint8Array(input);
  if (data.byteLength === 0) {
    throw new Error('PDF inválido: arquivo vazio.');
  }

  const maxPages = options.maxPdfPages ?? DEFAULT_MAX_PDF_PAGES;
  if (!Number.isInteger(maxPages) || maxPages <= 0) {
    throw new Error('Opção maxPdfPages inválida: deve ser um inteiro positivo.');
  }

  // disableWorker é aceito em runtime pelo build legacy/node, mas não consta nos tipos.
  const pdfOptions = {
    data,
    isEvalSupported: false,
    useSystemFonts: true,
    disableWorker: true,
  } as PdfDocumentInitParameters & { disableWorker: boolean };
  const loadingTask: PdfLoadingTask = pdfjs.getDocument(pdfOptions);

  let doc: PdfDocument;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'erro desconhecido';
    throw new Error(`Falha ao abrir PDF: ${message}`);
  }

  try {
    const pageCount = typeof doc.numPages === 'number' ? doc.numPages : 0;
    if (pageCount <= 0) {
      throw new Error('PDF inválido: documento sem páginas.');
    }
    if (pageCount > maxPages) {
      throw new Error(`PDF excede o limite de páginas suportado (${pageCount} > ${maxPages}).`);
    }

    const warnings: string[] = [];
    const pages: PdfPageExtraction[] = [];

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const { lines, warning } = await extractPageText(doc, pageNumber);
      if (warning) warnings.push(warning);
      const pageText = normalizeExtractedText(lines.join('\n'));
      pages.push({
        pageNumber,
        text: pageText,
        lines: splitNonEmptyLines(pageText),
      });
    }

    const text = normalizeExtractedText(
      pages
        .map((p) => p.text)
        .filter(Boolean)
        .join('\n\n'),
    );

    if (!text) {
      warnings.push('Nenhum texto extraível foi encontrado no PDF.');
    }

    const metadata: PdfExtractionMetadata = {};
    try {
      const meta = await doc.getMetadata();
      const info = (meta?.info ?? {}) as Record<string, unknown>;
      const title = normalizeMetadataValue(info['Title']);
      const author = normalizeMetadataValue(info['Author']);
      if (title) metadata.title = title;
      if (author) metadata.author = author;
    } catch {
      warnings.push('Não foi possível ler metadados do PDF.');
    }

    return {
      kind: 'pdf',
      text,
      pages,
      pageCount,
      warnings,
      metadata,
    };
  } finally {
    try {
      // Compatibilidade entre versões do pdfjs: versões antigas expõem destroy()
      // no documento; na atual o destroy fica na loadingTask.
      const docWithDestroy = doc as PdfDocument & { destroy?: () => Promise<void> };
      if (typeof docWithDestroy.destroy === 'function') {
        await docWithDestroy.destroy();
      }
    } catch {
      // cleanup best-effort; não mascarar erro original
    }
    try {
      if (loadingTask && typeof loadingTask.destroy === 'function') {
        await loadingTask.destroy();
      }
    } catch {
      // cleanup best-effort
    }
  }
}
