import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCashAccountLabel,
  isCashFlowReferenceType,
  maskAccountNumberDisplay,
  pickDefaultCashAccountId,
  verifyLedgerBalanceEquation,
} from '../cashAccountHelpers.ts';

describe('cashAccountHelpers (P0-PKG6)', () => {
  it('masks bank account numbers keeping only last 4 characters', () => {
    assert.equal(maskAccountNumberDisplay('0071001234567'), '********4567');
    assert.equal(maskAccountNumberDisplay('123456'), '****3456');
    assert.equal(maskAccountNumberDisplay('1234'), '****');
    assert.equal(maskAccountNumberDisplay(null), null);
    assert.equal(maskAccountNumberDisplay('   '), null);
  });

  it('picks default active non-system account respecting channel and exclusions', () => {
    const accounts = [
      { id: 1, code: 'UNCLASSIFIED', name: 'Chưa phân loại', type: 'UNCLASSIFIED', is_system: true, is_active: true, is_default: false },
      { id: 2, code: 'CASH_MAIN', name: 'Quỹ TM', type: 'CASH', is_system: false, is_active: true, is_default: true },
      { id: 3, code: 'BANK_VCB', name: 'VCB', type: 'BANK', bank_name: 'Vietcombank', account_number_masked: '****4567', is_system: false, is_active: true, is_default: false },
      { id: 4, code: 'INACTIVE', name: 'Ngừng', type: 'BANK', is_system: false, is_active: false, is_default: true },
    ];

    assert.equal(pickDefaultCashAccountId(accounts), 2);
    assert.equal(pickDefaultCashAccountId(accounts, undefined, 'BANK'), 3);
    assert.equal(pickDefaultCashAccountId(accounts, 3), 3);
    assert.equal(pickDefaultCashAccountId(accounts, 1), 2);
    assert.equal(pickDefaultCashAccountId(accounts, 4), 2);
  });

  it('formats label with masked bank info and verifies ledger balance equation including negative values', () => {
    assert.equal(
      formatCashAccountLabel({
        name: 'VCB HCM',
        type: 'BANK',
        bank_name: 'Vietcombank',
        account_number_masked: '****4567',
      }),
      'VCB HCM (Vietcombank ****4567)',
    );
    assert.equal(
      verifyLedgerBalanceEquation({
        opening_balance: -500000,
        inflow: 200000,
        outflow: 100000,
        closing_balance: -400000,
      }),
      true,
    );
    assert.equal(
      verifyLedgerBalanceEquation({
        opening_balance: 100,
        inflow: 50,
        outflow: 20,
        closing_balance: 999,
      }),
      false,
    );
  });

  it('identifies cash-flow vs non-cash reference types consistently', () => {
    assert.equal(isCashFlowReferenceType(null), true);
    assert.equal(isCashFlowReferenceType(undefined), true);
    assert.equal(isCashFlowReferenceType(''), true);
    assert.equal(isCashFlowReferenceType('SALES'), true);
    assert.equal(isCashFlowReferenceType('PURCHASE'), true);
    assert.equal(isCashFlowReferenceType('PAYSLIP'), true);
    assert.equal(isCashFlowReferenceType('SHIPPING'), true);
    assert.equal(isCashFlowReferenceType('GOODS_ISSUE_PRODUCT'), false);
    assert.equal(isCashFlowReferenceType('GOODS_ISSUE_NPL'), false);
    assert.equal(isCashFlowReferenceType('PURCHASE_RETURN_DEBT_OFFSET'), false);
    assert.equal(isCashFlowReferenceType('CUSTOMER_CREDIT_OFFSET'), false);
    assert.equal(isCashFlowReferenceType('CUSTOMER_CREDIT_OFFSET_REVERSAL'), false);
  });
});
