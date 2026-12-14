import assert from 'node:assert/strict';
import test from 'node:test';
import {
    formatQcNumber, qcAssignmentPayload, qcErrorMessage, qcTemplateForm, qcTemplatePayload, validateQcPercent,
} from '../qcTemplate.ts';

test('initializes the supported AQL defaults and converts database decimals to select values', () => {
    const defaults = qcTemplateForm();
    assert.equal(defaults.inspection_level, 'II');
    assert.deepEqual([defaults.aql_critical, defaults.aql_major, defaults.aql_minor], [0, 2.5, 4]);
    const template = qcTemplateForm({
        ...defaults, id: 7, aql_critical: '0.000', aql_major: '2.500', aql_minor: '4.000', fixed_percent: '12.50',
    });
    assert.equal(template.aql_critical, 0);
    assert.equal(template.aql_major, 2.5);
    assert.equal(template.aql_minor, 4);
    assert.equal(template.fixed_percent, 12.5);
    assert.equal(formatQcNumber('0.065'), '0,065');
});

test('validates fixed sample percentages against the DTO range and precision', () => {
    for (const value of [0, 0.01, 12.34, 99.99, 100]) assert.equal(validateQcPercent(value), true);
    for (const value of [undefined, null, -1, 100.01, 0.001, NaN, Infinity]) assert.equal(validateQcPercent(value), false);
});

test('prepares ordered criteria with stable IDs and clears flags irrelevant to the sampling method or state', () => {
    const values = qcTemplateForm();
    const criterion = { name: '  Kiểm ngoại quan ', check_type: 'VISUAL', default_severity: 'MINOR', is_required: true } as const;
    const payload = qcTemplatePayload({
        ...values, code: ' QC-DEMO ', name: ' Bộ tiêu chí Demo ', is_default: true, is_active: false,
        fixed_percent: 25, criteria: [{ ...criterion, id: 9, sort_order: 4, spec: '  Quy cách Demo ' }, criterion],
    });
    assert.equal(payload.code, 'QC-DEMO');
    assert.equal(payload.name, 'Bộ tiêu chí Demo');
    assert.equal(payload.fixed_percent, null);
    assert.equal(payload.is_default, false);
    assert.deepEqual(payload.criteria.map(({ id, sort_order }) => [id, sort_order]), [[9, 0], [undefined, 1]]);
    assert.equal(payload.criteria[0].spec, 'Quy cách Demo');
    assert.equal(payload.criteria[1].spec, null);
    assert.equal(payload.criteria[1].name, 'Kiểm ngoại quan');
    assert.equal(qcTemplatePayload({ ...values, sampling_method: 'FIXED_PERCENT', fixed_percent: 0 }).fixed_percent, 0);
});

test('uses category keys, item and supplier IDs, and the optional inspection override', () => {
    const category = qcAssignmentPayload(7, { target_type: 'MATERIAL_CATEGORY', target: 'Nhóm Demo', supplier_id: 9 }, false);
    assert.equal(category.target_key, 'Nhóm Demo');
    assert.equal(category.target_id, undefined);
    assert.equal(category.supplier_id, undefined);
    const item = qcAssignmentPayload(7, {
        target_type: 'PRODUCT', target: 4, supplier_id: 9, inspection_level_override: 'S-2',
    }, true);
    assert.equal(item.target_id, 4);
    assert.equal(item.target_key, undefined);
    assert.equal(item.supplier_id, 9);
    assert.equal(item.inspection_level_override, 'S-2');
    assert.equal(qcAssignmentPayload(7, { target_type: 'SUPPLIER', target: 9 }, false).target_id, 9);
});

test('keeps backend validation details for the message shown after an unsuccessful request', () => {
    const error = 'Tiêu chí đã có kết quả kiểm — hãy tạo bộ tiêu chí mới';
    assert.equal(qcErrorMessage({ response: { data: { message: error } } }, 'Lỗi'), error);
    assert.equal(qcErrorMessage({ response: { data: { message: ['Thông báo 1', 'Thông báo 2'] } } }, 'Lỗi'), 'Thông báo 1 · Thông báo 2');
    assert.equal(qcErrorMessage(new Error(), 'Lỗi'), 'Lỗi');
});
