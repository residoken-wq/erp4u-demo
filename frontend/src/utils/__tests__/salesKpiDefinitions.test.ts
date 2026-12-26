import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leadConversion, periodChange, targetProgress } from '../salesKpiDefinitions.ts';

test('conversion counts distinct leads with orders in the same period', () => {
    const leads = [{ id: 1, type: 'LEAD' }, { id: 2, type: 'LEAD' }];
    const orders = Array(3).fill({ customer: { id: 1 } });
    assert.equal(leadConversion(leads, orders), '50.0%');
    assert.equal(leadConversion([], orders), 'N/A');
    assert.equal(leadConversion([...leads, leads[0]], [...orders, { customer_id: 3 }, {}]), '50.0%');
    assert.equal(leadConversion(leads, [{ customer_id: 2 }, ...orders]), '100.0%');
    assert.equal(leadConversion(leads, []), '0.0%');
});

test('period comparisons distinguish new activity from doubling and missing data', () => {
    assert.equal(periodChange(2, 0), 'Mới');
    assert.equal(periodChange(0, 0), '—');
    assert.equal(periodChange(2, undefined), '—');
    assert.equal(periodChange(2, 1), 100);
    assert.equal(periodChange(1, 1), 0);
    assert.equal(periodChange(0, 1), -100);
});

test('an unset target differs from zero achievement', () => {
    assert.equal(targetProgress(0, 0), null);
    assert.equal(targetProgress(5, 0), null);
    assert.equal(targetProgress(0, 5), 0);
    assert.equal(targetProgress(3, 5), 60);
});

test('conversion includes former leads and excludes direct customers', () => {
    const converted = { id: 1, type: 'CUSTOMER', lead_status: 'NEW' };
    const direct = { id: 2, type: 'CUSTOMER', lead_status: null };
    const open = { id: 3, type: 'LEAD', lead_status: null };
    assert.equal(leadConversion([converted, direct, open], [{ customer_id: 1 }]), '50.0%');
    assert.equal(leadConversion([direct], [{ customer_id: 2 }]), 'N/A');
});
