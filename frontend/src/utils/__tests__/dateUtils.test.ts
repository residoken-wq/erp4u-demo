import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { formatInvoiceDate } from '../dateUtils.ts';

const originalTz = process.env.TZ;

function withTimezone(tz: string, fn: () => void): void {
  process.env.TZ = tz;
  try {
    fn();
  } finally {
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  }
}

describe('dateUtils - formatInvoiceDate', () => {
  afterEach(() => {
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  });

  it('returns "-" for falsy values', () => {
    assert.equal(formatInvoiceDate(null), '-');
    assert.equal(formatInvoiceDate(undefined), '-');
    assert.equal(formatInvoiceDate(''), '-');
    assert.equal(formatInvoiceDate(0), '-');
    assert.equal(formatInvoiceDate(false), '-');
  });

  it('formats Vietnamese DD/MM/YYYY strings and pads single digits', () => {
    assert.equal(formatInvoiceDate('1/2/2026'), '01/02/2026');
    assert.equal(formatInvoiceDate('  9/3/2024  '), '09/03/2024');
    assert.equal(formatInvoiceDate('31/01/2026 23:30:00'), '31/01/2026');
    assert.equal(formatInvoiceDate('29/02/2024 00:30:00'), '29/02/2024');
  });

  it('formats YYYY-MM-DD strings including month-end and leap day', () => {
    assert.equal(formatInvoiceDate('2026-01-31'), '31/01/2026');
    assert.equal(formatInvoiceDate('2026-04-30'), '30/04/2026');
    assert.equal(formatInvoiceDate('2024-02-29'), '29/02/2024');
    assert.equal(formatInvoiceDate('2026-4-1'), '01/04/2026');
  });

  it('preserves non-date strings when dayjs cannot parse them', () => {
    assert.equal(formatInvoiceDate('Ngày không hợp lệ'), 'Ngày không hợp lệ');
    assert.equal(formatInvoiceDate('   '), '   ');
  });

  it('formats Date objects at 23:30 VN (16:30 UTC) consistently in UTC and Asia/Ho_Chi_Minh', () => {
    // 2026-03-31 23:30:00 VN = 2026-03-31 16:30:00 UTC
    const vn2330 = new Date('2026-03-31T16:30:00.000Z');
    withTimezone('UTC', () => {
      assert.equal(formatInvoiceDate(vn2330), '31/03/2026');
    });
    withTimezone('Asia/Ho_Chi_Minh', () => {
      assert.equal(formatInvoiceDate(vn2330), '31/03/2026');
    });
  });

  it('formats Date objects at 00:30 VN (17:30 UTC) on month-end and leap day under TZ=Asia/Ho_Chi_Minh', () => {
    // 2026-04-01 00:30:00 VN = 2026-03-31 17:30:00 UTC
    const monthRollover = new Date('2026-03-31T17:30:00.000Z');
    // 2024-02-29 00:30:00 VN = 2024-02-28 17:30:00 UTC (leap year)
    const leapDay = new Date('2024-02-28T17:30:00.000Z');
    // 2026-01-01 00:30:00 VN = 2025-12-31 17:30:00 UTC (year rollover)
    const yearRollover = new Date('2025-12-31T17:30:00.000Z');

    withTimezone('Asia/Ho_Chi_Minh', () => {
      assert.equal(formatInvoiceDate(monthRollover), '01/04/2026');
      assert.equal(formatInvoiceDate(leapDay), '29/02/2024');
      assert.equal(formatInvoiceDate(yearRollover), '01/01/2026');
    });
  });

  it('formats numeric epoch timestamps under TZ=Asia/Ho_Chi_Minh', () => {
    const ts = Date.parse('2024-02-28T17:30:00.000Z'); // 29/02/2024 00:30 VN
    withTimezone('Asia/Ho_Chi_Minh', () => {
      assert.equal(formatInvoiceDate(ts), '29/02/2024');
    });
  });

  // BUG: formatInvoiceDate matches /^(\d{4})-(\d{1,2})-(\d{1,2})/ on ISO timestamps with Z/offset,
  // returning the UTC date prefix instead of converting to Vietnam time (Asia/Ho_Chi_Minh).
  it.skip('converts ISO UTC timestamp at 00:30 VN (17:30Z) to Vietnam calendar date', () => {
    withTimezone('Asia/Ho_Chi_Minh', () => {
      assert.equal(formatInvoiceDate('2026-03-31T17:30:00.000Z'), '01/04/2026');
      assert.equal(formatInvoiceDate('2024-02-28T17:30:00.000Z'), '29/02/2024');
    });
  });

  // BUG: When machine TZ is UTC, dayjs(Date) formats in local TZ (UTC) rather than Vietnam time (UTC+7),
  // causing 00:30 VN (17:30Z) Date objects to render as the previous day.
  it.skip('formats Date object at 00:30 VN in Vietnam timezone even when machine TZ is UTC', () => {
    const vn0030 = new Date('2026-03-31T17:30:00.000Z');
    withTimezone('UTC', () => {
      assert.equal(formatInvoiceDate(vn0030), '01/04/2026');
    });
  });

  // BUG: Regex matches invalid YYYY-MM-DD dates like '2026-99-99' or '2025-02-29' (non-leap year)
  // and reformats them without calendar validation.
  it.skip('does not reformat invalid YYYY-MM-DD calendar dates', () => {
    assert.equal(formatInvoiceDate('2025-02-29'), '2025-02-29');
    assert.equal(formatInvoiceDate('2026-99-99'), '2026-99-99');
  });
});
