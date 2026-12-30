import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatCurrencyVND } from '../alertsHelper.ts';
import { salesOrderStatus } from '../salesOrderStatus.ts';
import {
  buildSalesOrderSummary,
  shouldSendOrderItems,
  getSalesOrderStatusMeta,
  hasOrderReturnsOrAllowed,
  normalizeSalesOrderTabKey,
  shouldResetDetailTab,
  shouldShowOrderDetailFooter,
  shouldShowProductionSampleTab,
} from '../salesOrderDetailHelpers.ts';

describe('shouldResetDetailTab', () => {
  it('page: giữ tab khi tải lại cùng id, reset khi mở mới hoặc đổi id', () => {
    assert.equal(shouldResetDetailTab(null, { id: 1, open: true }, true), true);
    assert.equal(shouldResetDetailTab({ id: 1, open: true }, { id: 1, open: true }, true), false);
    assert.equal(shouldResetDetailTab({ id: 1, open: true }, { id: 2, open: true }, true), true);
  });
  it('ngăn kéo: giữ tab khi tải lại cùng id, reset khi mở mới (prev null) hoặc đổi id', () => {
    assert.equal(shouldResetDetailTab({ id: 1, open: true }, { id: 1, open: true }, false), false);
    assert.equal(shouldResetDetailTab(null, { id: 1, open: true }, false), true);
    assert.equal(shouldResetDetailTab({ id: 1, open: true }, { id: 2, open: true }, false), true);
  });
});

describe('shouldSendOrderItems', () => {
  const line = { sku: 'Demo-01', quantity: '2', unit_price: '500.00', price_ranges: [{ quantity: '3', unit_price: '400' }] };

  it('bỏ items khi chỉ khác kiểu số, giá trị trống hoặc key giao diện', () => {
    assert.equal(shouldSendOrderItems([line], [{
      ...line, key: 1, quantity: 2, unit_price: 500, discount: 0, vat_content: '',
      price_ranges: [{ quantity: 3, unit_price: 400 }],
    }]), false);
  });

  it('gửi items khi thêm, xoá, đổi thứ tự hoặc sửa nội dung dòng', () => {
    assert.ok(shouldSendOrderItems([], [line]));
    assert.ok(shouldSendOrderItems([line], []));
    const second = { ...line, quantity: '3' };
    assert.ok(shouldSendOrderItems([line, second], [second, line]));
    for (const change of [
      { sku: 'Demo-02' }, { quantity: 3 }, { unit_price: 600 }, { discount_rate: 5 },
      { vat_rate: 10 }, { vat_content: 'Demo' }, { customer_note: 'Demo' },
      { internal_note: 'Demo' }, { image_url: 'demo.png' }, { sample_image: 'demo.png' },
      { price_ranges: [{ quantity: 3, unit_price: 350 }] },
    ]) assert.ok(shouldSendOrderItems([line], [{ ...line, ...change }]));
  });
});

