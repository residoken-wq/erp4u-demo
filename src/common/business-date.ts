export type BusinessDate = string;

export interface BusinessDateRange {
  dates: { start: BusinessDate; nextStart: BusinessDate };
  timestamps: { start: Date; nextStart: Date };
}

export interface BusinessDayBounds {
  start: Date;
  end: Date;
}

export interface BusinessDateBounds {
  startDate: BusinessDate;
  endDate: BusinessDate;
  start: Date;
  end: Date;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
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

/** Trả về dấu thời gian giờ Việt Nam dạng `YYYYMMDDHHmmss` để ghép mã chứng từ. */
export function timestampVN(now: Date = new Date()): string {
  const date = new Date(now.getTime() + VN_OFFSET_MS);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) {
    throw new RangeError('Timestamp is outside the business date range');
  }
  return date.toISOString().slice(0, 19).replace(/[-:T]/g, '');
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

// Only date-only input denotes midnight in Vietnam. Timestamps already identify an instant.
export function businessDateStartVN(input: string | Date): Date {
  if (input instanceof Date && Number.isFinite(input.getTime())) return input;
  if (typeof input !== 'string') throw new RangeError('Invalid date');
  if (DATE_PATTERN.test(input)) return dayBoundsVN(input).start;

  const match = TIMESTAMP_PATTERN.exec(input);
  if (!match) throw new RangeError('Expected an ISO timestamp with an offset');
  utcMidnight(match[1]); // Reject calendar overflow before Date can normalize it.
  return new Date(input);
}

export function shiftBusinessDate(date: BusinessDate, days: number): BusinessDate {
  return new Date(utcMidnight(date) + days * DAY_MS).toISOString().slice(0, 10);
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

export function dayBoundsVN(date: BusinessDate): BusinessDayBounds {
  const midnightUtc = utcMidnight(date);
  return {
    start: new Date(midnightUtc - VN_OFFSET_MS),
    end: new Date(midnightUtc + DAY_MS - 1 - VN_OFFSET_MS),
  };
}

export function dateBoundsVN(
  startDate: BusinessDate,
  endDate: BusinessDate = startDate,
): BusinessDateBounds {
  const startMs = utcMidnight(startDate);
  const endMs = utcMidnight(endDate);
  if (endMs < startMs) {
    throw new RangeError('Business date range must end on or after it starts');
  }

  return {
    startDate,
    endDate,
    start: dayBoundsVN(startDate).start,
    end: dayBoundsVN(endDate).end,
  };
}

export function monthBoundsVN(
  yearOrMonth: number | string,
  month?: number,
): BusinessDateBounds {
  let y: number;
  let m: number;

  if (month !== undefined) {
    y = Number(yearOrMonth);
    m = Number(month);
  } else if (typeof yearOrMonth === 'string') {
    const match = MONTH_PATTERN.exec(yearOrMonth);
    if (!match) {
      throw new RangeError('Expected a business month in YYYY-MM format');
    }
    y = Number(match[1]);
    m = Number(match[2]);
  } else {
    throw new RangeError('Expected (year, month) or a business month in YYYY-MM format');
  }

  if (!Number.isInteger(y) || y < 1 || y > 9999 || !Number.isInteger(m) || m < 1 || m > 12) {
    throw new RangeError('Invalid business year or month');
  }

  const yyyy = String(y).padStart(4, '0');
  const mm = String(m).padStart(2, '0');
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return dateBoundsVN(`${yyyy}-${mm}-01`, `${yyyy}-${mm}-${String(daysInMonth).padStart(2, '0')}`);
}

export function yearBoundsVN(year: number | string): BusinessDateBounds {
  const y = typeof year === 'string' && !/^\d{4}$/.test(year) ? NaN : Number(year);
  if (!Number.isInteger(y) || y < 1 || y > 9999) {
    throw new RangeError('Expected a business year in YYYY format');
  }

  const yyyy = String(y).padStart(4, '0');
  return dateBoundsVN(`${yyyy}-01-01`, `${yyyy}-12-31`);
}

/** A calendar end date includes the entire VN day. Explicit instants stay inclusive. */
export function businessFilterEndVN(value: string): { operator: '<' | '<='; bound: Date } {
  if (DATE_PATTERN.test(value)) {
    return { operator: '<', bound: dayBoundsVN(shiftBusinessDate(value, 1)).start };
  }
  return { operator: '<=', bound: businessDateStartVN(value) };
}
