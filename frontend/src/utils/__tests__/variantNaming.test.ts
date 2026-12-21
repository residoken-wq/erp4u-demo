import assert from 'node:assert/strict';
import test from 'node:test';
import { buildVariantNaming } from '../variantNaming.ts';

const base = { base_sku: 'SP01', variant_sku_suffix: ' L ' };

test('omitted name suffix keeps the original name without undefined', () => {
    assert.deepEqual(buildVariantNaming('Sản phẩm Test 01', base), {
        newName: 'Sản phẩm Test 01', newSku: 'SP01_L',
    });
});

test('explicit suffix takes precedence and extra whitespace is removed', () => {
    assert.equal(buildVariantNaming(' Áo  mẫu ', {
        ...base, variant_name_suffix: ' Đỏ   nhạt ', size: 'L',
    }).newName, 'Áo mẫu Đỏ nhạt');
});

test('blank suffix uses both colors and size', () => {
    assert.equal(buildVariantNaming('Áo', {
        ...base, variant_name_suffix: '  ', front_color: ' Đỏ ', back_color: 'Đen', size: ' L ',
    }).newName, 'Áo Đỏ/Đen, Size L');
});

test('partial attributes and missing SKU suffix leave no stray separators', () => {
    assert.deepEqual(buildVariantNaming('Áo', {
        base_sku: 'SP01', front_color: ' ', back_color: 'Xanh', size: '',
    }), { newName: 'Áo Xanh', newSku: 'SP01' });
    assert.equal(buildVariantNaming('Áo', { ...base, size: 'L', variant_name_suffix: '' }).newName, 'Áo Size L');
    assert.equal(buildVariantNaming('Áo', { base_sku: 'SP01', variant_sku_suffix: ' ' }).newSku, 'SP01');
});
