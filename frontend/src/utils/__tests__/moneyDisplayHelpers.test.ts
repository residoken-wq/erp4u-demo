import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRevisionTotals,
  getOrderVatAmount,
  roundVnd,
  summarizeSoProfitRows,
  sumOrdersVatAmount,
} from '../moneyDisplayHelpers.ts';

describe('moneyDisplayHelpers - #12 PlanDashboardTab VAT summation', () => {
  it('prefers server vat_amount over recalculation', () => {
    const vat = getOrderVatAmount({
      vat_amount: 12345.6,
      vat_rate: 8,
      total_amount: 999999,
      shipping_fee: 0,
    });
    assert.equal(vat, 12346);
  });

  it('computes forward VAT from subtotal when vat_amount is absent', () => {
    const vat = getOrderVatAmount({
      subtotal: 100000,
      discount_amount: 10000,
      vat_rate: 8,
      total_amount: 97200,
    });
    assert.equal(vat, 7200);
  });

  it('computes forward VAT from items using calculateOrderTotals when subtotal is absent', () => {
    const vat = getOrderVatAmount({
      items: [{ quantity: 3, unit_price: 33333 }],
      vat_rate: 8,
    });
    assert.equal(vat, 8000);
  });

  it('rounds fallback per-order VAT to integer VND before summing across orders', () => {
    // Each order has total=108005, vat_rate=8 => 108005 / 1.08 * 0.08 = 8000.3703...
    // Per-order Math.round gives 8000 each -> sum = 24000 (instead of float sum 24001.11 -> 24001).
    const orders = [
      { total_amount: 108005, shipping_fee: 0, vat_rate: 8 },
      { total_amount: 108005, shipping_fee: 0, vat_rate: 8 },
      { total_amount: 108005, shipping_fee: 0, vat_rate: 8 },
    ];
    assert.equal(sumOrdersVatAmount(orders), 24000);
  });
});

describe('moneyDisplayHelpers - #15 RevisionHistoryModal VAT', () => {
  it('uses snapshot.vat_amount when provided by backend', () => {
    const res = calculateRevisionTotals({
      items: [{ quantity: 1, unit_price: 100000 }],
      vat_rate: 8,
      vat_amount: 8001,
      total_amount: 999999,
    });
    assert.equal(res.subtotal, 100000);
    assert.equal(res.vatAmount, 8001);
  });

  it('uses calculateOrderTotals forward calculation instead of total_amount subtraction', () => {
    const res = calculateRevisionTotals({
      items: [{ quantity: 3, unit_price: 33333 }],
      discount_amount: 0,
      vat_rate: 8,
      shipping_fee: 15000,
      total_amount: 123000.4, // noisy legacy total must not cause fractional VAT
    });
    assert.equal(res.subtotal, 99999);
    assert.equal(res.vatAmount, 8000);
  });

  it('supports legacy snapshot items that only provide subtotal or total_price', () => {
    const res = calculateRevisionTotals({
      items: [{ quantity: 2, subtotal: 50000 }, { quantity: 1, total_price: 49999 }],
      vat_rate: 8,
    });
    assert.equal(res.subtotal, 99999);
    assert.equal(res.vatAmount, 8000);
  });
});

describe('moneyDisplayHelpers - #17 FinancePage SO profit summation', () => {
  it('roundVnd handles non-finite and decimal values safely', () => {
    assert.equal(roundVnd(100.5), 101);
    assert.equal(roundVnd('200.4'), 200);
    assert.equal(roundVnd(NaN), 0);
    assert.equal(roundVnd(null), 0);
  });

  it('sums decimal values by rounding each row to integer VND before adding', () => {
    const summary = summarizeSoProfitRows([
      {
        real_income: '100000.4',
        real_expense: '40000.4',
        expected_bom_cost: '10000.4',
        expected_stock_cost: '5000.4',
        expected_routing_cost: '2000.4',
        expected_logistic_cost: '1000.4',
        expected_profit: '82000.4',
      },
      {
        real_income: '100000.4',
        real_expense: '40000.4',
        expected_bom_cost: '10000.4',
        expected_stock_cost: '5000.4',
        expected_routing_cost: '2000.4',
        expected_logistic_cost: '1000.4',
        expected_profit: '82000.4',
      },
      {
        real_income: '100000.4',
        real_expense: '40000.4',
        expected_bom_cost: '10000.4',
        expected_stock_cost: '5000.4',
        expected_routing_cost: '2000.4',
        expected_logistic_cost: '1000.4',
        expected_profit: '82000.4',
      },
    ]);

    assert.equal(summary.totalIncome, 300000);
    assert.equal(summary.totalExpense, 120000);
    assert.equal(summary.totalBomCost, 30000);
    assert.equal(summary.totalStockCost, 15000);
    assert.equal(summary.totalRoutingCost, 6000);
    assert.equal(summary.totalLogisticCost, 3000);
    assert.equal(summary.totalExpected, 54000);
    assert.equal(summary.totalExpectedProfit, 246000);
    assert.equal(summary.totalProfit, 180000);
    assert.equal(summary.totalMargin, 60);
  });

  it('sums order value and confirmed estimate for the footer columns (SO-2612 footer shift)', () => {
    const summary = summarizeSoProfitRows([
      { total_amount: 0, real_income: 0, confirmed_estimate: { total: 2554000, label: 'dự toán đã chốt' } },
      { total_amount: 2550000, real_income: 2550000, confirmed_estimate: null, real_expense: 2554000 },
    ]);
    assert.equal(summary.totalOrderValue, 2550000);
    assert.equal(summary.totalIncome, 2550000);
    assert.equal(summary.totalConfirmedEstimate, 2554000);
    assert.equal(summary.hasConfirmedEstimate, true);
    assert.equal(summarizeSoProfitRows([{ real_income: 1 }]).hasConfirmedEstimate, false);
  });
});
