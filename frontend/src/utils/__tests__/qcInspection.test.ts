import assert from 'node:assert/strict';
import test from 'node:test';
import {
    canCreateQcReturnDraft, defaultQcQuantities, formatAcRe, qcItemName,
    qcOverrideReasonRequired, qcQuantitiesMatchLot, qcReturnDraftLines,
} from '../qcInspection.ts';
import type { QcInspectionLine, QcReceiptInspection } from '../qcInspection.ts';

test('confirmation defaults follow each line suggestion and preserve fractional quantities', () => {
    assert.deepEqual(defaultQcQuantities('50.250', 'ACCEPT'), { accepted_qty: 50.25, rejected_qty: 0 });
    assert.deepEqual(defaultQcQuantities('100.30', 'REJECT'), { accepted_qty: 0, rejected_qty: 100.3 });
});

test('accepted and rejected quantities must sum to the actual lot at the storage scale', () => {
    assert.equal(qcQuantitiesMatchLot('0.300', 0.1, 0.2), true);
    assert.equal(qcQuantitiesMatchLot('50.250', 50, 0.25), true);
    assert.equal(qcQuantitiesMatchLot('50.250', 51, 0), false);
    assert.equal(qcQuantitiesMatchLot('50.250', -1, 51.25), false);
});

test('requires a reason for a different decision or conditional acceptance', () => {
    assert.equal(qcOverrideReasonRequired('ACCEPT', 'ACCEPT'), false);
    assert.equal(qcOverrideReasonRequired('REJECT', 'REJECT'), false);
    assert.equal(qcOverrideReasonRequired('REJECT', 'ACCEPT'), true);
    assert.equal(qcOverrideReasonRequired('CONDITIONAL_ACCEPT', 'ACCEPT'), true);
    assert.equal(qcOverrideReasonRequired('SORTING', 'REJECT'), true);
});

test('formats zero Ac and falls back for missing thresholds', () => {
    assert.equal(formatAcRe({ ac: 0, re: 1 }), '0/1');
    assert.equal(formatAcRe(), '—');
});

test('uses the item that matches the scope and retains a label for older data', () => {
    const item = { material_id: 12, product_id: 9 };
    assert.equal(qcItemName('MATERIAL', item, 'Vật liệu Demo', 'Sản phẩm Demo'), 'Vật liệu Demo');
    assert.equal(qcItemName('OUTSOURCING', item, 'Vật liệu Demo', 'Sản phẩm Demo'), 'Sản phẩm Demo');
    assert.equal(qcItemName('PRODUCT', item), 'Sản phẩm #9');
});

function makeLine(overrides: Partial<QcInspectionLine> = {}): QcInspectionLine {
    return {
        id: 1,
        material_id: 10,
        product_id: null,
        material_name: 'Vật liệu Demo 01',
        uom: 'm',
        lot_qty: '100.000',
        defects_critical: 0,
        defects_major: 0,
        defects_minor: 0,
        suggested_result: 'REJECT',
        suggested_reason: null,
        accepted_qty: '80.000',
        rejected_qty: '20.000',
        criteria: [],
        checks: [],
        ...overrides,
    };
}

function makeInspection(overrides: Partial<QcReceiptInspection> = {}): QcReceiptInspection {
    return {
        id: 1,
        code: 'QC-261214-001',
        status: 'FAILED',
        goods_receipt_id: 5,
        goods_receipt_code: 'PNK-001',
        sampling_plan: { scope: 'MATERIAL', lines: {} },
        lines: [makeLine()],
        suggested_result: 'REJECT',
        final_result: 'REJECT',
        override_reason: null,
        confirmed_at: '2026-12-14T10:00:00.000Z',
        ...overrides,
    };
}

test('qcReturnDraftLines lists only lines with positive rejected quantity', () => {
    const inspection = makeInspection({
        lines: [
            makeLine({ id: 1, material_id: 10, material_name: 'Vật liệu Demo 01', lot_qty: '50.500', rejected_qty: '10.250', uom: 'kg' }),
            makeLine({ id: 2, material_id: 11, material_name: 'Vật liệu Demo 02', lot_qty: '30.000', rejected_qty: '0.000', uom: 'm' }),
            makeLine({ id: 3, material_id: 12, material_name: 'Vật liệu Demo 03', lot_qty: '20.000', rejected_qty: null, uom: 'cuộn' }),
        ],
    });
    assert.deepEqual(qcReturnDraftLines(inspection), [
        { line_id: 1, item_name: 'Vật liệu Demo 01', uom: 'kg', lot_qty: 50.5, rejected_qty: 10.25 },
    ]);
});

test('canCreateQcReturnDraft requires confirmation, returnable result, rejected qty, and update permission', () => {
    for (const final_result of ['REJECT', 'CONDITIONAL_ACCEPT', 'SORTING'] as const) {
        assert.equal(canCreateQcReturnDraft(makeInspection({ final_result }), true), true);
    }
    assert.equal(canCreateQcReturnDraft(makeInspection({ final_result: 'ACCEPT' }), true), false);
    assert.equal(canCreateQcReturnDraft(makeInspection({ final_result: null }), true), false);
    assert.equal(canCreateQcReturnDraft(makeInspection({ confirmed_at: null }), true), false);
    assert.equal(canCreateQcReturnDraft(makeInspection({ confirmed_at: undefined }), true), false);
    assert.equal(canCreateQcReturnDraft(makeInspection({ lines: [makeLine({ rejected_qty: 0 })] }), true), false);
    assert.equal(canCreateQcReturnDraft(makeInspection(), false), false);
});
