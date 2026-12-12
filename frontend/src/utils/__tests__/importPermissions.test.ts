import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowedImportTypes } from '../importPermissions.ts';

test('imports follow per-type create permissions, including either module for BOM and materials', () => {
    assert.deepEqual(allowedImportTypes(() => false), []);
    assert.deepEqual(allowedImportTypes(module => module === 'INVENTORY'), ['materials', 'boms', 'suppliers']);
    assert.deepEqual(allowedImportTypes(module => module === 'PRODUCT'), ['materials', 'products', 'boms', 'combos']);
    assert.deepEqual(allowedImportTypes(module => module === 'SALES'), ['customers', 'sales']);
    assert.equal(allowedImportTypes(() => true).length, 8);
    assert.deepEqual(allowedImportTypes(module => module === 'FINANCE'), ['customer-opening-balances']);
});
