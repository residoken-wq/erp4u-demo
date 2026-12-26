import assert from 'node:assert/strict';
import { it } from 'node:test';
import { collectedDeposit } from '../salesDeposit.ts';

const receipt = { type: 'INCOME', status: 'COMPLETED', description: '[ĐẶT CỌC] Demo', amount: '100000' };

it('sums posted deposits using only the allocation for this order', () => {
  assert.equal(collectedDeposit([
    receipt, { ...receipt, allocated_amount: '25000' }, { ...receipt, allocated_amount: 0 },
  ]), 125000);
});

it('excludes drafts, cancelled receipts, expenses, reversals and other payment types', () => {
  assert.equal(collectedDeposit([]), 0);
  assert.equal(collectedDeposit([
    { ...receipt, status: 'DRAFT' }, { ...receipt, status: 'CANCELLED' },
    { ...receipt, type: 'EXPENSE' }, { ...receipt, reference_type: 'SALES_RETURN_COGS_REVERSAL' },
    { ...receipt, description: '[THANH TOÁN] [ĐẶT CỌC]' },
    { ...receipt, description: '[TẤT TOÁN]' }, { ...receipt, description: null },
  ]), 0);
});
