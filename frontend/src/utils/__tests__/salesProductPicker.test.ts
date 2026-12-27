import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildProductPickerStockDisplay,
  filterSalesProductOption,
  mapSalesProductCatalog,
} from '../salesProductPicker.ts';

describe('salesProductPicker', () => {
  it('hiện tồn dương định dạng vi-VN kèm đơn vị tính (hoặc không đơn vị)', () => {
    const withUnit = buildProductPickerStockDisplay(
      { label: 'Sản phẩm Test 01', value: 'SP-01', unit: 'cái', quantity_in_stock: '1250.00' },
      { canViewStock: true },
    );
    assert.equal(withUnit.visible, true);
    assert.equal(withUnit.managesStock, true);
    assert.equal(withUnit.text, 'Tồn: 1.250 cái');
    assert.equal(withUnit.isLowOrEmpty, false);
    assert.equal(withUnit.tooltip, undefined);

    const noUnit = buildProductPickerStockDisplay(
      { label: 'Sản phẩm Test 02', value: 'SP-02', quantity_in_stock: 1250 },
      { canViewStock: true },
    );
    assert.equal(noUnit.text, 'Tồn: 1.250');
    assert.equal(noUnit.isLowOrEmpty, false);
  });

  it('hiện Còn: X và tooltip giải thích khi có số đã giữ cho đơn khác', () => {
    const res = buildProductPickerStockDisplay(
      {
        label: 'Sản phẩm Giữ Kho',
        value: 'SP-03',
        unit: 'cái',
        quantity_in_stock: 100,
        booking_stock: 15,
        approved_booking_stock: 20,
      },
      { canViewStock: true },
    );
    assert.equal(res.visible, true);
    assert.equal(res.managesStock, true);
    assert.equal(res.reservedStock, 20);
    assert.equal(res.availableStock, 80);
    assert.equal(res.text, 'Còn: 80 cái');
    assert.equal(res.isLowOrEmpty, false);
    assert.match(res.tooltip ?? '', /Tồn kho − đã giữ cho đơn khác/);

    const depleted = buildProductPickerStockDisplay(
      {
        label: 'Sản phẩm Hết Khả Dụng',
        value: 'SP-04',
        unit: 'cái',
        quantity_in_stock: 10,
        booking_stock: 12,
      },
      { canViewStock: true },
    );
    assert.equal(depleted.text, 'Còn: -2 cái');
    assert.equal(depleted.isLowOrEmpty, true);
  });

  it('đánh dấu đỏ (isLowOrEmpty) khi tồn bằng 0 hoặc tồn âm', () => {
    const zero = buildProductPickerStockDisplay(
      { label: 'SP Hết', value: 'SP-0', unit: 'cái', quantity_in_stock: 0 },
      { canViewStock: true },
    );
    assert.equal(zero.visible, true);
    assert.equal(zero.text, 'Tồn: 0 cái');
    assert.equal(zero.isLowOrEmpty, true);

    const negative = buildProductPickerStockDisplay(
      { label: 'SP Âm', value: 'SP-NEG', unit: 'cái', quantity_in_stock: '-5.00' },
      { canViewStock: true },
    );
    assert.equal(negative.visible, true);
    assert.equal(negative.text, 'Tồn: -5 cái');
    assert.equal(negative.isLowOrEmpty, true);
  });

  it('hiện "—" cho SP dịch vụ hoặc combo/SP không quản lý tồn', () => {
    const service = buildProductPickerStockDisplay(
      { label: 'Dịch vụ in', value: 'DV-01', type: 'SERVICE', quantity_in_stock: 0 },
      { canViewStock: true },
    );
    assert.equal(service.visible, true);
    assert.equal(service.managesStock, false);
    assert.equal(service.text, '—');
    assert.equal(service.isLowOrEmpty, false);

    const emptyCombo = buildProductPickerStockDisplay(
      {
        label: 'Combo rỗng',
        value: 'CB-EMPTY',
        type: 'COMBO',
        quantity_in_stock: 0,
        combo_components: [],
      },
      { canViewStock: true },
    );
    assert.equal(emptyCombo.text, '—');
    assert.equal(emptyCombo.managesStock, false);

    const unmanagedFlag = buildProductPickerStockDisplay(
      { label: 'SP không theo dõi', value: 'SP-NF', manage_stock: false, quantity_in_stock: 10 },
      { canViewStock: true },
    );
    assert.equal(unmanagedFlag.text, '—');

    const comboWithComponents = buildProductPickerStockDisplay(
      {
        label: 'Combo Test',
        value: 'CB-01',
        type: 'COMBO',
        unit: 'bộ',
        quantity_in_stock: 12,
        combo_components: [{ child_id: 1, quantity: 2 }],
      },
      { canViewStock: true },
    );
    assert.equal(comboWithComponents.managesStock, true);
    assert.equal(comboWithComponents.text, 'Tồn: 12 bộ');
  });

  it('ẩn số tồn khi không có quyền đọc tồn', () => {
    const hidden = buildProductPickerStockDisplay(
      { label: 'Sản phẩm Test 01', value: 'SP-01', unit: 'cái', quantity_in_stock: 500 },
      { canViewStock: false },
    );
    assert.equal(hidden.visible, false);
    assert.equal(hidden.text, '');
  });

  it('filterOption tìm theo tên hoặc mã SKU, không lọc theo chuỗi tồn kho', () => {
    const option = { label: 'Áo thun Demo 01', value: 'SKU-AT-01' };
    assert.equal(filterSalesProductOption('áo thun', option), true);
    assert.equal(filterSalesProductOption('sku-at', option), true);
    assert.equal(filterSalesProductOption('Tồn:', option), false);
    assert.equal(filterSalesProductOption('1.250', option), false);
    assert.equal(filterSalesProductOption('Còn:', option), false);
  });

  it('mapSalesProductCatalog giữ đủ dữ liệu tồn kho và combo_components', () => {
    const mapped = mapSalesProductCatalog([
      {
        sku: 'SP-01',
        name: 'Sản phẩm Demo 01',
        base_price: '150000',
        unit: 'cái',
        product_type: 'STANDARD',
        quantity_in_stock: '1250.00',
        booking_stock: '10',
        approved_booking_stock: '5',
        combo_components: undefined,
      },
    ]);
    assert.equal(mapped.length, 1);
    assert.equal(mapped[0].value, 'SP-01');
    assert.equal(mapped[0].label, 'Sản phẩm Demo 01');
    assert.equal(mapped[0].price, 150000);
    assert.equal(mapped[0].quantity_in_stock, '1250.00');
    assert.equal(mapped[0].booking_stock, '10');
    assert.equal(mapped[0].approved_booking_stock, '5');
  });
});
