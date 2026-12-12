export type BusinessDate = string;

export interface BusinessDateRange {
  dates: { start: BusinessDate; nextStart: BusinessDate };
  timestamps: { start: Date; nextStart: Date };
}

const MINUTE_MS = 60_000;
const VN_OFFSET_MS = 7 * 60 * MINUTE_MS;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const TIMESTAMP_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(\.\d+)?)?(?:Z|([+-])([01]\d|2[0-3]):?([0-5]\d))$/;

function utcMidnight(date: BusinessDate): number {
  if (!DATE_PATTERN.test(date)) {
    throw new RangeError('Expected a business date in YYYY-MM-DD format');
  }

  const midnight = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) {
    throw new RangeError('Invalid business date');
  }

  return midnight.getTime();
}

function businessDateAt(timestamp: number): BusinessDate {
  const date = new Date(timestamp + VN_OFFSET_MS);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) {
    throw new RangeError('Timestamp is outside the business date range');
  }

  return date.toISOString().slice(0, 10);
}

export function todayVN(now: Date = new Date()): BusinessDate {
  return businessDateAt(now.getTime());
}

export function toBusinessDate(input: string | Date): BusinessDate {
  if (input instanceof Date) {
    return businessDateAt(input.getTime());
  }

  if (DATE_PATTERN.test(input)) {
    utcMidnight(input);
    return input;
  }

  const match = TIMESTAMP_PATTERN.exec(input);
  if (!match) {
    throw new RangeError('Expected a business date or an ISO timestamp with an offset');
  }

  const [, date, hour, minute, second = '00', fraction = '', sign, offsetHour, offsetMinute] =
    match;
  const wallTime =
    utcMidnight(date) +
    Number(hour) * 60 * MINUTE_MS +
    Number(minute) * MINUTE_MS +
    Number(second) * 1000 +
    Number(fraction.slice(0, 4)) * 1000;
  const offsetMinutes = sign
    ? (sign === '-' ? -1 : 1) * (Number(offsetHour) * 60 + Number(offsetMinute))
    : 0;
  return businessDateAt(wallTime - offsetMinutes * MINUTE_MS);
}

export function dateRangeVN(start: BusinessDate, nextStart: BusinessDate): BusinessDateRange {
  const startMs = utcMidnight(start);
  const nextStartMs = utcMidnight(nextStart);
  if (nextStartMs <= startMs) {
    throw new RangeError('Business date range must end after it starts');
  }

  return {
    dates: { start, nextStart },
    timestamps: {
      start: new Date(startMs - VN_OFFSET_MS),
      nextStart: new Date(nextStartMs - VN_OFFSET_MS),
    },
  };
}

export function monthRangeVN(month: string): BusinessDateRange {
  if (!MONTH_PATTERN.test(month)) {
    throw new RangeError('Expected a business month in YYYY-MM format');
  }

  const start = `${month}-01`;
  const next = new Date(utcMidnight(start));
  next.setUTCMonth(next.getUTCMonth() + 1);
  if (next.getUTCFullYear() > 9999) {
    throw new RangeError('Next month is outside the business date range');
  }

  return dateRangeVN(start, next.toISOString().slice(0, 10));
}
