import { deepStrictEqual, strictEqual } from 'node:assert';
import { test } from 'node:test';
import {
    applyPortalLinkToPo,
    applyQcExtraToPo,
    applySupplierActionToPortalData,
    DEFAULT_QC_LIMIT,
    extractPortalExpiredMessage,
    formatPortalExpiryInfo,
    getItemQcRemaining,
    isPortalLinkExpired,
    mergePoPortalExpiry,
    shouldShowPoQcColumn,
} from '../portalLinkHelper.ts';

test('isPortalLinkExpired evaluates null, future, and past dates', () => {
    const now = Date.parse('2027-01-01T10:00:00.000Z');
    strictEqual(isPortalLinkExpired(null, now), false);
    strictEqual(isPortalLinkExpired(undefined, now), false);
    strictEqual(isPortalLinkExpired('', now), false);
    strictEqual(isPortalLinkExpired('invalid-date', now), false);
    strictEqual(isPortalLinkExpired('2027-01-01T10:00:01.000Z', now), false);
    strictEqual(isPortalLinkExpired('2027-01-01T10:00:00.000Z', now), true);
    strictEqual(isPortalLinkExpired('2026-12-31T23:59:59.000Z', now), true);
});

test('formatPortalExpiryInfo formats Vietnam date, expired state, and active PO message', () => {
    const now = Date.parse('2027-01-10T00:00:00.000Z');

    deepStrictEqual(
        formatPortalExpiryInfo({ hasUuid: false, expiresAt: '2027-06-29T10:00:00.000Z', nowMs: now }),
        { text: null, expired: false },
    );

    // 2027-06-28T20:00:00Z is 2027-06-29T03:00:00+07:00 in Asia/Ho_Chi_Minh
    deepStrictEqual(
        formatPortalExpiryInfo({ hasUuid: true, expiresAt: '2027-06-28T20:00:00.000Z', nowMs: now }),
        { text: 'Hạn đến 29/06/2027', expired: false },
    );

    deepStrictEqual(
        formatPortalExpiryInfo({ hasUuid: true, expiresAt: '2027-01-05T10:00:00.000Z', nowMs: now }),
        { text: 'Đã hết hạn', expired: true, tooltip: 'Hết hạn ngày 05/01/2027' },
    );

    deepStrictEqual(
        formatPortalExpiryInfo({ hasUuid: true, expiresAt: null, activeUntilCompleted: true, nowMs: now }),
        { text: 'Dùng được đến khi đơn hoàn tất', expired: false },
    );

    deepStrictEqual(
        formatPortalExpiryInfo({ hasUuid: true, expiresAt: null, activeUntilCompleted: false, nowMs: now }),
        { text: null, expired: false },
    );
});

test('getItemQcRemaining computes remaining submissions from qc_remaining or outsourcing_delivery_info', () => {
    strictEqual(getItemQcRemaining(null, 10), null);
    strictEqual(getItemQcRemaining({}, 10), null);
    strictEqual(getItemQcRemaining({ outsourcing_delivery_info: null }, null), null);
    strictEqual(getItemQcRemaining({ outsourcing_delivery_info: null }, 0), null);

    // Default limit is 5 when outsourcing_delivery_info property exists (even null)
    strictEqual(getItemQcRemaining({ outsourcing_delivery_info: null }, 11), DEFAULT_QC_LIMIT);

    // Combines default 5 + extra - submissions, floored at 0
    strictEqual(
        getItemQcRemaining(
            {
                outsourcing_delivery_info: {
                    qc_submissions: { 11: 3, 12: 7 },
                    qc_extra: { 11: 2 },
                },
            },
            11,
        ),
        4,
    );
    strictEqual(
        getItemQcRemaining(
            {
                outsourcing_delivery_info: {
                    qc_submissions: { 12: 7 },
                },
            },
            12,
        ),
        0,
    );

    // Prefers qc_remaining map when provided
    strictEqual(
        getItemQcRemaining(
            {
                qc_remaining: { 15: 2, 16: 0 },
                outsourcing_delivery_info: { qc_submissions: { 15: 1 } },
            },
            15,
        ),
        2,
    );
    strictEqual(getItemQcRemaining({ qc_remaining: { 15: 2, 16: 0 } }, 16), 0);
});

test('applyQcExtraToPo updates qc_remaining and qc_extra without mutating original', () => {
    const original: {
        id: number;
        outsourcing_delivery_info: {
            qc_submissions: Record<number, number>;
            qc_extra: Record<number, number>;
        };
    } = {
        id: 1,
        outsourcing_delivery_info: {
            qc_submissions: { 5: 5 },
            qc_extra: { 5: 1 },
        },
    };
    const updated = applyQcExtraToPo(original, 5, 3, 2, 1);
    strictEqual(updated?.qc_remaining?.[5], 3);
    strictEqual(updated?.outsourcing_delivery_info?.qc_extra?.[5], 3);
    strictEqual(original.outsourcing_delivery_info.qc_extra[5], 1);

    // Ignores stale response when currentPO has switched to another PO
    const switchedPo = applyQcExtraToPo(original, 5, 3, 2, 99);
    strictEqual(switchedPo, original);
    strictEqual(original.outsourcing_delivery_info.qc_extra[5], 1);
});

