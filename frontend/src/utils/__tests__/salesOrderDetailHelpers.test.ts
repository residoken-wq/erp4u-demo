import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatCurrencyVND } from '../alertsHelper.ts';
import { salesOrderStatus } from '../salesOrderStatus.ts';
import {
  buildSalesOrderSummary,
  getSalesOrderStatusMeta,
  hasOrderProductionSample,
  hasOrderReturnsOrAllowed,
  normalizeSalesOrderTabKey,
  shouldShowOrderDetailFooter,
} from '../salesOrderDetailHelpers.ts';

describe('buildSalesOrderSummary', () => {
  it('computes summary for an unpaid order (đơn chưa thu)', () => {
    const summary = buildSalesOrderSummary({
      order: {
        id: 1,
        status: 'SO_PENDING',
        total_amount: 1_500_000,
        paid_amount: 0,
        issued_quantity: 0,
      },
      items: [
        { sku: 'SP-01', quantity: 4 },
        { sku: 'SP-02', quantity: 6 },
      ],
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
        issued_quantity: 5,
      },
      items: [{ sku: 'SP-01', quantity: 5 }],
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

  it('renders em-dash when items are missing even if issued_quantity is present', () => {
    const summary = buildSalesOrderSummary({
      order: {
        id: 5,
        status: 'IN_PRODUCTION',
        total_amount: 500_000,
        paid_amount: 0,
        issued_quantity: 0,
      },
      items: [],
    });

    assert.equal(summary.totalQuantity, null);
    assert.equal(summary.deliveryProgressText, '—');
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
    assert.equal(hasOrderProductionSample({ status: 'SO_PENDING' }), false);
    assert.equal(hasOrderProductionSample({ approved_sample_images: ['https://example.com/1.png'] }), true);
    assert.equal(hasOrderProductionSample({ is_production_sample_approved: true }), true);
    assert.equal(hasOrderProductionSample({ items: [{ sample_image: 'https://example.com/2.png' }] }), true);

    assert.equal(hasOrderReturnsOrAllowed({ return_progress_status: 'NONE' }, false), false);
    assert.equal(hasOrderReturnsOrAllowed({ return_progress_status: 'PARTIAL_RETURNED' }, false), true);
    assert.equal(hasOrderReturnsOrAllowed({ returned_amount: 1000 }, false), true);
    assert.equal(hasOrderReturnsOrAllowed({ status: 'DELIVERED' }, true), true);
  });

  it('maps order statuses to Vietnamese labels', () => {
    assert.equal(getSalesOrderStatusMeta('SO_PENDING').label, 'Mới');
    assert.equal(getSalesOrderStatusMeta('IN_PRODUCTION').label, 'Đang SX');
    assert.equal(getSalesOrderStatusMeta('COMPLETED').label, salesOrderStatus('COMPLETED').label);
    assert.equal(getSalesOrderStatusMeta('CUSTOM').label, 'Tùy chỉnh');
    assert.equal(getSalesOrderStatusMeta('UNKNOWN_X').label, 'UNKNOWN_X');
    assert.equal(getSalesOrderStatusMeta(null).label, '—');
  });
});
