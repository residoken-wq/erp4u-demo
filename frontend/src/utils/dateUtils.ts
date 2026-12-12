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

const formatInVietnamTime = (date: Date): string => {
    const parts = vnDateFormatter.formatToParts(date);
    const day = parts.find(p => p.type === 'day')?.value;
    const month = parts.find(p => p.type === 'month')?.value;
    const year = parts.find(p => p.type === 'year')?.value;
    if (!day || !month || !year) return vnDateFormatter.format(date);
    return `${day.padStart(2, '0')}/${month.padStart(2, '0')}/${year}`;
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
