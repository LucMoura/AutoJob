import { AppError, ErrorCode, type PartialDate } from '@autojob/shared';

export function daysInMonthUtc(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12) return false;
  const dim = daysInMonthUtc(year, month);
  return day >= 1 && day <= dim;
}

export function validatePartialDateCalendar(date: PartialDate): boolean {
  const { year, month, day, precision } = date;
  if (!Number.isInteger(year) || year < 1900) return false;
  if (precision === 'year') {
    return month === undefined && day === undefined;
  }
  if (precision === 'month') {
    if (month === undefined || day !== undefined) return false;
    return month >= 1 && month <= 12;
  }
  // day
  if (month === undefined || day === undefined) return false;
  return isValidCalendarDate(year, month, day);
}

export function toUtcInstant(date: PartialDate): Date {
  const month = date.month ?? 1;
  const day = date.day ?? 1;
  return new Date(Date.UTC(date.year, month - 1, day, 0, 0, 0, 0));
}

export function comparePartialDates(a: PartialDate, b: PartialDate): number {
  return toUtcInstant(a).getTime() - toUtcInstant(b).getTime();
}

export function ensureEndNotBeforeStart(
  start: PartialDate | undefined,
  end: PartialDate | undefined,
  path: string,
): void {
  if (start && end) {
    if (comparePartialDates(end, start) < 0) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Data final anterior à data inicial',
        statusCode: 400,
        retryable: false,
        details: { issues: [{ path, code: 'custom', message: 'endDate must be >= startDate' }] },
      });
    }
  }
}

export function partialDateFromDb(
  date: Date | null | undefined,
  precision: 'day' | 'month' | 'year' | null | undefined,
): PartialDate | undefined {
  if (!date || !precision) return undefined;
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  if (precision === 'day')
    return {
      year,
      month,
      day,
      precision,
      raw: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    };
  if (precision === 'month')
    return {
      year,
      month,
      precision,
      raw: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`,
    };
  return { year, precision, raw: `${String(year).padStart(4, '0')}` };
}
