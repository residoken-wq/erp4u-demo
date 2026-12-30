import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePosPaymentBreakdown,
  posCheckoutMessage,
  evaluatePosPromotion,
  isCashPaymentMethod,
  parsePosTotalChangedError,
  POS_TOTAL_CHANGED_CODE,
  refreshCartPrices,
  resolveEffectivePosPaymentLines,
  type PosPromotionOption,
} from '../posPayments.ts';

describe('POS Multi-Payment & Change Helpers', () => {
  it('shows the accounting notice only for a pending transfer', () => {
    assert.equal(posCheckoutMessage('40000'), 'Chuyển khoản: chờ kế toán xác nhận');
    assert.doesNotMatch(posCheckoutMessage(0), /chờ xác nhận|chờ kế toán/);
  });

  it('identifies CASH method case-insensitively', () => {
    assert.equal(isCashPaymentMethod('CASH'), true);
    assert.equal(isCashPaymentMethod(' cash '), true);
    assert.equal(isCashPaymentMethod('TRANSFER'), false);
    assert.equal(isCashPaymentMethod('CARD'), false);
  });

  it('defaults single CASH line without explicit tenderedAmount to exact totalAmount', () => {
    const lines = resolveEffectivePosPaymentLines(125000, [
      { id: '1', method: 'CASH', amount: 0, cashAccountId: 2 },
    ]);
    const breakdown = computePosPaymentBreakdown(125000, lines);

    assert.equal(breakdown.isSufficient, true);
    assert.equal(breakdown.changeAmount, 0);
    assert.equal(breakdown.tenderedTotal, 125000);
    assert.deepEqual(breakdown.normalizedPayments, [
      { method: 'CASH', amount: 125000, tendered_amount: 125000, cash_account_id: 2 },
    ]);
  });

  it('computes change when single CASH tendered exceeds totalAmount', () => {
    const breakdown = computePosPaymentBreakdown(135000, [
      { id: '1', method: 'CASH', amount: 135000, tenderedAmount: 200000, cashAccountId: 1 },
    ]);

    assert.equal(breakdown.isSufficient, true);
    assert.equal(breakdown.isNonCashExceeded, false);
    assert.equal(breakdown.tenderedTotal, 200000);
    assert.equal(breakdown.changeAmount, 65000);
    assert.deepEqual(breakdown.normalizedPayments, [
      { method: 'CASH', amount: 135000, tendered_amount: 200000, cash_account_id: 1 },
    ]);
  });

  it('deducts change strictly from CASH line in mixed TRANSFER + CASH split', () => {
    const breakdown = computePosPaymentBreakdown(100000, [
      { id: '1', method: 'TRANSFER', amount: 40000, cashAccountId: 5 },
      { id: '2', method: 'CASH', amount: 60000, tenderedAmount: 100000, cashAccountId: 1 },
    ]);

    assert.equal(breakdown.isSufficient, true);
    assert.equal(breakdown.isNonCashExceeded, false);
    assert.equal(breakdown.nonCashTotal, 40000);
    assert.equal(breakdown.cashRequired, 60000);
    assert.equal(breakdown.cashTenderedTotal, 100000);
    assert.equal(breakdown.tenderedTotal, 140000);
    assert.equal(breakdown.changeAmount, 40000);
    assert.deepEqual(breakdown.normalizedPayments, [
      { method: 'TRANSFER', amount: 40000, cash_account_id: 5 },
      { method: 'CASH', amount: 60000, tendered_amount: 100000, cash_account_id: 1 },
    ]);

    const recordedSum = breakdown.normalizedPayments.reduce((s, p) => s + p.amount, 0);
    assert.equal(recordedSum, 100000);
  });

  it('deducts change strictly from CASH even when CASH appears before TRANSFER', () => {
    const breakdown = computePosPaymentBreakdown(100000, [
      { id: '1', method: 'CASH', amount: 100000, tenderedAmount: 100000 },
      { id: '2', method: 'TRANSFER', amount: 40000 },
    ]);

    assert.equal(breakdown.isSufficient, true);
    assert.equal(breakdown.changeAmount, 40000);
    assert.deepEqual(breakdown.normalizedPayments, [
      { method: 'CASH', amount: 60000, tendered_amount: 100000 },
      { method: 'TRANSFER', amount: 40000 },
    ]);
  });

  it('blocks when total non-CASH lines exceed order total', () => {
    const breakdown = computePosPaymentBreakdown(100000, [
      { id: '1', method: 'TRANSFER', amount: 70000 },
      { id: '2', method: 'CARD', amount: 40000 },
    ]);

    assert.equal(breakdown.isNonCashExceeded, true);
    assert.equal(breakdown.isSufficient, false);
    assert.equal(breakdown.changeAmount, 0);
    assert.match(breakdown.errorMessage || '', /không tiền mặt không được vượt quá/i);
  });

  it('reports shortfall when total tendered is below order total', () => {
    const breakdown = computePosPaymentBreakdown(100000, [
      { id: '1', method: 'TRANSFER', amount: 30000 },
      { id: '2', method: 'CASH', amount: 50000, tenderedAmount: 50000 },
    ]);

    assert.equal(breakdown.isSufficient, false);
    assert.equal(breakdown.shortfallAmount, 20000);
    assert.equal(breakdown.changeAmount, 0);
    assert.match(breakdown.errorMessage || '', /còn thiếu/i);
  });

  it('handles zero-total order cleanly', () => {
    const breakdown = computePosPaymentBreakdown(0, [
      { id: '1', method: 'CASH', amount: 0, tenderedAmount: 0 },
    ]);
    assert.equal(breakdown.isSufficient, true);
    assert.equal(breakdown.changeAmount, 0);
    assert.equal(breakdown.normalizedPayments[0].amount, 0);
  });
});

