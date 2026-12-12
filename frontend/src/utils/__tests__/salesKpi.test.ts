import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateSalesKpiMetrics, getOrderNetAmount } from '../salesKpi.ts';

describe('SalesPage KPI Calculation (FIX-RPT3)', () => {
  it('excludes QUOTATION and CANCELLED orders from Tổng GT, Thực Thu, Công Nợ and counts', () => {
    const metrics = calculateSalesKpiMetrics([
      { status: 'QUOTATION', total_amount: 1000000, paid_amount: 0 },
      { status: 'CANCELLED', total_amount: 500000, paid_amount: 100000 },
      { status: 'SO_PENDING', total_amount: 800000, paid_amount: 200000 },
      { status: 'COMPLETED', total_amount: 1200000, paid_amount: 1200000 },
    ]);

    assert.deepEqual(metrics, {
      totalRevenue: 2000000,
      totalPaid: 1400000,
      totalRemaining: 600000,
      count: 2,
      processingCount: 1,
    });
  });

  it('uses net_order_amount when present (including 0) and falls back to total_amount otherwise', () => {
    assert.equal(getOrderNetAmount({ total_amount: 1000000, net_order_amount: 750000 }), 750000);
    assert.equal(getOrderNetAmount({ total_amount: 1000000, net_order_amount: 0 }), 0);
    assert.equal(getOrderNetAmount({ total_amount: 1000000, net_order_amount: null }), 1000000);
    assert.equal(getOrderNetAmount({ total_amount: 1000000 }), 1000000);

    const metrics = calculateSalesKpiMetrics([
      { status: 'DELIVERED', total_amount: 1000000, net_order_amount: 700000, paid_amount: 500000 },
      { status: 'COMPLETED', total_amount: 400000, net_order_amount: 0, paid_amount: 0 },
      { status: 'DEPOSITED', total_amount: 500000, paid_amount: 100000 },
    ]);

    assert.deepEqual(metrics, {
      totalRevenue: 1200000,
      totalPaid: 600000,
      totalRemaining: 600000,
      count: 3,
      processingCount: 1,
    });
  });
});
