import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isOrderRefundItem,
  summarizeOrderPaymentHistory,
  type OrderPaymentHistoryItem,
} from '../orderPayment.ts';

describe('orderPayment', () => {
  describe('isOrderRefundItem', () => {
    it('returns true for EXPENSE with SALES_REFUND reference_type (case-insensitive)', () => {
      assert.equal(isOrderRefundItem({ type: 'EXPENSE', reference_type: 'SALES_REFUND' }), true);
      assert.equal(isOrderRefundItem({ type: 'EXPENSE', reference_type: 'sales_refund' }), true);
      assert.equal(isOrderRefundItem({ type: 'EXPENSE', reference_type: 'Sales_Refund' }), true);
    });

    it('returns false for non-refund items and nullish inputs', () => {
      assert.equal(isOrderRefundItem(null), false);
      assert.equal(isOrderRefundItem(undefined), false);
      assert.equal(isOrderRefundItem({}), false);
      assert.equal(isOrderRefundItem({ type: 'INCOME', reference_type: 'SALES_REFUND' }), false);
      assert.equal(isOrderRefundItem({ type: 'EXPENSE', reference_type: '' }), false);
      assert.equal(isOrderRefundItem({ type: 'EXPENSE', reference_type: null }), false);
      assert.equal(isOrderRefundItem({ type: 'EXPENSE', reference_type: 'OTHER' }), false);
    });
  });

  describe('summarizeOrderPaymentHistory', () => {
    it('returns 0 for an empty list', () => {
      assert.equal(summarizeOrderPaymentHistory([]), 0);
    });

    it('sums only COMPLETED INCOME items and ignores pending/cancelled/non-refund expenses', () => {
      const items: OrderPaymentHistoryItem[] = [
        { type: 'INCOME', status: 'COMPLETED', amount: 500000 },
        { type: 'INCOME', status: 'PENDING', amount: 300000 },
        { type: 'INCOME', status: 'CANCELLED', amount: 200000 },
        { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SHIPPING_FEE', amount: 50000 },
        { type: 'INCOME', status: 'COMPLETED', allocated_amount: 250000, amount: 400000 },
      ];
      assert.equal(summarizeOrderPaymentHistory(items), 750000);
    });

    it('subtracts COMPLETED SALES_REFUND expenses and clamps negative total to 0', () => {
      const partialRefund: OrderPaymentHistoryItem[] = [
        { type: 'INCOME', status: 'COMPLETED', amount: 1000000 },
        { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'sales_refund', amount: 350000 },
        { type: 'EXPENSE', status: 'PENDING', reference_type: 'SALES_REFUND', amount: 900000 },
      ];
      assert.equal(summarizeOrderPaymentHistory(partialRefund), 650000);

      const overRefund: OrderPaymentHistoryItem[] = [
        { type: 'INCOME', status: 'COMPLETED', amount: 100000 },
        { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_REFUND', amount: 250000 },
      ];
      assert.equal(summarizeOrderPaymentHistory(overRefund), 0);
    });

    it('respects allocated_amount=0 via nullish coalescing and handles string/invalid amounts', () => {
      const items: OrderPaymentHistoryItem[] = [
        { type: 'INCOME', status: 'COMPLETED', allocated_amount: 0, amount: 500000 },
        { type: 'INCOME', status: 'COMPLETED', allocated_amount: null, amount: '120000' },
        { type: 'INCOME', status: 'COMPLETED', allocated_amount: undefined, amount: '30000' },
        { type: 'INCOME', status: 'COMPLETED', amount: '' },
        { type: 'INCOME', status: 'COMPLETED', amount: 'không hợp lệ' },
      ];
      assert.equal(summarizeOrderPaymentHistory(items), 150000);
    });

    it('rounds fractional cents accurately and supports very large VND amounts', () => {
      const floatingItems: OrderPaymentHistoryItem[] = [
        { type: 'INCOME', status: 'COMPLETED', amount: 33333.33 },
        { type: 'INCOME', status: 'COMPLETED', amount: 33333.33 },
        { type: 'INCOME', status: 'COMPLETED', amount: 33333.34 },
      ];
      assert.equal(summarizeOrderPaymentHistory(floatingItems), 100000);

      assert.equal(
        summarizeOrderPaymentHistory([
          { type: 'INCOME', status: 'COMPLETED', amount: 100.4 },
          { type: 'INCOME', status: 'COMPLETED', amount: 0.1 },
        ]),
        101,
      );

      assert.equal(
        summarizeOrderPaymentHistory([
          { type: 'INCOME', status: 'COMPLETED', amount: 10_000_000_000 },
          { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_REFUND', amount: 2_500_000_000 },
        ]),
        7_500_000_000,
      );
    });

    it('treats negative INCOME amounts safely by clamping to 0', () => {
      assert.equal(
        summarizeOrderPaymentHistory([{ type: 'INCOME', status: 'COMPLETED', amount: -50000 }]),
        0,
      );
    });
  });
});