test('applyPortalLinkToPo only updates uuid and portal_expires_at when PO id matches', () => {
    const poB = { id: 20, uuid: 'old-b', portal_expires_at: null, note: 'Nháp PO B' };
    strictEqual(applyPortalLinkToPo(poB, 10, 'new-a', '2027-07-01T00:00:00.000Z'), poB);
    strictEqual(applyPortalLinkToPo(null, 10, 'new-a', null), null);

    deepStrictEqual(
        applyPortalLinkToPo(poB, 20, 'new-b', '2027-07-01T00:00:00.000Z'),
        { id: 20, uuid: 'new-b', portal_expires_at: '2027-07-01T00:00:00.000Z', note: 'Nháp PO B' },
    );
});

test('mergePoPortalExpiry updates only portal_expires_at on matching PO and keeps draft fields', () => {
    const draftPo = {
        id: 15,
        status: 'CANCELLED',
        note: 'Đang sửa ghi chú',
        vat_rate: 8,
        portal_expires_at: null,
    };

    strictEqual(mergePoPortalExpiry(draftPo, 99, '2027-02-01T00:00:00.000Z'), draftPo);
    deepStrictEqual(mergePoPortalExpiry(draftPo, 15, '2027-02-01T00:00:00.000Z'), {
        id: 15,
        status: 'CANCELLED',
        note: 'Đang sửa ghi chú',
        vat_rate: 8,
        portal_expires_at: '2027-02-01T00:00:00.000Z',
    });
    deepStrictEqual(mergePoPortalExpiry(draftPo, 15, undefined), {
        ...draftPo,
        portal_expires_at: null,
    });
});

test('shouldShowPoQcColumn allows all non-POOLED PO types and hides POOLED', () => {
    strictEqual(shouldShowPoQcColumn(null), false);
    strictEqual(shouldShowPoQcColumn(undefined), false);
    strictEqual(shouldShowPoQcColumn({ type: 'POOLED' }), false);
    strictEqual(shouldShowPoQcColumn({ type: 'OUTSOURCING' }), true);
    strictEqual(shouldShowPoQcColumn({ type: 'MATERIAL' }), true);
    strictEqual(shouldShowPoQcColumn({ type: 'PRODUCT' }), true);
});

test('applySupplierActionToPortalData updates matching PO qc_remaining without losing dashboard fields', () => {
    const dashboardData = {
        supplier: { name: 'NCC Demo', code: 'SUP01' },
        pos: [
            {
                id: 101,
                uuid: 'po-uuid-101',
                po_code: 'PO-101',
                status: 'ORDERED',
                qc_remaining: { 501: 1, 502: 5 } as Record<string | number, number>,
                items: [{ id: 501, product: { name: 'SP A', image_url: '/img/a.png' } }] as Array<{
                    id: number;
                    product: { name: string; image_url?: string };
                }>,
            },
            {
                id: 102,
                uuid: 'po-uuid-102',
                po_code: 'PO-102',
                status: 'CONFIRMED',
                qc_remaining: { 601: 4 } as Record<string | number, number>,
                items: [] as Array<{ id: number; product: { name: string; image_url?: string } }>,
            },
        ],
        qcLogs: [],
    };

    // supplierAction returns toSupplierPortalPo(po, false) without id/uuid and without dashboard image_url
    const postResponse = {
        po_code: 'PO-101',
        status: 'ORDERED',
        type: 'MATERIAL',
        qc_remaining: { 501: 0, 502: 5 },
        items: [{ id: 501, product: { name: 'SP A' } }],
    };

    const next = applySupplierActionToPortalData(dashboardData, 'po-uuid-101', postResponse);
    strictEqual(next?.pos?.[0]?.id, 101);
    strictEqual(next?.pos?.[0]?.uuid, 'po-uuid-101');
    strictEqual(next?.pos?.[0]?.items?.[0]?.product?.image_url, '/img/a.png');
    strictEqual(getItemQcRemaining(next?.pos?.[0], 501), 0);
    strictEqual(getItemQcRemaining(next?.pos?.[0], 502), 5);
    strictEqual(getItemQcRemaining(next?.pos?.[1], 601), 4);
    strictEqual(getItemQcRemaining(dashboardData.pos[0], 501), 1);
});

test('extractPortalExpiredMessage returns server message only on HTTP 410', () => {
    strictEqual(extractPortalExpiredMessage({ response: { status: 404, data: { message: 'Not found' } } }), null);
    strictEqual(extractPortalExpiredMessage({ response: { status: 500 } }), null);
    strictEqual(
        extractPortalExpiredMessage({
            response: { status: 410, data: { code: 'PORTAL_LINK_EXPIRED', message: 'Link đã hết hạn.' } },
        }),
        'Link đã hết hạn.',
    );
    strictEqual(
        extractPortalExpiredMessage({ response: { status: 410, data: {} } }),
        'Đường dẫn đã hết hạn. Vui lòng liên hệ để nhận đường dẫn mới.',
    );
});