describe('buildSalesOrderSummary', () => {
  it('xoá hết dòng thì không rơi về tổng đã lưu, chỉ còn phí/thuế đang sửa', () => {
    const order = { total_amount: 1000, paid_amount: 200, remaining_debt: 800, items: [{ quantity: 2 }] };
    const noFee = buildSalesOrderSummary({ order, items: [], liveTotalAmount: 0 });
    assert.equal(noFee.orderValue, 0);
    assert.equal(noFee.remainingAmount, 0);
    assert.equal(noFee.paidAmount, 200);
    const shipOnly = buildSalesOrderSummary({ order, items: [], liveTotalAmount: 300 });
    assert.equal(shipOnly.orderValue, 300);
    assert.equal(shipOnly.remainingAmount, 100);
    const noLive = buildSalesOrderSummary({ order, items: [] });
    assert.equal(noLive.orderValue, 0);
  });

  it('dùng tổng đã lưu khi chưa khởi tạo dòng', () => {
    const order = { total_amount: 1000, paid_amount: 200, items: [{ quantity: 2 }] };
    for (const items of [undefined, null]) {
      const summary = buildSalesOrderSummary({ order, items, liveTotalAmount: 0 });
      assert.equal(summary.orderValue, 1000);
      assert.equal(summary.remainingAmount, 800);
    }
  });

  it('computes summary for an unpaid order (đơn chưa thu)', () => {
    const summary = buildSalesOrderSummary({
      order: {
        id: 1,
        status: 'SO_PENDING',
        total_amount: 1_500_000,
        paid_amount: 0,
      },
      items: [
        { sku: 'SP-01', quantity: 4 },
        { sku: 'SP-02', quantity: 6 },
      ],
      deliveries: [],
    });

    assert.equal(summary.orderValue, 1_500_000);
    assert.equal(summary.paidAmount, 0);
    assert.equal(summary.remainingAmount, 1_500_000);
    assert.equal(summary.deliveredQuantity, 0);
    assert.equal(summary.totalQuantity, 10);
    assert.equal(summary.orderValueText, formatCurrencyVND(1_500_000));
    assert.equal(summary.paidAmountText, formatCurrencyVND(0));
    assert.equal(summary.remainingAmountText, formatCurrencyVND(1_500_000));
    assert.equal(summary.deliveryProgressText, '0/10');
    assert.equal(summary.statusMeta.label, salesOrderStatus('SO_PENDING').label);
  });

  it('computes summary for a partially paid order (thu một phần) using payments and deliveries', () => {
    const summary = buildSalesOrderSummary({
      order: {
        id: 2,
        status: 'PARTIAL_DELIVERY',
        total_amount: 2_000_000,
      },
      items: [{ sku: 'SP-01', quantity: 10 }],
      payments: [
        { type: 'INCOME', status: 'COMPLETED', amount: 800_000 },
        { type: 'INCOME', status: 'DRAFT', amount: 500_000 },
      ],
      deliveries: [
        { status: 'DRAFT', items: [{ sku: 'SP-01', quantity: 3 }] },
        { status: 'PENDING_EXPORT', items: [{ sku: 'SP-01', quantity: 2 }] },
        { status: 'SHIPPED', items: [{ sku: 'SP-01', quantity: 4 }] },
      ],
    });

    assert.equal(summary.orderValue, 2_000_000);
    assert.equal(summary.paidAmount, 800_000);
    assert.equal(summary.remainingAmount, 1_200_000);
    assert.equal(summary.deliveredQuantity, 4);
    assert.equal(summary.totalQuantity, 10);
    assert.equal(summary.orderValueText, formatCurrencyVND(2_000_000));
    assert.equal(summary.paidAmountText, formatCurrencyVND(800_000));
    assert.equal(summary.remainingAmountText, formatCurrencyVND(1_200_000));
    assert.equal(summary.deliveryProgressText, '4/10');
    assert.equal(summary.statusMeta.label, salesOrderStatus('PARTIAL_DELIVERY').label);
  });

  it('computes summary for a fully paid order (thu đủ) and clamps remaining to 0', () => {
    const summary = buildSalesOrderSummary({
      order: {
        id: 3,
        status: 'COMPLETED',
        total_amount: 3_000_000,
        returned_amount: 200_000,
        paid_amount: 2_900_000,
      },
      items: [{ sku: 'SP-01', quantity: 5 }],
      deliveries: [{ status: 'DELIVERED', items: [{ sku: 'SP-01', quantity: 5 }] }],
    });

    assert.equal(summary.orderValue, 3_000_000);
    assert.equal(summary.paidAmount, 2_900_000);
    assert.equal(summary.remainingAmount, 0);
    assert.equal(summary.remainingAmountText, formatCurrencyVND(0));
    assert.equal(summary.deliveryProgressText, '5/5');
    assert.equal(summary.statusMeta.label, salesOrderStatus('COMPLETED').label);
  });

  it('renders em-dash (—) instead of 0 when delivery or payment data is missing (thiếu dữ liệu giao)', () => {
    const summary = buildSalesOrderSummary({
      order: {
        id: 4,
        status: 'SO_PENDING',
        total_amount: 1_250_000,
      },
      items: [{ sku: 'SP-01', quantity: 8 }],
    });

    assert.equal(summary.orderValueText, formatCurrencyVND(1_250_000));
    assert.equal(summary.paidAmount, null);
    assert.equal(summary.remainingAmount, null);
    assert.equal(summary.deliveredQuantity, null);
    assert.equal(summary.paidAmountText, '—');
    assert.equal(summary.remainingAmountText, '—');
    assert.equal(summary.deliveryProgressText, '—');
  });

  it('renders em-dash when items are missing even if deliveries are loaded', () => {
    const summary = buildSalesOrderSummary({
      order: {
        id: 5,
        status: 'IN_PRODUCTION',
        total_amount: 500_000,
        paid_amount: 0,
      },
      items: [],
      deliveries: [],
    });

    assert.equal(summary.totalQuantity, null);
    assert.equal(summary.deliveryProgressText, '—');
  });

  it('matches delivered quantity by order SKU and caps it at the ordered quantity', () => {
    const summary = buildSalesOrderSummary({
      order: { id: 7, status: 'PARTIAL_DELIVERY', total_amount: 1_000_000, paid_amount: 0 },
      items: [
        { sku: 'SP-01', quantity: 4 },
        { sku: 'SP-02', quantity: 6 },
      ],
      deliveries: [
        { status: 'SHIPPED', items: [{ sku: 'SP-01', quantity: 5 }, { sku: 'KHAC-99', quantity: 3 }] },
        { status: 'DELIVERING', items: [{ sku: 'SP-02', quantity: 2 }] },
        { status: 'CANCELLED', items: [{ sku: 'SP-02', quantity: 4 }] },
      ],
    });

    assert.equal(summary.deliveredQuantity, 6);
    assert.equal(summary.deliveryProgressText, '6/10');
  });

  it('shows em-dash for remaining amount on cancelled orders (đơn đã huỷ)', () => {
    const summary = buildSalesOrderSummary({
      order: { id: 8, status: 'CANCELLED', total_amount: 10_000_000, paid_amount: 0 },
      items: [{ sku: 'SP-01', quantity: 2 }],
    });

    assert.equal(summary.remainingAmount, null);
    assert.equal(summary.remainingAmountText, '—');
    assert.equal(summary.paidAmountText, formatCurrencyVND(0));
    assert.equal(summary.statusMeta.label, salesOrderStatus('CANCELLED').label);
  });

  it('keeps full digits without abbreviation and shows dashes for quotations', () => {
    const summary = buildSalesOrderSummary({
      order: {
        id: 6,
        status: 'QUOTATION',
        total_amount: 125_000_000,
        paid_amount: 0,
        issued_quantity: 0,
      },
      items: [{ sku: 'SP-01', quantity: 2 }],
      isQuotation: true,
    });

    assert.equal(summary.orderValueText, formatCurrencyVND(125_000_000));
    assert.ok(!summary.orderValueText.includes('tr') && !summary.orderValueText.includes('k'));
    assert.equal(summary.paidAmountText, '—');
    assert.equal(summary.remainingAmountText, '—');
    assert.equal(summary.deliveryProgressText, '—');
    assert.equal(summary.statusMeta.label, salesOrderStatus('QUOTATION').label);
  });
});

