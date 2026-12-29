import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateAvailableStock,
  resolveProductAvailableStock,
} from '../salesPayStockHelpers.ts';
import {
  buildProductPickerStockDisplay,
  mapSalesProductCatalog,
} from '../salesProductPicker.ts';

describe('BOOKING-HIDE FE stock helpers prefer available_stock when booking is hidden', () => {
  it('resolveProductAvailableStock uses available_stock when booking fields are stripped', () => {
    assert.equal(
      resolveProductAvailableStock({
        quantity_in_stock: 100,
        available_stock: 35,
      }),
      35,
    );
    assert.equal(
      resolveProductAvailableStock({
        quantity_in_stock: 10,
        available_stock: 0,
      }),
      0,
    );
  });

  it('resolveProductAvailableStock falls back to booking formula when booking fields are present, and quantity_in_stock when both are absent', () => {
    assert.equal(
      resolveProductAvailableStock({
        quantity_in_stock: 10,
        booking_stock: 6,
        approved_booking_stock: 4,
      }),
      4,
    );
    assert.equal(
      resolveProductAvailableStock({
        quantity_in_stock: 10,
      }),
      10,
    );
    assert.equal(resolveProductAvailableStock(null), null);
    assert.equal(resolveProductAvailableStock(undefined), null);
  });

  it('calculateAvailableStock uses availableStock first, then unified max(booking, approved) for both privileged and non-privileged users', () => {
    assert.equal(
      calculateAvailableStock({
        availableStock: 12,
        totalStock: 100,
        bookingStock: 99,
        approvedBookingStock: 99,
      }),
      12,
    );
    // Privileged user with booking > approved uses max(booking, approved), not just approved
    assert.equal(
      calculateAvailableStock({
        totalStock: 10,
        bookingStock: 6,
        approvedBookingStock: 4,
      }),
      4,
    );
    // Fallback to totalStock when neither availableStock nor booking fields are present
    assert.equal(
      calculateAvailableStock({
        totalStock: 15,
      }),
      15,
    );
  });

  it('mapSalesProductCatalog and buildProductPickerStockDisplay use available_stock without booking fields', () => {
    const [option] = mapSalesProductCatalog([
      {
        sku: 'SP-HIDE-01',
        name: 'Sản phẩm Ẩn Booking',
        base_price: 50000,
        unit: 'cái',
        product_type: 'STANDARD',
        quantity_in_stock: 100,
        available_stock: 80,
      },
    ]);
    assert.equal(option.available_stock, 80);

    const reservedDisplay = buildProductPickerStockDisplay(option, { canViewStock: true });
    assert.equal(reservedDisplay.text, 'Còn: 80 cái');
    assert.equal(reservedDisplay.availableStock, 80);
    assert.equal(reservedDisplay.isLowOrEmpty, false);
    assert.doesNotMatch(reservedDisplay.tooltip ?? '', /100 − 20/);

    const depletedDisplay = buildProductPickerStockDisplay(
      {
        label: 'SP Hết Khả Dụng',
        value: 'SP-HIDE-02',
        unit: 'cái',
        quantity_in_stock: 10,
        available_stock: 0,
      },
      { canViewStock: true },
    );
    assert.equal(depletedDisplay.text, 'Còn: 0 cái');
    assert.equal(depletedDisplay.isLowOrEmpty, true);
  });
});
