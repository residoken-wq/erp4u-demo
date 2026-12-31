import { deepStrictEqual, strictEqual } from 'node:assert';
import { test } from 'node:test';
import {
    applyQcExtraToPo,
    DEFAULT_QC_LIMIT,
    extractPortalExpiredMessage,
    formatPortalExpiryInfo,
    getItemQcRemaining,
    isPortalLinkExpired,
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
    const updated = applyQcExtraToPo(original, 5, 3, 2);
    strictEqual(updated?.qc_remaining?.[5], 3);
    strictEqual(updated?.outsourcing_delivery_info?.qc_extra?.[5], 3);
    strictEqual(original.outsourcing_delivery_info.qc_extra[5], 1);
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
