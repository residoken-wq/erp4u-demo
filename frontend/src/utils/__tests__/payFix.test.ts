import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildSalesPaymentDraftChanges,
  isMultiOrderReceipt,
  isPendingReceipt,
  isReturnedReceipt,
  isSalesDraft,
} from '../orderPayment.ts';

describe('PAY-FIX frontend helpers', () => {
  describe('3. isSalesDraft matches BE isOrderReceipt for legacy drafts', () => {
    it('accepts INCOME DRAFT with null/empty reference_type when order code exists', () => {
      const legacyPending = {
        type: 'INCOME',
        status: 'DRAFT',
        reference_type: null,
        reference_code: 'SO-001',
        is_external_order: false,
      };
      const legacyEmptyTypeAlloc = {
        type: 'INCOME',
        status: 'DRAFT',
        reference_type: '',
        allocations: [{ refCode: 'SO-002', amount: 50000 }],
        payment_return_reason: 'Sai ngày',
      };
      assert.equal(isSalesDraft(legacyPending), true);
      assert.equal(isPendingReceipt(legacyPending), true);
      assert.equal(isReturnedReceipt(legacyPending), false);

      assert.equal(isSalesDraft(legacyEmptyTypeAlloc), true);
      assert.equal(isPendingReceipt(legacyEmptyTypeAlloc), false);
      assert.equal(isReturnedReceipt(legacyEmptyTypeAlloc), true);
    });

    it('rejects non-sales income, external order, COD, opening balance, and codeless drafts', () => {
      assert.equal(
        isSalesDraft({ type: 'INCOME', status: 'DRAFT', reference_type: 'GOODS_RETURN_NPL', reference_code: 'SO-001' }),
        false,
      );
      assert.equal(
        isSalesDraft({ type: 'INCOME', status: 'DRAFT', reference_type: 'STOCKTAKE_SURPLUS', reference_code: 'KK-001' }),
        false,
      );
      assert.equal(
        isSalesDraft({ type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-001', is_external_order: true }),
        false,
      );
      assert.equal(
        isSalesDraft({ type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-001', cod_tracking_code: 'GHTK123' }),
        false,
      );
      assert.equal(
        isSalesDraft({ type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-001', customer_opening_balance_id: 9 }),
        false,
      );
      assert.equal(
        isSalesDraft({ type: 'INCOME', status: 'DRAFT', reference_type: null, reference_code: null }),
        false,
      );
    });
  });

  describe('4. Multi-order receipt edit in SalesPayments', () => {
    it('detects receipts with >= 2 allocations and omits amount from draftChanges', () => {
      const multiReceipt = {
        id: 88,
        amount: 300000,
        allocated_amount: 100000,
        allocations: [
          { refCode: 'SO-001', amount: 100000 },
          { refCode: 'SO-002', amount: 200000 },
        ],
      };
      const singleReceipt = {
        id: 89,
        amount: 100000,
        allocated_amount: 100000,
        allocations: [{ refCode: 'SO-001', amount: 100000 }],
      };

      assert.equal(isMultiOrderReceipt(multiReceipt), true);
      assert.equal(isMultiOrderReceipt(singleReceipt), false);
      assert.equal(isMultiOrderReceipt(null), false);

      const multiPayload = buildSalesPaymentDraftChanges({
        editingPayment: multiReceipt,
        amount: 100000,
        date: '2026-12-30',
        description: '[ĐẶT CỌC] Sửa ghi chú',
        attachments: [],
        canUpdate: false,
      });
      assert.equal('amount' in multiPayload, false);
      assert.deepEqual(multiPayload, {
        date: '2026-12-30',
        description: '[ĐẶT CỌC] Sửa ghi chú',
        attachments: [],
      });

      const singlePayload = buildSalesPaymentDraftChanges({
        editingPayment: singleReceipt,
        amount: 120000,
        date: '2026-12-30',
        description: '[ĐẶT CỌC] Sửa tiền',
        attachments: [],
        canUpdate: true,
        cashAccountId: 3,
      });
      assert.equal(singlePayload.amount, 120000);
      assert.equal(singlePayload.cash_account_id, 3);
    });

    it('SalesPayments.tsx disables amount input and displays required multi-order guidance', () => {
      const sourcePath = path.resolve(import.meta.dirname, '../../components/sales/SalesPayments.tsx');
      const source = fs.readFileSync(sourcePath, 'utf8');
      assert.match(source, /disabled=\{isMultiOrderEdit \|\| !!pendingRefund\}/);
      assert.match(source, /Tổng phiếu:/);
      assert.match(source, /Phiếu thu nhiều đơn: muốn đổi số tiền, xoá phiếu này và tạo lại/);
    });
  });
});
