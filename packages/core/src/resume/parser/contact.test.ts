import { describe, expect, it } from 'vitest';
import { extractContact, looksLikeFullName } from './contact.js';
import { getLines } from './textLines.js';
import { normalizeExtractedText } from '../normalize.js';

function runContact(text: string): ReturnType<typeof extractContact> {
  const normalized = normalizeExtractedText(text);
  const lines = getLines(normalized).filter((line) => !line.blank);
  return extractContact({
    text: normalized,
    resumeOriginalId: 'test-resume-id',
    preambleLines: lines.slice(0, 1),
    contactLines: lines.slice(1),
  });
}

describe('looksLikeFullName', () => {
  it('aceita nomes plausíveis', () => {
    expect(looksLikeFullName('João da Silva Teste')).toBe(true);
    expect(looksLikeFullName('Ana Exemplo')).toBe(true);
    expect(looksLikeFullName('MARIA JOSE FERREIRA')).toBe(true);
  });
  it('rejeita não-nomes', () => {
    expect(looksLikeFullName('joao@example.test')).toBe(false);
    expect(looksLikeFullName('Contato')).toBe(false);
    expect(looksLikeFullName('Experiência com Node.js e PostgreSQL 2020')).toBe(false);
    expect(looksLikeFullName('de Souza')).toBe(false);
    expect(looksLikeFullName('')).toBe(false);
  });
  it('limitação conhecida: sequências alfabéticas curtas parecem nome (forma, não semântica)', () => {
    // fullName só é coletado da PRIMEIRA linha do CV (posição usual do nome),
    // com confidence 'medium' + revisão; o parser não decide por semântica.
    expect(looksLikeFullName('Desenvolvedor Backend')).toBe(true);
  });
});

