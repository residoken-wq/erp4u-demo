import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatCurrencyVND } from '../alertsHelper.ts';
import { buildSalesOrderSummary } from '../salesOrderDetailHelpers.ts';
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
    toFiniteNumber,
} from '../salesPayStockHelpers.ts';

describe('salesPayStockHelpers & salesOrderDetailHelpers edge cases', () => {
    it('toFiniteNumber accepts finite numeric inputs and rejects nullish, empty, boolean, and non-finite inputs', () => {
        assert.equal(toFiniteNumber(0), 0);
        assert.equal(toFiniteNumber('0'), 0);
        assert.equal(toFiniteNumber(' 42.5 '), 42.5);
        assert.equal(toFiniteNumber(-10), -10);

        for (const invalid of [undefined, null, '', true, false, NaN, Infinity, -Infinity, 'abc', {}]) {
            assert.equal(toFiniteNumber(invalid), null);
        }
    });

    it('summarizeOrderPayments falls back to history and handles legacy missing fields and zero totals', () => {
        const fallback = summarizeOrderPayments({
            totalAmount: 1_000_000,
            paymentSummary: null,
            history: [
                { type: 'INCOME', status: 'COMPLETED', allocated_amount: 600_000, amount: 800_000 },
                { type: 'INCOME', status: 'DRAFT', allocated_amount: 120_000, amount: 200_000 },
                { type: 'INCOME', status: 'DRAFT', amount: -50 },
                { type: 'EXPENSE', status: 'DRAFT', amount: 99_000 },
            ],
            historyLoaded: true,
            financeCanView: true,
            returnedOrderAmount: 100_000,
            returnRefundAmount: 50_000,
            creditedOrderAmount: 50_000,
        });

        assert.equal(fallback.totalOrderAmount, 1_000_000);
        assert.equal(fallback.paidCompletedAmount, 500_000);
        assert.equal(fallback.draftPendingAmount, 120_000);
        assert.equal(fallback.draftCount, 2);
        assert.equal(fallback.remainingAmount, 400_000);
        assert.equal(fallback.isCancelled, false);

        const zeroOrder = summarizeOrderPayments({
            totalAmount: 0,
            paymentSummary: undefined,
            history: null,
            historyLoaded: true,
            financeCanView: true,
        });
        assert.equal(zeroOrder.totalOrderAmount, 0);
        assert.equal(zeroOrder.paidCompletedAmount, 0);
        assert.equal(zeroOrder.draftPendingAmount, 0);
        assert.equal(zeroOrder.remainingAmount, 0);
    });

    it('computePaymentTransactionPreview handles null summaries, zero, negative, and invalid txAmount', () => {
        const missing = computePaymentTransactionPreview({
            paidCompletedAmount: null,
            remainingAmount: null,
            txAmount: '',
        });
        assert.deepEqual(missing, {
            txAmount: 0,
            afterPaid: null,
            afterRemaining: null,
            overpayment: 0,
        });

        const negative = computePaymentTransactionPreview({
            paidCompletedAmount: 100_000,
            remainingAmount: 200_000,
            txAmount: -500,
        });
        assert.deepEqual(negative, {
            txAmount: 0,
            afterPaid: 100_000,
            afterRemaining: 200_000,
            overpayment: 0,
        });
    });

    it('buildWarehouseStockQueries ignores non-combo child lines, invalid IDs, and empty inputs', () => {
        assert.deepEqual(buildWarehouseStockQueries([]), []);
        assert.deepEqual(
            buildWarehouseStockQueries([
                { productId: null },
                { productId: -3 },
                { productId: 1.5 },
                { productId: NaN },
                {
                    productId: 10,
                    isCombo: false,
                    comboComponents: [{ childProductId: 99, quantityPerCombo: 2 }],
                },
                {
                    productId: 10,
                    isCombo: true,
                    comboComponents: [
                        { childProductId: 20, quantityPerCombo: 2 },
                        { childProductId: 21, quantityPerCombo: null },
                    ],
                },
            ]),
            [{ item_type: 'PRODUCT', item_ids: '10,20' }],
        );
    });

    it('buildWarehouseStockBreakdown handles empty stocks, missing warehouses, KHO_MAU, and invalid combos', () => {
        assert.deepEqual(buildWarehouseStockBreakdown({ productId: 1, inventoryStocks: [] }), []);
        assert.deepEqual(
            buildWarehouseStockBreakdown({
                productId: 0,
                inventoryStocks: [{ item_type: 'PRODUCT', item_id: 0, warehouse_code: 'KHO_TP', quantity: 5 }],
            }),
            [],
        );
        assert.deepEqual(
            buildWarehouseStockBreakdown({
                isCombo: true,
                comboComponents: [{ childProductId: 0, quantityPerCombo: 1 }],
                inventoryStocks: [{ item_type: 'PRODUCT', item_id: 1, warehouse_code: 'KHO_TP', quantity: 5 }],
            }),
            [],
        );

        const fallbackNames = buildWarehouseStockBreakdown({
            productId: 5,
            inventoryStocks: [
                { item_type: 'PRODUCT', item_id: 5, warehouse_code: 'KHO_MAU', quantity: 50 },
                { item_type: 'PRODUCT', item_id: 5, warehouse_code: 'KHO_B', quantity: 4 },
                { item_type: 'PRODUCT', item_id: 5, warehouse_code: 'KHO_A', quantity: 4 },
            ],
        });
        assert.deepEqual(fallbackNames, [
            { warehouseCode: 'KHO_A', warehouseName: 'KHO_A', quantity: 4 },
            { warehouseCode: 'KHO_B', warehouseName: 'KHO_B', quantity: 4 },
        ]);
    });

    it('calculateAvailableStock, calculateDeliveryLineProgress, summarizeDeliveryLines, and getBookStockLockReason handle 0 and nullish boundaries', () => {
        assert.equal(calculateAvailableStock({ totalStock: null, bookingStock: -2, approvedBookingStock: undefined }), 0);

        const emptyLine = calculateDeliveryLineProgress({
            ordered: null,
            booked: undefined,
            pending: 0,
            delivered: 0,
            stock: null,
            stockLoaded: true,
            unit: null,
            unitPrice: null,
            warehouseStocks: null,
        });
        assert.equal(emptyLine.ordered, 0);
        assert.equal(emptyLine.remaining, 0);
        assert.equal(emptyLine.availableStock, 0);
        assert.equal(emptyLine.unit, '');
        assert.deepEqual(emptyLine.warehouseStocks, []);

        assert.equal(summarizeDeliveryLines([]).lineCount, 0);
        assert.equal(summarizeDeliveryLines([]).commonUnit, '');

        assert.match(
            getBookStockLockReason({
                canCreateSales: true,
                orderStatus: 'CANCELLED',
                remaining: 2,
                stockLoaded: true,
                availableStock: 5,
            }) || '',
            /đã hủy/,
        );
        assert.match(
            getBookStockLockReason({
                canCreateSales: true,
                orderStatus: 'COMPLETED',
                remaining: 2,
                stockLoaded: true,
                availableStock: 5,
            }) || '',
            /hoàn tất/,
        );
        assert.match(
            getBookStockLockReason({
                canCreateSales: true,
                orderStatus: 'SO_PENDING',
                bookingStatus: 'NONE',
                remaining: 2,
                stockLoaded: true,
                availableStock: 0,
            }) || '',
            /hiện có sẵn: 0/,
        );
    });

    it('buildOfficialExportSummary and sanitizePermissionMessage handle empty/mixed/array inputs', () => {
        assert.deepEqual(
            buildOfficialExportSummary({
                warehouseName: null,
                items: [
                    { sku: 'SP-01', quantity: 2, unit: 'Cái' },
                    { sku: 'SP-02', quantity: 3, unit: 'Hộp' },
                ],
            }),
            {
                warehouseName: 'Kho Thành Phẩm (Trung tâm)',
                lineCount: 2,
                totalQuantity: 5,
                unit: '',
            },
        );

        assert.equal(sanitizePermissionMessage(null, 'Lỗi mặc định'), 'Lỗi mặc định');
        assert.equal(sanitizePermissionMessage([], 'Lỗi mặc định'), 'Lỗi mặc định');
        assert.equal(sanitizePermissionMessage(['', '   '], 'Lỗi mặc định'), 'Lỗi mặc định');
        assert.equal(
            sanitizePermissionMessage(['Thiếu SALES:create', 'và CUSTOM:approve'], 'Lỗi'),
            'Thiếu tạo đơn bán / giao hàng, và thao tác tương ứng',
        );
        assert.equal(
            sanitizePermissionMessage('Thiếu can_view', 'Lỗi'),
            'Thiếu quyền thao tác',
        );
    });

    it('buildSalesOrderSummary handles missing order, zero-quantity items, and liveTotalAmount fallback', () => {
        const empty = buildSalesOrderSummary({});
        assert.equal(empty.orderValue, null);
        assert.equal(empty.paidAmount, null);
        assert.equal(empty.remainingAmount, null);
        assert.equal(empty.deliveredQuantity, null);
        assert.equal(empty.totalQuantity, null);
        assert.equal(empty.orderValueText, '—');
        assert.equal(empty.statusMeta.label, '—');

        const zeroQty = buildSalesOrderSummary({
            order: { id: 10, status: 'SO_PENDING' },
            items: [{ sku: 'SP-01', quantity: 0 }],
            liveTotalAmount: 0,
            deliveries: [{ status: 'PENDING_EXPORT', items: null }],
        });
        assert.equal(zeroQty.orderValue, 0);
        assert.equal(zeroQty.orderValueText, formatCurrencyVND(0));
        assert.equal(zeroQty.totalQuantity, null);
        assert.equal(zeroQty.deliveredQuantity, 0);
        assert.equal(zeroQty.deliveryProgressText, '—');
    });
});
