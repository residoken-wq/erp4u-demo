import assert from 'node:assert/strict';
import test from 'node:test';
import {
    formatMinStock, lowStockParams, lowStockTypeLabel, normalizeMinStockInput, withMinStockForSave,
} from '../minStock.ts';
import { getTabRequiredResources } from '../../pages/inventory/inventoryTabState.ts';

test('normalizeMinStockInput: trống = null, 0 giữ nguyên, âm/rác = null, tối đa 2 số lẻ', () => {
    assert.equal(normalizeMinStockInput(undefined), null);
    assert.equal(normalizeMinStockInput(null), null);
    assert.equal(normalizeMinStockInput(''), null);
    assert.equal(normalizeMinStockInput(0), 0);
    assert.equal(normalizeMinStockInput('12.345'), 12.35);
    assert.equal(normalizeMinStockInput(-1), null);
    assert.equal(normalizeMinStockInput('abc'), null);
});

test('withMinStockForSave: xoá trắng vẫn gửi null; COMBO không gửi; không đổi dữ liệu gốc', () => {
    const src = { name: 'A', min_stock: undefined };
    const out = withMinStockForSave(src);
    assert.ok('min_stock' in out);
    assert.equal(out.min_stock, null);
    assert.equal('min_stock' in src && src.min_stock, undefined);
    assert.equal(withMinStockForSave({ min_stock: 5 }).min_stock, 5);
    assert.equal('min_stock' in withMinStockForSave({ min_stock: 5 }, { isCombo: true }), false);
});

test('withMinStockForSave: bản ghi nạp thiếu trường thì không xoá mức đang lưu', () => {
    assert.equal('min_stock' in withMinStockForSave({ min_stock: undefined }, { editing: { id: 1 } }), false);
    assert.equal(withMinStockForSave({ min_stock: 7 }, { editing: { id: 1 } }).min_stock, 7);
    assert.equal(withMinStockForSave({ min_stock: null }, { editing: { id: 1, min_stock: '5.00' } }).min_stock, null);
    assert.equal(withMinStockForSave({ min_stock: undefined }, { editing: null }).min_stock, null);
});

test('formatMinStock / lowStockTypeLabel', () => {
    assert.equal(formatMinStock(null), 'Chưa đặt');
    assert.equal(formatMinStock(0), '0');
    assert.equal(lowStockTypeLabel('MATERIAL'), 'Nguyên phụ liệu');
    assert.equal(lowStockTypeLabel('PRODUCT'), 'Sản phẩm');
});

test('lowStockParams: bỏ search rỗng, cắt khoảng trắng, chặn limit 100', () => {
    assert.deepEqual(lowStockParams({ page: 2, search: '  ' }), { page: 2, limit: 20 });
    assert.deepEqual(lowStockParams({ page: 1, search: ' kraft ', limit: 500 }), { page: 1, limit: 100, search: 'kraft' });
    assert.equal(lowStockParams({ page: 0 }).page, 1);
});

test('tab LOW_STOCK không kéo tài nguyên dùng chung của màn Tồn kho', () => {
    assert.deepEqual(getTabRequiredResources('LOW_STOCK', { canViewPurchasing: true, canViewPlanning: true }), []);
});
