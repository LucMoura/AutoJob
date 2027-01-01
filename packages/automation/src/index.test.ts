import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_PACKAGE,
  canonicalizeUrl,
  computeContentFingerprint,
  computeFingerprint,
  hasAdapters,
  normalizeText,
  normalizeWhitespace,
  sha256Hex,
  stripAccents,
} from './index.js';

describe('@autojob/automation (smoke)', () => {
  it('expõe identidade do pacote e disponibilidade de adapters', () => {
    expect(AUTOMATION_PACKAGE).toBe('autojob:automation');
    expect(hasAdapters()).toBe(true);
  });
});

describe('normalizeWhitespace', () => {
  it('colapsa espaços/quebras e faz trim', () => {
    expect(normalizeWhitespace('  Olá \n  mundo\t\t!  ')).toBe('Olá mundo !');
  });
});

describe('stripAccents', () => {
  it('remove diacríticos de forma determinística', () => {
    expect(stripAccents('São Paulo - Desenvolvedor Júnior')).toBe(
      'Sao Paulo - Desenvolvedor Junior',
    );
  });
});

describe('normalizeText', () => {
  it('remove HTML, decodifica entidades e colapsa whitespace (puro/determinístico)', () => {
    const html =
      '<div><h1>Vaga&nbsp;Dev</h1><p>Descrição com <strong>HTML</strong> &amp; entidades.</p><br/>Linha 2</div>';
    const out = normalizeText(html);
    expect(out).toBe('Vaga Dev Descrição com HTML & entidades. Linha 2');
    // puro: mesma entrada => mesma saída
    expect(normalizeText(html)).toBe(out);
  });

  it('retorna string vazia para input só com tags/espaços', () => {
    expect(normalizeText(' <p>   </p> ')).toBe('');
  });
});

describe('canonicalizeUrl (SPEC §5.1)', () => {
  it('normaliza scheme/host, remove fragmento, tracking params e trailing slash', () => {
    const raw =
      'HTTPS://WWW.Example.COM/jobs/123/?utm_source=linkedin&gclid=abc&id=123&ref=home#apply';
    expect(canonicalizeUrl(raw)).toBe('https://www.example.com/jobs/123?id=123');
  });

  it('remove porta default e ordena params restantes por chave', () => {
    const raw = 'https://example.com:443/vaga?b=2&a=1&utm_medium=email';
    expect(canonicalizeUrl(raw)).toBe('https://example.com/vaga?a=1&b=2');
  });

  it('preserva path "/" e não remove barra única', () => {
    expect(canonicalizeUrl('https://example.com/?fbclid=x')).toBe('https://example.com/');
  });

  it('remove params extras declarados pelo adaptador (case-insensitive)', () => {
    const raw = 'https://boards.example.com/job/42?Source=site&jobId=42&igshid=z';
    expect(canonicalizeUrl(raw, { stripParams: ['jobId'] })).toBe(
      'https://boards.example.com/job/42',
    );
  });

  it('é determinístico (JS-1): mesma entrada => mesma saída', () => {
    const raw = 'https://ACME.com/jobs/99/?utm_campaign=x&k=1&k=2#sec';
    const a = canonicalizeUrl(raw);
    const b = canonicalizeUrl(raw);
    expect(a).toBe(b);
    expect(a).toBe('https://acme.com/jobs/99?k=1&k=2');
  });
});

describe('computeFingerprint (SPEC §5.2)', () => {
  it('gera sha256 hex estável a partir de sourceId + urlCanonical', () => {
    const fp = computeFingerprint('gupy', 'https://acme.gupy.io/jobs/123');
    expect(fp).toMatch(/^[a-f0-9]{64}$/);
    expect(computeFingerprint('gupy', 'https://acme.gupy.io/jobs/123')).toBe(fp);
  });

  it('muda quando source ou url mudam', () => {
    const a = computeFingerprint('gupy', 'https://acme.gupy.io/jobs/123');
    const b = computeFingerprint('lever', 'https://acme.gupy.io/jobs/123');
    const c = computeFingerprint('gupy', 'https://acme.gupy.io/jobs/124');
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it('segue a fórmula sha256("url|" + sourceId + "|" + urlCanonical)', () => {
    const expected = sha256Hex('url|gupy|https://acme.gupy.io/jobs/123');
    expect(computeFingerprint('gupy', 'https://acme.gupy.io/jobs/123')).toBe(expected);
  });
});

describe('computeContentFingerprint (SPEC §5.3)', () => {
  it('é estável e normaliza acentos/case/whitespace', () => {
    const a = computeContentFingerprint({
      title: '  Desenvolvedor   Júnior  ',
      company: 'São Paulo Tech',
      postedAt: '2026-12-28T14:03:11Z',
    });
    const b = computeContentFingerprint({
      title: 'desenvolvedor junior',
      company: 'sao paulo tech',
      postedAt: '2026-12-28',
    });
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(a).toBe(b);
  });

  it('usa string vazia quando postedAt ausente', () => {
    const fp = computeContentFingerprint({ title: 'Dev', company: 'ACME' });
    const expected = sha256Hex('content|dev|acme|');
    expect(fp).toBe(expected);
  });

  it('distingue vagas diferentes', () => {
    const a = computeContentFingerprint({ title: 'Dev', company: 'ACME', postedAt: '2026-01-01' });
    const b = computeContentFingerprint({ title: 'Dev', company: 'ACME', postedAt: '2026-01-02' });
    expect(a).not.toBe(b);
  });

  it('é puro/determinístico (JS-1)', () => {
    const input = {
      title: 'Engenheira de Dados',
      company: 'Café SA',
      postedAt: '2026-05-10T00:00:00Z',
    };
    expect(computeContentFingerprint(input)).toBe(computeContentFingerprint({ ...input }));
  });
});
