import { describe, expect, it } from 'vitest';
import { findDateRange, parseSingleDate, stripDateRange, compareByStartDateDesc } from './dates.js';

describe('parseSingleDate (N-1)', () => {
  it('ANO isolado => precision year, sem inventar mês/dia', () => {
    const result = parseSingleDate('2020');
    expect(result.date).toEqual({ year: 2020, precision: 'year', raw: '2020' });
    expect(result.date?.month).toBeUndefined();
    expect(result.date?.day).toBeUndefined();
  });

  it('MM/AAAA e MM-AAAA => precision month', () => {
    expect(parseSingleDate('03/2024').date).toEqual({
      year: 2024,
      month: 3,
      precision: 'month',
      raw: '03/2024',
    });
    expect(parseSingleDate('12-2023').date?.month).toBe(12);
  });

  it('AAAA.MM (período acadêmico) => precision month', () => {
    expect(parseSingleDate('2024.2').date).toEqual({
      year: 2024,
      month: 2,
      precision: 'month',
      raw: '2024.2',
    });
  });

  it('mês por extenso/abreviado PT e EN', () => {
    expect(parseSingleDate('jan 2023').date).toMatchObject({
      year: 2023,
      month: 1,
      precision: 'month',
    });
    expect(parseSingleDate('mar/2021').date).toMatchObject({ year: 2021, month: 3 });
    expect(parseSingleDate('janeiro de 2024').date).toMatchObject({ year: 2024, month: 1 });
    expect(parseSingleDate('dez 2024').date).toMatchObject({ year: 2024, month: 12 });
    expect(parseSingleDate('Feb 2022').date).toMatchObject({ year: 2022, month: 2 });
    expect(parseSingleDate('september 2019').date).toMatchObject({ year: 2019, month: 9 });
  });

  it('DD/MM/AAAA => precision day; MM/DD quando mês > 12 no primeiro componente', () => {
    expect(parseSingleDate('15/03/2024').date).toEqual({
      year: 2024,
      month: 3,
      day: 15,
      precision: 'day',
      raw: '15/03/2024',
    });
    expect(parseSingleDate('15-03-2024').date).toEqual({
      year: 2024,
      month: 3,
      day: 15,
      precision: 'day',
      raw: '15-03-2024',
    });
    expect(parseSingleDate('03/25/2024').date).toMatchObject({ year: 2024, month: 3, day: 25 });
  });

  it('meses ES (marzo, noviembre, setiembre, dic)', () => {
    expect(parseSingleDate('marzo 2024').date).toMatchObject({ year: 2024, month: 3 });
    expect(parseSingleDate('noviembre 2023').date).toMatchObject({ year: 2023, month: 11 });
    expect(parseSingleDate('setiembre 2022').date).toMatchObject({ year: 2022, month: 9 });
    expect(parseSingleDate('septiembre de 2021').date).toMatchObject({ year: 2021, month: 9 });
    expect(parseSingleDate('dic 2020').date).toMatchObject({ year: 2020, month: 12 });
  });

  it('datas ISO inválidas não emitem PartialDate (ambíguas)', () => {
    for (const invalid of ['2024-13-45', '2024-00-10', '2024-02-30', '2024-04-31', '2024-00']) {
      const result = parseSingleDate(invalid);
      expect(result.date, invalid).toBeUndefined();
      expect(result.ambiguous, invalid).toBe(true);
    }
    expect(parseSingleDate('2024-02-29').date).toMatchObject({
      year: 2024,
      month: 2,
      day: 29,
      precision: 'day',
    });
  });

  it('ISO AAAA-MM-DD', () => {
    expect(parseSingleDate('2024-03-15').date).toEqual({
      year: 2024,
      month: 3,
      day: 15,
      precision: 'day',
      raw: '2024-03-15',
    });
  });

  it('numérico sem ano => ambíguo (nunca emitido)', () => {
    const result = parseSingleDate('03/04');
    expect(result.date).toBeUndefined();
    expect(result.ambiguous).toBe(true);
  });

  it('ano fora de faixa / texto não-data => nada', () => {
    expect(parseSingleDate('1800').date).toBeUndefined();
    expect(parseSingleDate('Projetos').date).toBeUndefined();
    expect(parseSingleDate('abc').ambiguous).toBeUndefined();
  });
});

