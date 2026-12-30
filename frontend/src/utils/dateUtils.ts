import dayjs from 'dayjs';

const vnDateFormatter = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});

const isValidCalendarDate = (year: number, month: number, day: number): boolean => {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
        dt.getUTCFullYear() === year &&
        dt.getUTCMonth() === month - 1 &&
        dt.getUTCDate() === day
    );
};

const getVnDateParts = (date: Date): { year: string; month: string; day: string } | null => {
    const parts = vnDateFormatter.formatToParts(date);
    const day = parts.find(p => p.type === 'day')?.value;
    const month = parts.find(p => p.type === 'month')?.value;
    const year = parts.find(p => p.type === 'year')?.value;
    if (!day || !month || !year) return null;
    return {
        year,
        month: month.padStart(2, '0'),
        day: day.padStart(2, '0'),
    };
};

const formatInVietnamTime = (date: Date): string => {
    const parts = getVnDateParts(date);
    if (!parts) return vnDateFormatter.format(date);
    return `${parts.day}/${parts.month}/${parts.year}`;
};

/**
 * Convert a timestamp, Date, dayjs value, or YYYY-MM-DD string to a YYYY-MM-DD
 * calendar date in Asia/Ho_Chi_Minh timezone.
 * Pure date-only YYYY-MM-DD strings are validated and preserved without timezone shift.
 */
export const toVnDateString = (d: unknown): string | null => {
    if (!d) return null;
    if (typeof d === 'string') {
        const trimmed = d.trim();
        if (!trimmed) return null;
        const dateOnly = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        if (dateOnly) {
            const year = Number(dateOnly[1]);
            const month = Number(dateOnly[2]);
            const day = Number(dateOnly[3]);
            if (!isValidCalendarDate(year, month, day)) return null;
            return `${dateOnly[1]}-${dateOnly[2].padStart(2, '0')}-${dateOnly[3].padStart(2, '0')}`;
        }
    }
    const parsed = dayjs(d as dayjs.ConfigType);
    if (!parsed.isValid()) return null;
    const parts = getVnDateParts(parsed.toDate());
    if (!parts) return null;
    return `${parts.year}-${parts.month}-${parts.day}`;
};

/** Calendar value for DatePicker and grouping. Keep user selections as calendar strings on save. */
export const vnCalendarDay = (value: unknown = new Date()): dayjs.Dayjs =>
    dayjs(toVnDateString(value));

/**
 * Format a date or timestamp to DD/MM/YYYY in Asia/Ho_Chi_Minh timezone,
 * preserving date-only YYYY-MM-DD calendar strings.
 */
export const formatVnDate = (d: unknown, fallback = '-'): string => {
    const vnDate = toVnDateString(d);
    if (!vnDate) return fallback;
    const [year, month, day] = vnDate.split('-');
    return `${day}/${month}/${year}`;
};

const vnDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
});

export type VnDateTimeFormat =
    | 'HH:mm DD/MM/YYYY'
    | 'HH:mm DD/MM'
    | 'DD/MM HH:mm'
    | 'DD/MM/YY HH:mm'
    | 'DD/MM/YYYY HH:mm'
    | 'DD/MM/YYYY HH:mm:ss'
    | 'YYYY-MM-DD HH:mm:ss'
    | 'HHmm'
    | 'YYMMDD-HHmm'
    | 'YYMMDD-HHmmss'
    | 'YYYYMMDD_HHmm'
    | 'YYYYMMDD_HHmmss';

const getVnDateTimeParts = (d: unknown): {
    year: string;
    month: string;
    day: string;
    hour: string;
    minute: string;
    second: string;
} | null => {
    if (!d) return null;
    if (typeof d === 'string') {
        const trimmed = d.trim();
        if (!trimmed) return null;
        if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) {
            const vnDate = toVnDateString(trimmed);
            if (!vnDate) return null;
            const [year, month, day] = vnDate.split('-');
            return { year, month, day, hour: '00', minute: '00', second: '00' };
        }
    }
    const parsed = dayjs(d as dayjs.ConfigType);
    if (!parsed.isValid()) return null;
    const parts = vnDateTimeFormatter.formatToParts(parsed.toDate());
    const find = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value;
    const year = find('year');
    const month = find('month');
    const day = find('day');
    const hour = find('hour');
    const minute = find('minute');
    const second = find('second');
    if (!year || !month || !day || !hour || !minute || !second) return null;
    return {
        year,
        month: month.padStart(2, '0'),
        day: day.padStart(2, '0'),
        hour: hour.padStart(2, '0'),
        minute: minute.padStart(2, '0'),
        second: second.padStart(2, '0'),
    };
};