describe('salesOrderDetailHelpers tab, footer, and visibility rules', () => {
  it('shows footer only on editable form tabs', () => {
    assert.equal(shouldShowOrderDetailFooter('1'), true);
    assert.equal(shouldShowOrderDetailFooter('invoice'), true);
    assert.equal(shouldShowOrderDetailFooter('3'), true);

    assert.equal(shouldShowOrderDetailFooter('2'), false);
    assert.equal(shouldShowOrderDetailFooter('4'), false);
    assert.equal(shouldShowOrderDetailFooter('5'), false);
    assert.equal(shouldShowOrderDetailFooter('sample_images'), false);
    assert.equal(shouldShowOrderDetailFooter('quotation_history'), false);
    assert.equal(shouldShowOrderDetailFooter('activity_logs'), false);
    assert.equal(shouldShowOrderDetailFooter('returns'), false);
  });

  it('normalizes legacy merged tab keys to their new group tab', () => {
    assert.deepEqual(normalizeSalesOrderTabKey('5'), { tabKey: '4' });
    assert.deepEqual(normalizeSalesOrderTabKey('activity_logs'), {
      tabKey: 'quotation_history',
      historySegment: 'activity',
    });
    assert.deepEqual(normalizeSalesOrderTabKey('returns'), { tabKey: 'returns' });
  });

  it('gates Mẫu SX and Trả hàng tabs by order data/permissions', () => {
    // Mẫu SX luôn hiện cho đơn đã lưu (kể cả chưa có ảnh mẫu) để thêm/duyệt mẫu.
    assert.equal(shouldShowProductionSampleTab({ id: 1, status: 'SO_PENDING' }), true);
    assert.equal(shouldShowProductionSampleTab({ id: 1, status: 'SO_PENDING' }, false), true);
    assert.equal(shouldShowProductionSampleTab({ id: 2, status: 'QUOTATION' }, true), false);
    assert.equal(shouldShowProductionSampleTab(null), false);
    assert.equal(shouldShowProductionSampleTab({ status: 'SO_PENDING' }), false);

    assert.equal(hasOrderReturnsOrAllowed({ return_progress_status: 'NONE' }, false), false);
    assert.equal(hasOrderReturnsOrAllowed({ return_progress_status: 'NONE', reserved_quantity: 5 }, false), false);
    assert.equal(hasOrderReturnsOrAllowed({ return_progress_status: 'PARTIAL_RETURNED' }, false), true);
    assert.equal(hasOrderReturnsOrAllowed({ returned_amount: 1000 }, false), true);
    assert.equal(hasOrderReturnsOrAllowed({ status: 'DELIVERED' }, true), true);
  });

  it('maps order statuses to Vietnamese labels', () => {
    assert.equal(getSalesOrderStatusMeta('SO_PENDING').label, 'Chờ xác nhận');
    assert.equal(getSalesOrderStatusMeta('SO_CONFIRMED').label, 'Đã xác nhận');
    assert.equal(getSalesOrderStatusMeta('IN_PRODUCTION').label, 'Đang SX');
    assert.equal(getSalesOrderStatusMeta('COMPLETED').label, salesOrderStatus('COMPLETED').label);
    assert.equal(getSalesOrderStatusMeta('CUSTOM').label, 'Tùy chỉnh');
    assert.equal(getSalesOrderStatusMeta('UNKNOWN_X').label, 'UNKNOWN_X');
    assert.equal(getSalesOrderStatusMeta(null).label, '—');
  });
});
