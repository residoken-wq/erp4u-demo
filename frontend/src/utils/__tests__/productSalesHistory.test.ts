import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateProductSalesHistoryStats } from '../productSalesHistory.ts';

describe('calculateProductSalesHistoryStats', () => {
  it('excludes QUOTATION and CANCELLED rows from all three totals', () => {
    const stats = calculateProductSalesHistoryStats([
      { order_code: 'BG-001', status: 'QUOTATION', quantity: 20, unit_price: 100000, total_price: 2000000 },
      { order_code: 'SO-002', status: 'CANCELLED', quantity: 10, unit_price: 100000, total_price: 1000000 },
      { order_code: 'SO-003', status: 'SO_PENDING', quantity: 3, unit_price: 100000, total_price: 300000 },
      { order_code: 'SO-004', status: 'COMPLETED', quantity: 2, unit_price: 150000, total_price: 300000 },
    ]);

    assert.deepEqual(stats, {
      totalQty: 5,
      totalRevenue: 600000,
      totalOrders: 2,
    });
  });

  it('subtracts returned_quantity and returned_amount and clamps line net values at 0', () => {
    const stats = calculateProductSalesHistoryStats([
      {
        order_code: 'SO-010',
        status: 'COMPLETED',
        quantity: 10,
        returned_quantity: 3,
        unit_price: 50000,
        total_price: 500000,
        returned_amount: 150000,
      },
      {
        order_code: 'SO-011',
        status: 'DELIVERED',
        quantity: 4,
        returned_quantity: 4,
        unit_price: 100000,
        total_price: 400000,
        // Simulate VAT-inclusive returned_amount exceeding pre-VAT line total_price
        returned_amount: 440000,
      },
    ]);

    assert.deepEqual(stats, {
      totalQty: 7,
      totalRevenue: 350000,
      totalOrders: 2,
    });
  });

  it('counts distinct orders once when multiple lines share order_code and falls back to quantity * unit_price', () => {
    const stats = calculateProductSalesHistoryStats([
      { order_code: 'SO-020', status: 'SO_CONFIRMED', quantity: 2, unit_price: 50000, total_price: 0 },
      { order_code: 'SO-020', status: 'SO_CONFIRMED', quantity: 1.5, unit_price: 40000 },
      { order_code: 'SO-021', status: 'PARTIAL_DELIVERY', quantity: 1, returned_quantity: 0.25, unit_price: 100000, total_price: 100000, returned_amount: 25000 },
    ]);

    assert.deepEqual(stats, {
      totalQty: 4.25,
      totalRevenue: 235000,
      totalOrders: 2,
    });
  });
});
