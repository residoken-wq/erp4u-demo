import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PURCHASE_ORDER_STATUS } from '../bodFollowUpViews.ts';
import {
    computePortalPurchaseTotals, newSupplierRequest, portalAmountRows,
    getPortalPurchaseColumnVisibility,
    getPrintDesignTypeMeta,
    getRecruitmentInterviewStatus,
    getRecruitmentJobTypeLabel,
    getSupplierPortalPoStatus,
    getSupplierPortalQcStatus,
} from '../supplierPortalHelpers.ts';

test('getSupplierPortalPoStatus reuses PURCHASE_ORDER_STATUS and keeps unknown codes intact', () => {
    for (const [code, expected] of Object.entries(PURCHASE_ORDER_STATUS)) {
        assert.deepEqual(getSupplierPortalPoStatus(code), expected);
    }
    assert.deepEqual(getSupplierPortalPoStatus('PARTIAL_DELIVERED'), { color: 'orange', label: 'Giao 1 phần' });
    assert.deepEqual(getSupplierPortalPoStatus('CONFIRMED'), { color: 'purple', label: 'Đã xác nhận' });
    assert.deepEqual(getSupplierPortalPoStatus('UNKNOWN_CODE'), { color: 'default', label: 'UNKNOWN_CODE' });
    assert.deepEqual(getSupplierPortalPoStatus('toString'), { color: 'default', label: 'toString' });
    assert.deepEqual(getSupplierPortalPoStatus(''), { color: 'default', label: '-' });
    assert.deepEqual(getSupplierPortalPoStatus(null), { color: 'default', label: '-' });
});

test('getSupplierPortalQcStatus maps QC statuses to Vietnamese labels and keeps unknown codes intact', () => {
    assert.deepEqual(getSupplierPortalQcStatus('PASSED'), { color: 'success', label: 'Đạt' });
    assert.deepEqual(getSupplierPortalQcStatus('FAILED'), { color: 'error', label: 'Không đạt' });
    assert.deepEqual(getSupplierPortalQcStatus('CONDITIONAL'), { color: 'warning', label: 'Đạt có điều kiện' });
    assert.deepEqual(getSupplierPortalQcStatus('IN_PROGRESS'), { color: 'processing', label: 'Đang kiểm' });
    assert.deepEqual(getSupplierPortalQcStatus('PENDING'), { color: 'default', label: 'Chờ kiểm' });
    assert.deepEqual(getSupplierPortalQcStatus('RECHECK'), { color: 'default', label: 'RECHECK' });
    assert.deepEqual(getSupplierPortalQcStatus(undefined), { color: 'default', label: '-' });
});

test('getRecruitmentInterviewStatus, getRecruitmentJobTypeLabel, and getPrintDesignTypeMeta translate known codes and preserve unknown codes', () => {
    assert.deepEqual(getRecruitmentInterviewStatus('PASS'), { color: 'green', label: 'Đạt' });
    assert.deepEqual(getRecruitmentInterviewStatus('FAIL'), { color: 'red', label: 'Không đạt' });
    assert.deepEqual(getRecruitmentInterviewStatus('PENDING'), { color: 'blue', label: 'Chờ kết quả' });
    assert.deepEqual(getRecruitmentInterviewStatus('CANCELED'), { color: 'default', label: 'Đã hủy' });
    assert.deepEqual(getRecruitmentInterviewStatus('CUSTOM'), { color: 'blue', label: 'CUSTOM' });

    assert.equal(getRecruitmentJobTypeLabel('FULL_TIME'), 'Toàn thời gian');
    assert.equal(getRecruitmentJobTypeLabel('PART_TIME'), 'Bán thời gian');
    assert.equal(getRecruitmentJobTypeLabel('INTERN'), 'Thực tập');
    assert.equal(getRecruitmentJobTypeLabel('FREELANCE'), 'Cộng tác viên');
    assert.equal(getRecruitmentJobTypeLabel('CONTRACT'), 'CONTRACT');
    assert.equal(getRecruitmentJobTypeLabel(null), '');

    assert.deepEqual(getPrintDesignTypeMeta('PRINT'), { color: 'blue', label: 'In ấn' });
    assert.deepEqual(getPrintDesignTypeMeta('EMBROIDERY'), { color: 'purple', label: 'Thêu' });
    assert.deepEqual(getPrintDesignTypeMeta('LASER'), { color: 'purple', label: 'LASER' });
});

test('getPortalPurchaseColumnVisibility hides blank columns only on mobile (< 768px)', () => {
    const emptyItems = [
        { id: 1, description: '', product: { processing_description: null } },
        { id: 2, description: '   ', product: { processing_description: '' } },
    ];
    assert.deepEqual(getPortalPurchaseColumnVisibility(emptyItems, false), {
        showProcessStep: true,
        showProcessingDescription: true,
    });
    assert.deepEqual(getPortalPurchaseColumnVisibility(emptyItems, true), {
        showProcessStep: false,
        showProcessingDescription: false,
    });

    const partialItems = [
        { id: 1, description: 'May cổ áo', product: { processing_description: '' } },
        { id: 2, description: '', product: {} },
    ];
    assert.deepEqual(getPortalPurchaseColumnVisibility(partialItems, true), {
        showProcessStep: true,
        showProcessingDescription: false,
    });

    const fullItems = [
        { id: 1, description: '', product: { processing_description: 'Ủi phẳng' } },
    ];
    assert.deepEqual(getPortalPurchaseColumnVisibility(fullItems, true), {
        showProcessStep: false,
        showProcessingDescription: true,
    });

    assert.deepEqual(getPortalPurchaseColumnVisibility([], true), {
        showProcessStep: false,
        showProcessingDescription: false,
    });
});

test('computePortalPurchaseTotals sums subtotal and actual_subtotal safely', () => {
    assert.deepEqual(
        computePortalPurchaseTotals([
            { subtotal: '150000', actual_subtotal: 100000 },
            { subtotal: 50000, actual_subtotal: null },
        ]),
        { total: 200000, actualTotal: 100000 },
    );
    assert.deepEqual(computePortalPurchaseTotals(undefined), { total: 0, actualTotal: 0 });
});

test('tổng đơn chỉ tách dòng khi khác tiền hàng', () => {
    const goods = { label: 'Cộng tiền hàng', value: 100 };
    assert.deepEqual(portalAmountRows(100, '100'), [goods]);
    assert.deepEqual(portalAmountRows(100, 0), [goods, { label: 'Thuế/khác', value: -100 }, { label: 'Tổng đơn', value: 0 }]);
});

test('mỗi lần mở biểu mẫu có một UUID dùng cho các lần gửi lại', () => {
    for (const action of ['UPDATE_PROGRESS', 'SUBMIT_QC'] as const) {
        const form = newSupplierRequest(action);
        const submit = () => ({ ...form, note: 'Demo' });
        const first = submit();
        assert.equal(first.action, action);
        assert.match(first.client_request_id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
        assert.deepEqual(submit(), first);
        assert.notEqual(newSupplierRequest(action).client_request_id, first.client_request_id);
    }
});
