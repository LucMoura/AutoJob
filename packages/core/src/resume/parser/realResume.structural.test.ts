/**
 * Teste estrutural OPCIONAL com um CV real local (não versionado).
 *
 * - Skip automático quando a env `AUTOJOB_LOCAL_RESUME_PDF` não está definida
 *   ou o arquivo não existe.
 * - NÃO imprime nem asserta conteúdo pessoal: apenas métricas/estrutura.
 * - O PDF não é copiado/commitado; o caminho vem do ambiente.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { extractPdfText } from '../extractPdf.js';
import { normalizeExtractedText } from '../normalize.js';
import { parseResume } from './parseResume.js';
import type { ParsedResume, SourceRef } from './types.js';

const configuredPdf = process.env.AUTOJOB_LOCAL_RESUME_PDF;
const realPdfPath = configuredPdf ? path.resolve(configuredPdf) : null;
const hasRealPdf = realPdfPath !== null && existsSync(realPdfPath);

function collectRefs(parsed: ParsedResume): SourceRef[] {
  const refs: SourceRef[] = [...parsed.contact.refs];
  if (parsed.summary) refs.push(parsed.summary.ref);
  for (const item of [
    ...parsed.skills,
    ...parsed.experiences,
    ...parsed.educations,
    ...parsed.certifications,
    ...parsed.languages,
    ...parsed.projects,
  ]) {
    refs.push(...item.refs);
  }
  return refs;
}

describe.skipIf(!hasRealPdf)('parseResume — CV real (estrutural, sem vazar conteúdo)', () => {
  it('produz ParsedResume estruturalmente válido com SR-1', async () => {
    if (!realPdfPath) throw new Error('AUTOJOB_LOCAL_RESUME_PDF não configurado');
    const extraction = await extractPdfText(realPdfPath);
    const parsed = parseResume({
      text: extraction.text,
      resumeOriginalId: 'local-structural-test',
      sourceFile: {
        path: 'local/real-resume.pdf',
        hash: 'local-test',
        mimeType: 'application/pdf',
        sizeBytes: 0,
      },
      pageCount: extraction.pageCount,
    });

    expect(parsed.schemaVersion).toBe('1.1.0');
    expect(['pt-BR', 'en', 'es', 'unknown']).toContain(parsed.language);
    expect(parsed.stats.wordCount).toBeGreaterThan(0);
    expect(parsed.stats.sectionCount).toBeGreaterThan(0);

    // SR-1: todos os refs são literais no texto normalizado usado pelo parser.
    const parserText = normalizeExtractedText(extraction.text);
    const refs = collectRefs(parsed);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref.rawExcerpt.trim().length).toBeGreaterThan(0);
      expect(parserText.includes(ref.rawExcerpt)).toBe(true);
      if (ref.charStart !== undefined && ref.charEnd !== undefined) {
        expect(parserText.slice(ref.charStart, ref.charEnd)).toBe(ref.rawExcerpt);
      }
    }

    // B4: seções principais do CV profissional precisam ser reconhecidas.
    expect(parsed.experiences.length).toBeGreaterThanOrEqual(1);
    expect(parsed.educations.length).toBeGreaterThanOrEqual(1);
    expect(parsed.skills.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(parsed.warnings)).toBe(true);
    expect(typeof parsed.needsReview).toBe('boolean');
  }, 30_000);
});
