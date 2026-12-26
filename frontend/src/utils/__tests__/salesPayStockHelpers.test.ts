import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildOfficialExportSummary,
  buildWarehouseStockBreakdown,
  buildWarehouseStockQueries,
  calculateAvailableStock,
  calculateDeliveryLineProgress,
  computePaymentTransactionPreview,
  getBookStockLockReason,
  sanitizePermissionMessage,
  summarizeDeliveryLines,
  summarizeOrderPayments,
} from '../salesPayStockHelpers.ts';

describe('salesPayStockHelpers', () => {
  it('requests distinct line products and valid combo components only', () => {
    assert.deepEqual(buildWarehouseStockQueries([
      { productId: '5' },
      { productId: 6, isCombo: true, comboComponents: [
        { childProductId: 5, quantityPerCombo: 2 },
        { childProductId: '7', quantityPerCombo: '1' },
        { childProductId: 8, quantityPerCombo: 0 },
      ] },
    ]), [{ item_ids: '5,6,7', item_type: 'PRODUCT' }]);
    assert.deepEqual(buildWarehouseStockQueries([{}, { productId: 0 }]), []);
  });

  it('deduplicates before splitting requests at 200 IDs', () => {
    const lines = Array.from({ length: 200 }, (_, i) => ({ productId: i + 1 }));
    assert.deepEqual(buildWarehouseStockQueries([...lines, lines[0], { productId: 201 }]), [
      { item_ids: lines.map(line => line.productId).join(','), item_type: 'PRODUCT' },
      { item_ids: '201', item_type: 'PRODUCT' },
    ]);
  });

  it('separates COMPLETED payments from DRAFT receipts and handles missing data with null', () => {
    const summary = summarizeOrderPayments({
      totalAmount: 1_000_000,
      paymentSummary: {
        total_amount: 1_000_000,
        paid_amount: 300_000,
        remaining_amount: 700_000,
      },
      history: [
        { type: 'INCOME', status: 'COMPLETED', amount: 300_000 },
        { type: 'INCOME', status: 'DRAFT', amount: 250_000 },
        { type: 'INCOME', status: 'DRAFT', amount: 150_000 },
      ],
      historyLoaded: true,
      financeCanView: true,
    });

    assert.equal(summary.totalOrderAmount, 1_000_000);
    assert.equal(summary.paidCompletedAmount, 300_000);
    assert.equal(summary.draftPendingAmount, 400_000);
    assert.equal(summary.draftCount, 2);
    assert.equal(summary.remainingAmount, 700_000);

    const missing = summarizeOrderPayments({
      totalAmount: null,
      paymentSummary: null,
      history: [],
      historyLoaded: false,
      financeCanView: false,
    });
    assert.equal(missing.totalOrderAmount, null);
    assert.equal(missing.paidCompletedAmount, null);
    assert.equal(missing.draftPendingAmount, null);
    assert.equal(missing.remainingAmount, null);
  });

  it('computes payment modal preview diff and overpayment', () => {
    const normal = computePaymentTransactionPreview({
      paidCompletedAmount: 300_000,
      remainingAmount: 700_000,
      txAmount: 200_000,
    });
    assert.equal(normal.afterPaid, 500_000);
    assert.equal(normal.afterRemaining, 500_000);
    assert.equal(normal.overpayment, 0);

    const over = computePaymentTransactionPreview({
      paidCompletedAmount: 300_000,
      remainingAmount: 700_000,
      txAmount: 850_000,
    });
    assert.equal(over.afterPaid, 1_150_000);
    assert.equal(over.afterRemaining, 0);
    assert.equal(over.overpayment, 150_000);
  });

  it('calculates per-line remaining quantities and separates quantity vs money totals', () => {
    const line1 = calculateDeliveryLineProgress({
      ordered: 10,
      booked: 6,
      pending: 2,
      delivered: 3,
      stock: 8,
      stockLoaded: true,
      unit: 'Cái',
      unitPrice: 100_000,
      warehouseStocks: [{ warehouse_code: 'KHO_TP', quantity: 8 }],
    });
    assert.equal(line1.remaining, 5);
    assert.equal(line1.availableStock, 8);
    assert.equal(line1.warehouseStocks.length, 1);
    assert.equal(line1.totalVal, 1_000_000);
    assert.equal(line1.deliveredVal, 300_000);
    assert.equal(line1.remainingVal, 500_000);

    const line2 = calculateDeliveryLineProgress({
      ordered: 4,
      booked: 0,
      pending: 0,
      delivered: 4,
      stock: 0,
      stockLoaded: false,
      unit: 'Cái',
      unitPrice: 50_000,
    });
    assert.equal(line2.remaining, 0);
    assert.equal(line2.availableStock, null);

    const totals = summarizeDeliveryLines([line1, line2]);
    assert.equal(totals.totalOrdered, 14);
    assert.equal(totals.totalBooked, 6);
    assert.equal(totals.totalPending, 2);
    assert.equal(totals.totalDelivered, 7);
    assert.equal(totals.totalRemaining, 5);
    assert.equal(totals.totalAmount, 1_200_000);
    assert.equal(totals.deliveredAmount, 500_000);
    assert.equal(totals.remainingAmount, 500_000);
    assert.equal(totals.commonUnit, 'Cái');
  });

  it('returns clear lock reasons for Book stock button without raw permission codes', () => {
    const noPerm = getBookStockLockReason({
      canCreateSales: false,
      orderStatus: 'CONFIRMED',
      bookingStatus: 'NONE',
      remaining: 5,
      stockLoaded: true,
      availableStock: 10,
    });
    assert.ok(noPerm && !/SALES:/.test(noPerm));

    const noWarehouse = getBookStockLockReason({
      canCreateSales: true,
      orderStatus: 'CONFIRMED',
      bookingStatus: 'NONE',
      remaining: 5,
      stockLoaded: true,
      availableStock: 10,
      requireWarehouse: true,
      warehouseSelected: false,
    });
    assert.match(noWarehouse || '', /Chưa chọn kho/);

    const lowStock = getBookStockLockReason({
      canCreateSales: true,
      orderStatus: 'CONFIRMED',
      bookingStatus: 'NONE',
      remaining: 5,
      stockLoaded: true,
      availableStock: 2,
    });
    assert.match(lowStock || '', /Không đủ tồn kho/);

    const ok = getBookStockLockReason({
      canCreateSales: true,
      orderStatus: 'CONFIRMED',
      bookingStatus: 'NONE',
      remaining: 5,
      stockLoaded: true,
      availableStock: 5,
    });
    assert.equal(ok, null);
  });

  it('builds official export confirmation summary and sanitizes raw permission codes', () => {
    const exportSummary = buildOfficialExportSummary({
      warehouseName: 'Kho Thành Phẩm (Trung tâm)',
      items: [
        { sku: 'SP-01', quantity: 3, unit: 'Bộ' },
        { sku: 'SP-02', quantity: 0, unit: 'Bộ' },
        { sku: 'SP-03', quantity: 7, unit: 'Bộ' },
      ],
    });
    assert.equal(exportSummary.warehouseName, 'Kho Thành Phẩm (Trung tâm)');
    assert.equal(exportSummary.lineCount, 2);
    assert.equal(exportSummary.totalQuantity, 10);
    assert.equal(exportSummary.unit, 'Bộ');

    const msg1 = sanitizePermissionMessage('Cần quyền PRODUCT:view để chọn mẫu đóng gói.', 'Lỗi');
    assert.equal(msg1.includes('PRODUCT:view'), false);
    assert.match(msg1, /xem danh mục sản phẩm/);

    const msg2 = sanitizePermissionMessage('Forbidden resource', 'Lỗi mặc định');
    assert.equal(msg2, 'Bạn không có quyền thực hiện thao tác này.');
  });

  it('returns null remainingAmount and cancelled hint for CANCELLED orders', () => {
    const cancelled = summarizeOrderPayments({
      orderStatus: 'CANCELLED',
      totalAmount: 1_000_000,
      paymentSummary: {
        total_amount: 1_000_000,
        paid_amount: 0,
        remaining_amount: 1_000_000,
      },
      history: [],
      historyLoaded: true,
      financeCanView: true,
    });

    assert.equal(cancelled.totalOrderAmount, 1_000_000);
    assert.equal(cancelled.paidCompletedAmount, 0);
    assert.equal(cancelled.remainingAmount, null);
    assert.equal(cancelled.isCancelled, true);
    assert.equal(cancelled.remainingHint, 'Đơn đã huỷ');

    const active = summarizeOrderPayments({
      orderStatus: 'CONFIRMED',
      totalAmount: 1_000_000,
      paymentSummary: {
        total_amount: 1_000_000,
        paid_amount: 0,
        remaining_amount: 1_000_000,
      },
      history: [],
      historyLoaded: true,
      financeCanView: true,
    });

    assert.equal(active.remainingAmount, 1_000_000);
    assert.equal(active.isCancelled, false);
    assert.equal(active.remainingHint, null);
  });

  it('computes available stock matching backend bookItems (subtracts temporary booking_stock) and locks Book button', () => {
    // Review example: total 10, approved 0, temporary booking 8 => available 2
    const available = calculateAvailableStock({
      totalStock: 10,
      approvedBookingStock: 0,
      bookingStock: 8,
    });
    assert.equal(available, 2);

    const lockReason = getBookStockLockReason({
      canCreateSales: true,
      orderStatus: 'CONFIRMED',
      bookingStatus: 'NONE',
      remaining: 5,
      stockLoaded: true,
      availableStock: available,
    });
    assert.match(lockReason || '', /có sẵn 2, cần giữ 5/);

    // When approved exceeds temporary, uses Math.max(booking_stock, approved_booking_stock)
    assert.equal(
      calculateAvailableStock({
        totalStock: 10,
        approvedBookingStock: 6,
        bookingStock: 4,
      }),
      4,
    );
  });

  it('builds per-warehouse breakdown from inventory stocks excluding sample warehouses', () => {
    const breakdown = buildWarehouseStockBreakdown({
      productId: 42,
      inventoryStocks: [
        { item_type: 'PRODUCT', item_id: 42, warehouse_code: 'KHO_TP', quantity: 10 },
        { item_type: 'PRODUCT', item_id: 42, warehouse_code: 'KHO_BTP', quantity: 3 },
        { item_type: 'PRODUCT', item_id: 42, warehouse_code: 'KHO_MAU', quantity: 99 },
        { item_type: 'PRODUCT', item_id: 42, warehouse_code: 'KHO_LOI', quantity: 0 },
        { item_type: 'MATERIAL', item_id: 42, warehouse_code: 'KHO_NPL', quantity: 50 },
      ],
      warehouses: [
        { code: 'KHO_TP', name: 'Kho Thành Phẩm', type: 'NORMAL' },
        { code: 'KHO_BTP', name: 'Kho Bán Thành Phẩm', type: 'NORMAL' },
        { code: 'KHO_MAU', name: 'Kho Mẫu', type: 'SAMPLE' },
      ],
    });

    assert.deepEqual(breakdown, [
      { warehouseCode: 'KHO_TP', warehouseName: 'Kho Thành Phẩm', quantity: 10 },
      { warehouseCode: 'KHO_BTP', warehouseName: 'Kho Bán Thành Phẩm', quantity: 3 },
    ]);

    const comboBreakdown = buildWarehouseStockBreakdown({
      isCombo: true,
      comboComponents: [
        { childProductId: 10, quantityPerCombo: 2 },
        { childProductId: 11, quantityPerCombo: 1 },
      ],
      inventoryStocks: [
        { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 9 },
        { item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_TP', quantity: 3 },
        { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_BTP', quantity: 4 },
      ],
      warehouses: [
        { code: 'KHO_TP', name: 'Kho Thành Phẩm', type: 'NORMAL' },
        { code: 'KHO_BTP', name: 'Kho Bán Thành Phẩm', type: 'NORMAL' },
      ],
    });

    assert.deepEqual(comboBreakdown, [
      { warehouseCode: 'KHO_TP', warehouseName: 'Kho Thành Phẩm', quantity: 3 },
    ]);
  });
});
