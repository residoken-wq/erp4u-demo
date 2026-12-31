import assert from 'node:assert/strict';
import test from 'node:test';
import { isSelectableCashAccount, pickDefaultCashAccountId } from '../cashAccountHelpers.ts';

test('Quỹ hệ thống, quỹ ngừng dùng và tài khoản chưa phân loại không dùng được tại POS', () => {
  const cash = { id: 1, code: 'Q1', name: 'Quỹ Demo', type: 'CASH' };
  const unavailable = [
    { ...cash, is_system: true },
    { ...cash, is_active: false },
    { ...cash, type: 'UNCLASSIFIED' },
  ];
  assert.equal(unavailable.some(isSelectableCashAccount), false);
  assert.equal(pickDefaultCashAccountId(unavailable), undefined);
  for (const type of ['CASH', 'BANK']) {
    const accounts = [...unavailable, { ...cash, id: 2, type }];
    assert.equal(accounts.some(isSelectableCashAccount), true);
    assert.equal(pickDefaultCashAccountId(accounts), 2);
  }
});