describe('findDateRange', () => {
  it('range "jan 2023 - dez 2024"', () => {
    const range = findDateRange('jan 2023 - dez 2024');
    expect(range?.startDate).toMatchObject({ year: 2023, month: 1 });
    expect(range?.endDate).toMatchObject({ year: 2024, month: 12 });
    expect(range?.isCurrent).toBe(false);
    expect(range?.raw).toBe('jan 2023 - dez 2024');
  });

  it('range "2024.2 – Em andamento" => isCurrent, sem endDate', () => {
    const range = findDateRange('2024.2 – Em andamento');
    expect(range?.startDate).toMatchObject({ year: 2024, month: 2 });
    expect(range?.endDate).toBeUndefined();
    expect(range?.isCurrent).toBe(true);
  });

  it('"2020 to 2023" e "mar/2021 a atual"', () => {
    expect(findDateRange('2020 to 2023')).toMatchObject({
      startDate: { year: 2020, precision: 'year', raw: '2020' },
      endDate: { year: 2023, precision: 'year', raw: '2023' },
    });
    const range = findDateRange('mar/2021 a atual');
    expect(range?.startDate).toMatchObject({ year: 2021, month: 3 });
    expect(range?.isCurrent).toBe(true);
  });

  it('"até o momento"/"present" => isCurrent', () => {
    expect(findDateRange('fev 2021 – até o momento')?.isCurrent).toBe(true);
    expect(findDateRange('mar 2020 - present')?.isCurrent).toBe(true);
    expect(findDateRange('mar/2021 até o momento')?.isCurrent).toBe(true);
  });

  it('range join e "atual" em formas PT/ES ("até", "atualidade", "hasta")', () => {
    expect(findDateRange('jan 2023 até dez 2024')).toMatchObject({
      startDate: { year: 2023, month: 1, precision: 'month' },
      endDate: { year: 2024, month: 12, precision: 'month' },
      isCurrent: false,
    });
    expect(findDateRange('2020 até 2023')).toMatchObject({
      startDate: { year: 2020, precision: 'year' },
      endDate: { year: 2023, precision: 'year' },
    });
    expect(findDateRange('enero 2019 hasta diciembre 2020')).toMatchObject({
      startDate: { year: 2019, month: 1 },
      endDate: { year: 2020, month: 12 },
      isCurrent: false,
    });
    expect(findDateRange('marzo 2021 - actualidad')).toMatchObject({
      startDate: { year: 2021, month: 3 },
      isCurrent: true,
    });
  });

  it('frases atuais ES: hasta la actualidad / hasta hoy / a la actualidad', () => {
    for (const line of [
      'marzo 2021 hasta la actualidad',
      'marzo 2021 hasta hoy',
      'marzo 2021 a la actualidad',
    ]) {
      const range = findDateRange(line);
      expect(range?.startDate, line).toMatchObject({
        year: 2021,
        month: 3,
        precision: 'month',
      });
      expect(range?.endDate, line).toBeUndefined();
      expect(range?.isCurrent, line).toBe(true);
    }
  });

  it('"2021 até atual/hoje/o momento", "atualmente" e "em andamento" => isCurrent', () => {
    for (const line of [
      '2021 até atual',
      '2021 até hoje',
      '2021 até o momento',
      '2021 atualmente',
      '2021 em andamento',
    ]) {
      const range = findDateRange(line);
      expect(range?.startDate, line).toMatchObject({ year: 2021 });
      expect(range?.endDate, line).toBeUndefined();
      expect(range?.isCurrent, line).toBe(true);
    }
  });

  it('data isolada vira startDate (sem inventar fim)', () => {
    const range = findDateRange('Projeto X 2022');
    expect(range?.startDate).toMatchObject({ year: 2022 });
    expect(range?.endDate).toBeUndefined();
    expect(range?.isCurrent).toBe(false);
  });

  it('palavra não-mês antes de ano não consome o token (ex.: "Developer - 2020")', () => {
    const range = findDateRange('Acme Corp - Developer - 2020 to 2023');
    expect(range?.startDate).toMatchObject({ year: 2020 });
    expect(range?.endDate).toMatchObject({ year: 2023 });
  });

  it('"03/04" sem ano => DATE_AMBIGUOUS (token ambíguo, sem data)', () => {
    const range = findDateRange('03/04');
    expect(range?.startDate).toBeUndefined();
    expect(range?.ambiguousTokens).toEqual(['03/04']);
  });

  it('linha sem data => null', () => {
    expect(findDateRange('Desenvolvimento de APIs REST')).toBeNull();
  });

  it('datas ISO inválidas viram tokens ambíguos (sem startDate)', () => {
    const invalid = findDateRange('2024-13-45');
    expect(invalid?.startDate).toBeUndefined();
    expect(invalid?.endDate).toBeUndefined();
    expect(invalid?.ambiguousTokens).toEqual(['2024-13-45']);
    const invalidMonth = findDateRange('2024-00-10');
    expect(invalidMonth?.startDate).toBeUndefined();
    expect(invalidMonth?.ambiguousTokens).toEqual(['2024-00-10']);
  });
});

describe('stripDateRange', () => {
  it('remove o período preservando o resto literal', () => {
    const line = 'TechExample Ltda — Desenvolvedor Backend - jan 2021 – atual';
    const range = findDateRange(line);
    expect(stripDateRange(line, range)).toBe('TechExample Ltda — Desenvolvedor Backend');
  });

  it('remove token ambíguo também', () => {
    const range = findDateRange('03/04');
    expect(stripDateRange('03/04', range)).toBe('');
  });

  it('consome conectores iniciais e parênteses ao redor do range', () => {
    const cases: Array<[string, string]> = [
      ['Cargo de 2020 - 2022', 'Cargo'],
      ['Cargo desde 2020 até 2022', 'Cargo'],
      ['from 2020 to 2022', ''],
      ['de 2020 a 2022', ''],
      ['Cargo (2020 - 2022)', 'Cargo'],
      ['Cargo (de 2020 até 2022)', 'Cargo'],
      ['Cargo ( 2020 - 2022 )', 'Cargo'],
      ['Cargo — de 2020 a 2022', 'Cargo'],
    ];
    for (const [input, expected] of cases) {
      expect(stripDateRange(input, findDateRange(input)), input).toBe(expected);
    }
  });
});

describe('compareByStartDateDesc (N-4)', () => {
  it('mais recente primeiro; ausentes por último', () => {
    const items = [
      { startDate: undefined },
      { startDate: { year: 2020, precision: 'year' as const, raw: '2020' } },
      { startDate: { year: 2023, month: 5, precision: 'month' as const, raw: '05/2023' } },
    ];
    const sorted = [...items].sort(compareByStartDateDesc);
    expect(sorted[0]?.startDate?.year).toBe(2023);
    expect(sorted[1]?.startDate?.year).toBe(2020);
    expect(sorted[2]?.startDate).toBeUndefined();
  });
});
