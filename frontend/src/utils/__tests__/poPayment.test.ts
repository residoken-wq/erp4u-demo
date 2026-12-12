import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { summarizePoPayments } from '../poPayment.ts';

describe('summarizePoPayments', () => {
  it('excludes DRAFT and CANCELLED transactions from realTimePaidAmount', () => {
    const res = summarizePoPayments({
      totalAmount: 1000000,
      historyList: [
        { status: 'COMPLETED', allocated_amount: 400000 },
        { status: 'DRAFT', allocated_amount: 300000 },
        { status: 'CANCELLED', allocated_amount: 200000 },
      ],
    });

    assert.equal(res.realTimePaidAmount, 400000);
    assert.equal(res.remainingAmount, 600000);
    assert.equal(res.isOverpaid, false);
  });

  it('returns 0 paid when history only contains DRAFT items', () => {
    const res = summarizePoPayments({
      totalAmount: 500000,
      fallbackPaidAmount: 500000,
      historyList: [{ status: 'DRAFT', allocated_amount: 500000 }],
    });

    assert.equal(res.realTimePaidAmount, 0);
    assert.equal(res.remainingAmount, 500000);
  });

  it('deducts completed VENDOR_RETURN goods from remainingAmount and netPoTotal', () => {
    const res = summarizePoPayments({
      totalAmount: 1000000,
      historyList: [
        { status: 'COMPLETED', allocated_amount: 400000 },
        { status: 'DRAFT', allocated_amount: 200000 },
      ],
      poReturns: [
        { status: 'COMPLETED', return_type: 'VENDOR_RETURN', total_amount: 350000, debt_reduced_amount: 350000 },
        { status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN', total_amount: 100000 },
        { status: 'COMPLETED', return_type: 'OUTSOURCING_MATERIAL_RETURN', total_amount: 50000 },
      ],
    });

    assert.equal(res.totalReturnedGoods, 350000);
    assert.equal(res.netPoTotal, 650000);
    assert.equal(res.realTimePaidAmount, 400000);
    assert.equal(res.remainingAmount, 250000);
    assert.equal(res.debtOffsetAmt, 350000);
    assert.equal(res.isOverpaid, false);
  });

  it('deducts apiReturnedAmount / reversalBalance when poReturns list is absent', () => {
    const res = summarizePoPayments({
      totalAmount: 1000000,
      historyList: [{ status: 'COMPLETED', allocated_amount: 300000 }],
      apiReturnedAmount: 200000,
    });

    assert.equal(res.totalReturnedGoods, 200000);
    assert.equal(res.netPoTotal, 800000);
    assert.equal(res.remainingAmount, 500000);

    const resReversal = summarizePoPayments({
      totalAmount: 1000000,
      historyList: [{ status: 'COMPLETED', allocated_amount: 300000 }],
      reversalBalance: { returned_payable_amount: 150000 },
    });
    assert.equal(resReversal.totalReturnedGoods, 150000);
    assert.equal(resReversal.remainingAmount, 550000);
  });

  it('flags overpayment and clamps remainingAmount to 0 when paid exceeds netPoTotal', () => {
    const res = summarizePoPayments({
      totalAmount: 1000000,
      historyList: [
        { status: 'COMPLETED', allocated_amount: 800000 },
        { status: 'DRAFT', allocated_amount: 0, pending_refund_amount: 100000 },
      ],
      poReturns: [
        { status: 'COMPLETED', return_type: 'VENDOR_RETURN', total_amount: 300000 },
      ],
    });

    assert.equal(res.netPoTotal, 700000);
    assert.equal(res.realTimePaidAmount, 800000);
    assert.equal(res.remainingAmount, 0);
    assert.equal(res.pendingRefundAmt, 100000);
    assert.equal(res.isOverpaid, true);
  });
});
