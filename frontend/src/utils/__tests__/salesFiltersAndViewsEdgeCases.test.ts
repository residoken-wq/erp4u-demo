import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import dayjs from 'dayjs';
import {
    buildKpiCard,
    fmtFullVND,
    fmtShortVND,
    nextActionHint,
} from '../bodDashboardFormat.ts';
import { hiddenColumns, readHiddenColumns, serializeHiddenColumns } from '../columnVisibility.ts';
import { isQuoteRow, quoteViews } from '../quoteViews.ts';
import {
    getAssignedUserId,
    getLeadLastActivityMs,
    getOwnerDisplayName,
    matchesInboxScope,
    readCurrentUserId,
    toVnDateKey,
} from '../salesInbox.ts';
import { parseSalesListState, serializeSalesListState, type SalesListState } from '../salesListState.ts';

describe('P16 sales filters, column visibility, quote views, inbox & BOD edge cases', () => {
    const originalStorage = (globalThis as { localStorage?: Storage }).localStorage;

    afterEach(() => {
        if (originalStorage === undefined) {
            delete (globalThis as { localStorage?: Storage }).localStorage;
        } else {
            (globalThis as { localStorage?: Storage }).localStorage = originalStorage;
        }
    });

    it('hiddenColumns ignores locked, duplicate, and unknown keys and handles empty lists', () => {
        const cols = [{ key: 'code', locked: true }, { key: 'total' }, { key: 'note', locked: false }];
        assert.deepEqual(hiddenColumns([], ['total']), []);
        assert.deepEqual(hiddenColumns(cols, ['code', 'total', 'total', 'missing']), ['total']);
        assert.equal(serializeHiddenColumns(cols, ['code', 'missing']), '[]');
        assert.deepEqual(readHiddenColumns('"not-an-array"', cols, ['note']), ['note']);
    });

    it('isQuoteRow respects open scope vs all scope and quoteViews handles 0/null assignees', () => {
        assert.equal(isQuoteRow({ status: 'QUOTATION', order_code: 'SO-2601-0001' }, 'open'), true);
        assert.equal(isQuoteRow({ status: 'SO_PENDING', order_code: 'BG-01' }, 'open'), false);
        assert.equal(isQuoteRow({ status: 'CANCELLED', order_code: 'BG-01' }, 'open'), false);
        assert.equal(isQuoteRow({ status: null, order_code: 'BG-01' }, 'all'), false);
        assert.equal(isQuoteRow({ status: 'COMPLETED', order_code: 'bg-02' }, 'all'), true);

        const rows = [
            { status: 'QUOTATION', order_code: 'BG-01', assigned_to_id: null, assigned_to: null },
            { status: 'SO_PENDING', order_code: 'BG-02', assigned_to_id: null, assigned_to: { id: 5 } },
        ];
        assert.deepEqual(quoteViews([], 5), { all: [], mine: [], won: [], cancelled: [] });
        const mfg = { id: 9, code: 'BG-TEST-09', status: 'MANUFACTURING_COMPLETED' };
        assert.deepEqual(quoteViews([mfg], 5).won.map((r) => r.id), [9]);
        assert.deepEqual(quoteViews(rows, 0).mine, []);
        assert.deepEqual(quoteViews(rows, -1).mine, []);
        assert.deepEqual(quoteViews(rows, 5).mine, [rows[1]]);
    });

    it('parseSalesListState rejects corrupt sessionStorage strings, invalid calendar days, and out-of-range numbers', () => {
        const valid: SalesListState = {
            group: 'ALL',
            statuses: [],
            source: 'ALL',
            showReturns: false,
            searchText: '',
            dateRange: [null, dayjs('2026-03-15')],
            selectedYear: 2026,
            selectedMonth: null,
        };
        const raw = serializeSalesListState(valid);
        const parsed = parseSalesListState(raw);
        assert.ok(parsed);
        assert.equal(parsed.dateRange[0], null);
        assert.equal(parsed.dateRange[1]?.format('YYYY-MM-DD'), '2026-03-15');

        for (const corrupt of ['undefined', '{"group":', '123', '"ALL"']) {
            assert.equal(parseSalesListState(corrupt), null);
        }

        const base = JSON.parse(raw);
        for (const patch of [
            { dateRange: ['2024-02-30', null] },
            { selectedYear: 999 },
            { selectedYear: 10000 },
            { selectedYear: 2026.5 },
            { selectedMonth: 1.5 },
        ]) {
            assert.equal(parseSalesListState(JSON.stringify({ ...base, ...patch })), null);
        }
    });

    it('salesInbox pure helpers handle nullish records, VN timezone rollover, scope checks, and corrupt localStorage', () => {
        assert.equal(toVnDateKey(null), null);
        assert.equal(toVnDateKey('   '), null);
        assert.equal(toVnDateKey('2025-02-29'), null);
        assert.equal(toVnDateKey('2026-12-26'), '2026-12-26');
        assert.equal(toVnDateKey('2026-12-26T18:00:00Z'), '2026-12-27');

        assert.equal(getAssignedUserId(null), null);
        assert.equal(getAssignedUserId({ assigned_to_id: 0, assigned_to: { id: 8 } }), null);
        assert.equal(getAssignedUserId({ assigned_to_id: null, assigned_to: { id: 8 } }), 8);
        assert.equal(getAssignedUserId({ assigned_to_id: -1, assigned_to: null }), null);

        assert.equal(getOwnerDisplayName(undefined), 'Chưa gán');
        assert.equal(getOwnerDisplayName({ assigned_to: { full_name: 'Nhân viên Demo 01' } }), 'Nhân viên Demo 01');
        assert.equal(getOwnerDisplayName({ assigned_to: { full_name: '', username: 'demo01' } }), 'demo01');

        assert.equal(matchesInboxScope({ assigned_to_id: 7 }, 'TEAM', null), true);
        assert.equal(matchesInboxScope({ assigned_to_id: 7 }, 'MINE', null), false);
        assert.equal(matchesInboxScope({ assigned_to_id: 7 }, 'MINE', 7), true);

        assert.equal(getLeadLastActivityMs(null), null);
        assert.equal(
            getLeadLastActivityMs({
                id: 1,
                history: [{ date: 'invalid' }, { timestamp: '2026-12-20T00:00:00Z' }],
                updated_at: '2026-12-25T00:00:00Z',
            }),
            Date.parse('2026-12-20T00:00:00Z'),
        );
        assert.equal(
            getLeadLastActivityMs({
                id: 2,
                history: [],
                updated_at: null,
                created_at: '2026-12-18T00:00:00Z',
            }),
            Date.parse('2026-12-18T00:00:00Z'),
        );

        delete (globalThis as { localStorage?: Storage }).localStorage;
        assert.equal(readCurrentUserId(), null);

        const mockStorage = (value: string | null, throwOnGet = false): Storage => ({
            length: value === null ? 0 : 1,
            clear: () => {},
            getItem: () => {
                if (throwOnGet) throw new Error('blocked');
                return value;
            },
            key: () => null,
            removeItem: () => {},
            setItem: () => {},
        });

        (globalThis as { localStorage?: Storage }).localStorage = mockStorage('{bad json');
        assert.equal(readCurrentUserId(), null);

        (globalThis as { localStorage?: Storage }).localStorage = mockStorage(JSON.stringify({ id: 0 }));
        assert.equal(readCurrentUserId(), null);

        (globalThis as { localStorage?: Storage }).localStorage = mockStorage(null, true);
        assert.equal(readCurrentUserId(), null);

        (globalThis as { localStorage?: Storage }).localStorage = mockStorage(JSON.stringify({ id: 15 }));
        assert.equal(readCurrentUserId(), 15);
    });

    it('bodDashboardFormat handles zero, negative, NaN/Infinity, and nextActionHint branches', () => {
        assert.equal(fmtFullVND(0), '0₫');
        assert.equal(fmtFullVND(null), '—');
        assert.equal(fmtFullVND(undefined), '—');
        assert.equal(fmtFullVND(NaN), '—');
        assert.equal(fmtFullVND(Infinity), '—');

        assert.equal(fmtShortVND(500), '500');
        assert.equal(fmtShortVND(5_000), '5K');
        assert.equal(fmtShortVND(-1_500_000), '-1.5tr');
        assert.equal(fmtShortVND(NaN), '—');
        assert.equal(fmtShortVND(-Infinity), '—');

        assert.equal(buildKpiCard({ key: 'totalLeads', title: 'Tổng', raw: NaN, kind: 'count' }).display, '—');
        assert.equal(buildKpiCard({ key: 'totalLeads', title: 'Tổng', raw: 0, kind: 'count' }).display, '0');
        assert.equal(buildKpiCard({ key: 'conversionRate', title: 'Tỷ lệ', raw: Infinity, kind: 'percent' }).display, 'N/A');

        assert.match(nextActionHint('SAMPLE_APPROVED', 7), /duyệt mẫu/);
        assert.match(nextActionHint('CONTACTED', 0), /nhu cầu/);
        assert.match(nextActionHint('NEW', 3), /lần đầu/);
        assert.match(nextActionHint('NEW', 8), /Quá 7 ngày/);
    });
});