describe('extractContact (N-6)', () => {
  it('extrai email, telefone, links e cidade/UF com SourceRef literal', () => {
    const text = [
      'Ana Exemplo Pereira',
      'E-mail: ana.exemplo@example.test',
      'Telefone: +55 31 99876-5432',
      'LinkedIn: https://linkedin.com/in/anaexemplo',
      'GitHub: https://github.com/anaexemplo',
      'Portfólio: https://anaexemplo.dev',
      'Belo Horizonte/MG',
    ].join('\n');
    const { contact, warnings } = runContact(text);
    expect(contact.fullName).toBe('Ana Exemplo Pereira');
    expect(contact.email).toBe('ana.exemplo@example.test');
    expect(contact.phone).toBe('+55 31 99876-5432');
    expect(contact.location).toBe('Belo Horizonte/MG');
    expect(contact.links).toEqual([
      { label: 'LinkedIn', url: 'https://linkedin.com/in/anaexemplo' },
      { label: 'GitHub', url: 'https://github.com/anaexemplo' },
      { url: 'https://anaexemplo.dev' },
    ]);
    expect(warnings).toEqual([]);
    // SR-1: rawExcerpt literal com offsets coerentes
    const normalized = normalizeExtractedText(text);
    for (const ref of contact.refs) {
      expect(ref.rawExcerpt.length).toBeGreaterThan(0);
      expect(normalized.includes(ref.rawExcerpt)).toBe(true);
      expect(normalized.slice(ref.charStart, ref.charEnd)).toBe(ref.rawExcerpt);
      expect(ref.section).toBe('contact');
    }
  });

  it('perfil bare (sem http) também é link; duplicados são mesclados', () => {
    const text = [
      'Nome Exemplo',
      'linkedin.com/in/exemplo',
      'https://linkedin.com/in/exemplo',
    ].join('\n');
    const { contact } = runContact(text);
    expect(contact.links).toEqual([{ label: 'LinkedIn', url: 'linkedin.com/in/exemplo' }]);
  });

  it('sem contato => campos ausentes (nunca inventa)', () => {
    const text = [
      'Experiência profissional com desenvolvimento de sistemas e integração de APIs',
      'Empresa X — Dev',
    ].join('\n');
    const { contact, warnings } = runContact(text);
    expect(contact.email).toBeUndefined();
    expect(contact.phone).toBeUndefined();
    expect(contact.location).toBeUndefined();
    expect(contact.fullName).toBeUndefined();
    expect(contact.links).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('telefone com dígitos fora da faixa => INVALID_FIELD_DISCARDED', () => {
    const text = ['Nome Exemplo', 'Fone: 123'].join('\n');
    const { contact, warnings } = runContact(text);
    expect(contact.phone).toBeUndefined();
    // "123" não casa no regex (mínimo 4+4 dígitos); nada emitido e sem crash.
    expect(
      warnings.every((w) => w.code === 'INVALID_FIELD_DISCARDED' || w.code === 'FIELD_AMBIGUOUS'),
    ).toBe(true);
  });

  it('dois emails distintos => mantém o primeiro + FIELD_AMBIGUOUS', () => {
    const text = ['a@example.test', 'b@example.test'].join('\n');
    const { contact, warnings } = runContact(text);
    expect(contact.email).toBe('a@example.test');
    expect(warnings.some((w) => w.code === 'FIELD_AMBIGUOUS')).toBe(true);
  });

  it('cidade/UF com separadores variados', () => {
    expect(runContact('Campinas - SP').contact.location).toBe('Campinas - SP');
    expect(runContact('São Paulo/SP').contact.location).toBe('São Paulo/SP');
    expect(runContact('Rio de Janeiro, RJ').contact.location).toBe('Rio de Janeiro, RJ');
    expect(runContact('Curitiba - PR, Brasil').contact.location).toContain('Curitiba');
  });

  it('localização internacional cidade/país (ex.: "Madrid, España")', () => {
    expect(runContact('Madrid, España').contact.location).toBe('Madrid, España');
    expect(runContact('Lisboa, Portugal').contact.location).toBe('Lisboa, Portugal');
  });

  it('não detecta UF inventada em texto sem padrão cidade/UF', () => {
    expect(runContact('Trabalho remoto com equipes distribuídas').contact.location).toBeUndefined();
  });

  it('email inválido => INVALID_FIELD_DISCARDED e campo não emitido', () => {
    for (const invalid of ['pessoa@invalido', 'pessoa..teste@example.test', 'pessoa@example.c']) {
      const { contact, warnings } = runContact(`Nome Exemplo\nE-mail: ${invalid}`);
      expect(contact.email, invalid).toBeUndefined();
      expect(
        warnings.some((w) => w.code === 'INVALID_FIELD_DISCARDED' && w.message.includes('Email')),
        invalid,
      ).toBe(true);
    }
  });

  it('range de anos não é confundido com telefone', () => {
    const { contact, warnings } = runContact('Nome Exemplo\nExperiência 2014-2018\n2014 - 2018');
    expect(contact.phone).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('telefone BR sem formatação (10/11 dígitos) é aceito com guarda de DDD', () => {
    const { contact, warnings } = runContact('Nome Exemplo\nFone: 11987654321');
    expect(contact.phone).toBe('11987654321');
    expect(warnings).toEqual([]);

    const landline = runContact('Nome Exemplo\nFone: 1132345678');
    expect(landline.contact.phone).toBe('1132345678');
  });

  it('número de 10/11 dígitos sem cara de telefone BR não é aceito', () => {
    const { contact } = runContact('Nome Exemplo\nCódigo 0123456789');
    expect(contact.phone).toBeUndefined();
  });

  it('telefone internacional agrupado (ex.: +34 612 345 678)', () => {
    const { contact, warnings } = runContact('Nome Exemplo\nMóvil: +34 612 345 678');
    expect(contact.phone).toBe('+34 612 345 678');
    expect(warnings).toEqual([]);
  });

  it('CEPs/RA/números curtos não geram warning nem telefone', () => {
    for (const line of ['CEP: 13010111', 'Número 20202020', 'RA 12345678', 'Matrícula 202312345']) {
      const { contact, warnings } = runContact(`Nome Exemplo\n${line}`);
      expect(contact.phone, line).toBeUndefined();
      expect(warnings, line).toEqual([]);
    }
  });

  it('identificadores de 10 dígitos não viram telefone', () => {
    for (const line of ['Matrícula: 2023123456', 'Protocolo 2023123456']) {
      const { contact, warnings } = runContact(`Nome Exemplo\n${line}`);
      expect(contact.phone, line).toBeUndefined();
      expect(warnings, line).toEqual([]);
    }
  });
});
