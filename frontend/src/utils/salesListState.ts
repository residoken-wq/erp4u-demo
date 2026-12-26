import dayjs from 'dayjs';
import { salesGroups, type SalesGroup } from './salesOrderFilters.ts';

export interface SalesListState {
    group: SalesGroup;
    statuses: string[];
    source: 'ALL' | 'WEBSITE';
    showReturns: boolean;
    searchText: string;
    dateRange: [dayjs.Dayjs | null, dayjs.Dayjs | null];
    selectedYear: number;
    selectedMonth: number | null;
}

const dateFormat = 'YYYY-MM-DD';

export function serializeSalesListState(state: SalesListState): string {
    return JSON.stringify({
        ...state,
        dateRange: state.dateRange.map(date => date?.format(dateFormat) ?? null),
    });
}

function isDate(value: unknown): value is string | null {
    return value === null || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        && dayjs(value).format(dateFormat) === value);
}

export function parseSalesListState(raw: string | null): SalesListState | null {
    if (!raw) return null;
    try {
        const { group, statuses, source, showReturns, searchText, dateRange, selectedYear, selectedMonth } = JSON.parse(raw);
        if (!salesGroups.some(option => option.value === group)
            || !Array.isArray(statuses) || !statuses.every(status => typeof status === 'string')
            || (source !== 'ALL' && source !== 'WEBSITE')
            || typeof showReturns !== 'boolean' || typeof searchText !== 'string'
            || !Array.isArray(dateRange) || dateRange.length !== 2 || !dateRange.every(isDate)
            || !Number.isInteger(selectedYear) || selectedYear < 1000 || selectedYear > 9999
            || (selectedMonth !== null && (!Number.isInteger(selectedMonth) || selectedMonth < 1 || selectedMonth > 12))
        ) return null;

        const [start, end] = dateRange;
        if (start && end && start > end) return null;
        return {
            group, statuses, source, showReturns, searchText, selectedYear, selectedMonth,
            dateRange: [start ? dayjs(start) : null, end ? dayjs(end) : null],
        };
    } catch {
        return null;
    }
}
