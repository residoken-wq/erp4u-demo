import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inventoryStockValue } from '../inventoryStockValue.ts';

test('values stocked components and materials once when a combo has derived stock', () => {
    const component = { product_type: 'STANDARD', quantity_in_stock: '6', cost_price: '12000' };
    const combo = { product_type: 'COMBO', quantity_in_stock: 3, cost_price: 24000 };
    const material = { quantity_in_stock: '2.5', cost_per_unit: '4000' };
    assert.equal(inventoryStockValue(combo), 0);
    assert.equal([component, combo, material].reduce((sum, item) => sum + inventoryStockValue(item), 0), 82000);
    assert.equal(combo.quantity_in_stock, 3);
});