describe('POS Promotion Evaluation Helper', () => {
  const basePromo: PosPromotionOption = {
    id: 1,
    name: 'Giảm 10%',
    discount_type: 'PERCENTAGE',
    discount_value: 10,
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    is_active: true,
    applicable_customer_ids: [],
    applicable_product_ids: [],
    min_quantity: null,
    min_order_value: null,
    max_uses: 10,
    used_count: 2,
  };

  it('computes percentage and fixed_amount discounts accurately', () => {
    const cart = [{ id: 10, quantity: 2, unit_price: 50000 }];
    const pct = evaluatePosPromotion(basePromo, cart, null, 100000, '2026-06-15');
    assert.deepEqual(pct, { eligible: true, discountAmount: 10000, reason: null });

    const fixed = evaluatePosPromotion(
      { ...basePromo, discount_type: 'FIXED_AMOUNT', discount_value: 25000 },
      cart,
      null,
      100000,
      '2026-06-15',
    );
    assert.deepEqual(fixed, { eligible: true, discountAmount: 25000, reason: null });
  });

  it('rejects exhausted, expired, or ineligible promotions', () => {
    const cart = [{ id: 10, quantity: 1, unit_price: 50000 }];

    const exhausted = evaluatePosPromotion(
      { ...basePromo, max_uses: 5, used_count: 5 },
      cart,
      null,
      50000,
      '2026-06-15',
    );
    assert.equal(exhausted.eligible, false);
    assert.match(exhausted.reason || '', /hết lượt/i);

    const expired = evaluatePosPromotion(
      { ...basePromo, end_date: '2026-05-01' },
      cart,
      null,
      50000,
      '2026-06-15',
    );
    assert.equal(expired.eligible, false);
    assert.match(expired.reason || '', /hết hạn/i);

    const wrongCustomer = evaluatePosPromotion(
      { ...basePromo, applicable_customer_ids: [99] },
      cart,
      10,
      50000,
      '2026-06-15',
    );
    assert.equal(wrongCustomer.eligible, false);
  });

  it('applies percentage discount only to applicable products when specified', () => {
    const cart = [
      { id: 10, quantity: 1, unit_price: 100000 },
      { id: 20, quantity: 1, unit_price: 200000 },
    ];
    const promo: PosPromotionOption = {
      ...basePromo,
      applicable_product_ids: [10],
      discount_value: 20,
    };
    const res = evaluatePosPromotion(promo, cart, null, 300000, '2026-06-15');
    assert.deepEqual(res, { eligible: true, discountAmount: 20000, reason: null });
  });
});

describe('GOLIVE-REVIEW-FIX1 POS total guard & VN promotion date', () => {
  const vnPromo: PosPromotionOption = {
    id: 7,
    name: 'KM Test Tết',
    discount_type: 'FIXED_AMOUNT',
    discount_value: 10000,
    start_date: '2027-01-01',
    end_date: '2027-01-31',
    is_active: true,
    applicable_customer_ids: [],
    applicable_product_ids: [],
    min_quantity: null,
    min_order_value: null,
    max_uses: null,
    used_count: 0,
  };

  it('uses the Vietnam business date when no date is passed (2026-12-31T20:00Z = 2027-01-01 VN)', () => {
    mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T20:00:00Z') });
    try {
      const res = evaluatePosPromotion(vnPromo, [{ id: 1, quantity: 1, unit_price: 50000 }], null, 50000);
      assert.deepEqual(res, { eligible: true, discountAmount: 10000, reason: null });
      const ended = evaluatePosPromotion(
        { ...vnPromo, start_date: '2026-12-01', end_date: '2026-12-31' },
        [{ id: 1, quantity: 1, unit_price: 50000 }],
        null,
        50000,
      );
      assert.equal(ended.eligible, false);
    } finally {
      mock.timers.reset();
    }
  });

  it('parses only 409 POS_TOTAL_CHANGED responses', () => {
    const info = parsePosTotalChangedError(409, {
      code: POS_TOTAL_CHANGED_CODE,
      message: 'Tổng tiền đơn hàng đã thay đổi',
      server_total_amount: 120000,
    });
    assert.deepEqual(info, { serverTotal: 120000, message: 'Tổng tiền đơn hàng đã thay đổi' });
    assert.equal(parsePosTotalChangedError(400, { code: POS_TOTAL_CHANGED_CODE }), null);
    assert.equal(parsePosTotalChangedError(409, { message: 'POS_RETURN_AMOUNT_CHANGED' }), null);
    assert.equal(parsePosTotalChangedError(409, undefined), null);
    const noTotal = parsePosTotalChangedError(409, { code: POS_TOTAL_CHANGED_CODE });
    assert.equal(noTotal?.serverTotal, null);
    assert.ok(noTotal?.message);
  });

  it('refreshes cached cart prices from the latest product list', () => {
    const cart = [
      { id: 1, base_price: 50000, qty: 2 },
      { id: 2, base_price: 30000, qty: 1 },
    ];
    const next = refreshCartPrices(cart, [{ id: 1, base_price: 55000 }]);
    assert.deepEqual(next, [
      { id: 1, base_price: 55000, qty: 2 },
      { id: 2, base_price: 30000, qty: 1 },
    ]);
    assert.equal(next[1], cart[1]);
  });
});
