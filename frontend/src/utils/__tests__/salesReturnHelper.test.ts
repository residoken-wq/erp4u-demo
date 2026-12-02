import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canOrderCreateReturn,
  getDefaultWarehouseForQuality,
  getOrderReturnProgressTag,
  validateReturnDraftSelection,
  validateReturnReceiveItems,
} from '../salesReturnHelper.ts';

test('getDefaultWarehouseForQuality maps GOOD to KHO_TP and defective/quarantine to KHO_LOI', () => {
  assert.equal(getDefaultWarehouseForQuality('GOOD'), 'KHO_TP');
  assert.equal(getDefaultWarehouseForQuality('DEFECTIVE'), 'KHO_LOI');
  assert.equal(getDefaultWarehouseForQuality('QUARANTINE'), 'KHO_LOI');
  assert.equal(getDefaultWarehouseForQuality('SCRAP'), 'KHO_THANH_LY');
});

test('getOrderReturnProgressTag returns Vietnamese labels without mutating order status', () => {
  assert.equal(getOrderReturnProgressTag('NONE'), null);
  assert.deepEqual(getOrderReturnProgressTag('PARTIAL_RETURNED'), {
    label: 'Đã trả một phần',
    color: 'orange',
  });
  assert.deepEqual(getOrderReturnProgressTag('FULLY_RETURNED'), {
    label: 'Đã trả hết',
    color: 'purple',
  });
});

test('canOrderCreateReturn blocks QUOTATION and CANCELLED orders', () => {
  assert.equal(canOrderCreateReturn('QUOTATION'), false);
  assert.equal(canOrderCreateReturn('CANCELLED'), false);
  assert.equal(canOrderCreateReturn('DELIVERED'), true);
  assert.equal(canOrderCreateReturn('COMPLETED'), true);
});

test('validateReturnDraftSelection checks reason, max quantity, and combo whole sets', () => {
  const baseLine = {
    issue_group_key: 'G1',
    sold_sku: 'COMBO-01',
    is_combo: true,
    returnable_sold_quantity: 3,
    selected: true,
    requested_quantity: 1,
  };

  assert.match(validateReturnDraftSelection([baseLine], '   ') || '', /lý do trả hàng/);
  assert.match(
    validateReturnDraftSelection([{ ...baseLine, selected: false }], 'Lỗi') || '',
    /ít nhất 1 dòng/,
  );
  assert.match(
    validateReturnDraftSelection([{ ...baseLine, requested_quantity: 1.5 }], 'Lỗi') || '',
    /bộ nguyên/,
  );
  assert.match(
    validateReturnDraftSelection([{ ...baseLine, requested_quantity: 4 }], 'Lỗi') || '',
    /vượt quá/,
  );
  assert.equal(validateReturnDraftSelection([{ ...baseLine, requested_quantity: 2 }], 'Khách đổi'), null);
});

test('validateReturnReceiveItems enforces 0 <= received <= approved, combo integer, and total > 0', () => {
  assert.match(
    validateReturnReceiveItems([
      { sku: 'SKU-1', is_combo: false, approved_quantity: 3, received_quantity: 0 },
    ]) || '',
    /lớn hơn 0/,
  );
  assert.match(
    validateReturnReceiveItems([
      { sku: 'SKU-1', is_combo: false, approved_quantity: 3, received_quantity: 4 },
    ]) || '',
    /vượt quá/,
  );
  assert.match(
    validateReturnReceiveItems([
      { sku: 'COMBO-1', is_combo: true, approved_quantity: 2, received_quantity: 1.5 },
    ]) || '',
    /bộ nguyên/,
  );
  assert.equal(
    validateReturnReceiveItems([
      { sku: 'SKU-1', is_combo: false, approved_quantity: 3, received_quantity: 2 },
      { sku: 'SKU-2', is_combo: false, approved_quantity: 2, received_quantity: 0 },
    ]),
    null,
  );
});
