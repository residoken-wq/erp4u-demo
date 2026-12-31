import assert from 'node:assert/strict';
import test from 'node:test';
import { getPurchaseReturnAvailableActions } from '../purchaseReturnHelper.ts';

const draftRefund = {
  settlement_method: 'CASH_REFUND',
  refund_transaction_status: 'DRAFT',
};

test('either Finance create or update permits conversion of a completed return', () => {
  for (const perms of [{ canCreateFinance: true }, { canUpdateFinance: true }]) {
    assert.equal(getPurchaseReturnAvailableActions('COMPLETED', perms, draftRefund).canConvertToDebtOffset, true);
  }
  for (const perms of [{}, { canUpdatePurchase: true, canCreateInventory: true }]) {
    assert.equal(getPurchaseReturnAvailableActions('COMPLETED', perms, draftRefund).canConvertToDebtOffset, false);
  }
});

test('conversion requires a completed cash return with a known draft receipt', () => {
  const perms = { canUpdateFinance: true };
  for (const status of ['DRAFT', 'PENDING_STOCK', 'STOCK_CONFIRMED', 'CANCELLED']) {
    assert.equal(getPurchaseReturnAvailableActions(status, perms, draftRefund).canConvertToDebtOffset, false);
  }
  for (const record of [
    undefined,
    { ...draftRefund, settlement_method: 'DEBT_OFFSET' },
    { ...draftRefund, settlement_method: 'NPL_RETURN_ONLY' },
    { ...draftRefund, refund_transaction_status: null },
    { ...draftRefund, refund_transaction_status: 'COMPLETED' },
    { ...draftRefund, refund_transaction_status: 'CANCELLED' },
  ]) {
    assert.equal(getPurchaseReturnAvailableActions('COMPLETED', perms, record).canConvertToDebtOffset, false);
  }
});
