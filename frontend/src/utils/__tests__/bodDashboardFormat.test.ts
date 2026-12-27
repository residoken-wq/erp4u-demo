import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildKpiCard, fmtFullVND, fmtShortVND, scopeLine, compareLabel, leadLink, nextActionHint, priorLeadConversionLine, KPI_DEFINITIONS,
} from '../bodDashboardFormat.ts';

test('short money keeps tr/tỷ, full money is exact', () => {
    assert.equal(fmtShortVND(1500000), '1.5tr');
    assert.equal(fmtShortVND(2500000000), '2.5 tỷ');
    assert.equal(fmtFullVND(1500000), `${(1500000).toLocaleString('vi-VN')}₫`);
});

test('zero differs from missing data', () => {
    assert.equal(fmtShortVND(0), '0');
    assert.equal(fmtShortVND(null), '—');
    assert.equal(fmtShortVND(undefined), '—');
    const zero = buildKpiCard({ key: 'paidRevenue', title: 'x', raw: 0, kind: 'money' });
    const none = buildKpiCard({ key: 'paidRevenue', title: 'x', raw: null, kind: 'money' });
    assert.equal(zero.display, '0');
    assert.equal(none.display, '—');
    assert.equal(none.fullTitle, 'Chưa có dữ liệu');
});

test('percent card shows N/A when no leads, 0% when zero', () => {
    assert.equal(buildKpiCard({ key: 'conversionRate', title: 'x', raw: null, kind: 'percent' }).display, 'N/A');
    assert.equal(buildKpiCard({ key: 'conversionRate', title: 'x', raw: 0, kind: 'percent' }).display, '0%');
});

test('every card carries a definition matching backend semantics', () => {
    for (const k of Object.keys(KPI_DEFINITIONS) as (keyof typeof KPI_DEFINITIONS)[]) {
        const c = buildKpiCard({ key: k, title: k, raw: 5, kind: 'count' });
        assert.ok(c.definition.length > 20);
    }
    assert.equal(KPI_DEFINITIONS.paidRevenue, 'Tiền thực thu trong kỳ (theo ngày thu), gồm cả thu nợ đơn kỳ trước.');
    assert.match(KPI_DEFINITIONS.conversionRate, /ngày đơn trong cùng kỳ/);
});

test('scope and compare labels', () => {
    const s = scopeLine(new Date(2026, 11, 26, 9, 5), new Date(2026, 0, 1), new Date(2026, 11, 26), null);
    assert.equal(s, 'Dữ liệu đến 09:05 26/12/2026 · Kỳ 01/01/2026–26/12/2026 · Nhân viên: Tất cả');
    assert.ok(scopeLine(null, new Date(2026, 0, 1), new Date(2026, 11, 26), null).startsWith('Dữ liệu đến — ·'));
    assert.ok(scopeLine(new Date(2026, 11, 26), new Date(2026, 0, 1), new Date(2026, 11, 26), 'Nhân viên Demo 01').endsWith('Nhân viên Demo 01'));
    assert.equal(compareLabel(new Date(2026, 0, 1), new Date(2026, 0, 31)), 'so với kỳ trước (01/01–31/01)');
});

test('lead link and next action', () => {
    assert.equal(leadLink(12), '/sales?customer=12');
    assert.match(nextActionHint('NEGOTIATION', 2), /báo giá/);
    assert.match(nextActionHint('QUALIFIED', 9), /liên hệ lại/);
});

test('prior lead conversion line formats count and missing state', () => {
    assert.equal(priorLeadConversionLine(0), 'Khách chốt từ lead cũ: 0');
    assert.equal(priorLeadConversionLine(5), 'Khách chốt từ lead cũ: 5');
    assert.equal(priorLeadConversionLine(null), 'Khách chốt từ lead cũ: —');
});