/**
 * Format a date or timestamp in Asia/Ho_Chi_Minh timezone including hours/minutes/seconds.
 */
export const formatVnDateTime = (
    d: unknown,
    fallback = '-',
    format: VnDateTimeFormat = 'DD/MM/YYYY HH:mm',
): string => {
    const parts = getVnDateTimeParts(d);
    if (!parts) return fallback;
    const { year, month, day, hour, minute, second } = parts;
    switch (format) {
        case 'HH:mm DD/MM/YYYY':
            return `${hour}:${minute} ${day}/${month}/${year}`;
        case 'HH:mm DD/MM':
            return `${hour}:${minute} ${day}/${month}`;
        case 'DD/MM HH:mm':
            return `${day}/${month} ${hour}:${minute}`;
        case 'DD/MM/YY HH:mm':
            return `${day}/${month}/${year.slice(-2)} ${hour}:${minute}`;
        case 'DD/MM/YYYY HH:mm':
            return `${day}/${month}/${year} ${hour}:${minute}`;
        case 'DD/MM/YYYY HH:mm:ss':
            return `${day}/${month}/${year} ${hour}:${minute}:${second}`;
        case 'YYYY-MM-DD HH:mm:ss':
            return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
        case 'HHmm':
            return `${hour}${minute}`;
        case 'YYMMDD-HHmm':
        case 'YYMMDD-HHmmss':
            return `${year.slice(-2)}${month}${day}-${hour}${minute}${format.endsWith('ss') ? second : ''}`;
        case 'YYYYMMDD_HHmm':
            return `${year}${month}${day}_${hour}${minute}`;
        case 'YYYYMMDD_HHmmss':
            return `${year}${month}${day}_${hour}${minute}${second}`;
    }
};

/**
 * Format a date or timestamp to "Ngày DD tháng MM năm YYYY" in Asia/Ho_Chi_Minh timezone.
 */
export const formatVnLongDate = (d: unknown, fallback = ''): string => {
    const formatted = formatVnDate(d, '');
    if (!formatted) return fallback;
    const [day, month, year] = formatted.split('/');
    return `Ngày ${day} tháng ${month} năm ${year}`;
};

/**
 * Format date string safely to DD/MM/YYYY
 * Supports Vietnamese date formats (DD/MM/YYYY, DD/MM/YYYY HH:mm:ss),
 * date-only YYYY-MM-DD strings, ISO date strings (YYYY-MM-DDTHH:mm:ss.sssZ), and Date objects.
 */
export const formatInvoiceDate = (d: any): string => {
    if (!d) return '-';
    if (typeof d === 'string') {
        const trimmed = d.trim();
        if (!trimmed) return String(d);
        // Match DD/MM/YYYY or DD/MM/YYYY HH:mm:ss
        const ddmmyyyy = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (ddmmyyyy) {
            return `${ddmmyyyy[1].padStart(2, '0')}/${ddmmyyyy[2].padStart(2, '0')}/${ddmmyyyy[3]}`;
        }
        // Match date-only YYYY-MM-DD string (preserve calendar date without timezone shift)
        const dateOnly = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        if (dateOnly) {
            const year = Number(dateOnly[1]);
            const month = Number(dateOnly[2]);
            const day = Number(dateOnly[3]);
            if (!isValidCalendarDate(year, month, day)) return String(d);
            return `${dateOnly[3].padStart(2, '0')}/${dateOnly[2].padStart(2, '0')}/${dateOnly[1]}`;
        }
    }
    const parsed = dayjs(d);
    return parsed.isValid() ? formatInVietnamTime(parsed.toDate()) : String(d);
};
