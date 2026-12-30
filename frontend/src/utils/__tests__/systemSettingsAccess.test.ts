import assert from 'node:assert/strict';
import test from 'node:test';
import { canOpenSystemSettings, isCostFormulaOnlyAccess, resolveSettingsTab } from '../systemSettingsAccess.ts';

const matrix = [
    { name: 'ke toan (chi COST_FORMULA)', sys: false, cost: true, open: true, only: true },
    { name: 'quan tri (SYSTEM)', sys: true, cost: false, open: true, only: false },
    { name: 'quan tri + gia von', sys: true, cost: true, open: true, only: false },
    { name: 'khong quyen', sys: false, cost: false, open: false, only: false },
];

for (const m of matrix) {
    test(`quyen cai dat: ${m.name}`, () => {
        const input = { canViewSystem: m.sys, canViewCostFormula: m.cost };
        assert.equal(canOpenSystemSettings(input), m.open);
        assert.equal(isCostFormulaOnlyAccess(input), m.only);
    });
}

test('ke toan go URL tab khac bi chuyen ve cost_formula', () => {
    const acc = { canViewSystem: false, canViewCostFormula: true };
    assert.equal(resolveSettingsTab('company', acc), 'cost_formula');
    assert.equal(resolveSettingsTab('api_keys', acc), 'cost_formula');
    assert.equal(resolveSettingsTab(null, acc), 'cost_formula');
    assert.equal(resolveSettingsTab('cost_formula', acc), 'cost_formula');
});

test('nguoi co SYSTEM view giu tab yeu cau', () => {
    const acc = { canViewSystem: true, canViewCostFormula: true };
    assert.equal(resolveSettingsTab('email', acc), 'email');
    assert.equal(resolveSettingsTab(null, acc), 'company');
});
