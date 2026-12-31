import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PackageKey } from '../../config/packages.ts';
import { loadSetupProgress, setupSteps, setupStorageKey, setupTab, type Checklist } from './setupSteps.ts';

const confirmed = { done: true, updatedAt: '', updatedBy: 1 };
const data: Checklist = {
    company: true, products: true, materials: false, catalog: false, cashAccounts: true, sale: true,
    confirmations: { users: confirmed, warehouses: confirmed, openingStock: confirmed, smtp: confirmed },
};
const starter = (pkg: PackageKey) => pkg !== PackageKey.PRODUCTION;

test('Starter chỉ cần sản phẩm, gói tắt không tính vào tiến độ', () => {
    const catalog = setupSteps(data, starter).find(step => step.id === 'catalog');
    assert.equal(catalog?.done, true);
    assert.equal(catalog?.links.length, 1);
    assert.equal(setupSteps(data, () => true).find(step => step.id === 'catalog')?.done, false);
    assert.deepEqual(setupSteps(data, pkg => pkg === PackageKey.CORE).map(step => step.id),
        ['company', 'users', 'catalog', 'smtp']);
});

test('Thẻ ẩn khi hoàn tất, lỗi, thiếu quyền hoặc đã ẩn theo người dùng', async t => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const hidden = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => hidden.get(key) } });
    t.after(() => {
        if (original) Object.defineProperty(globalThis, 'localStorage', original);
        else Reflect.deleteProperty(globalThis, 'localStorage');
    });
    const fetchData = t.mock.fn(async () => data);
    assert.equal(await loadSetupProgress(1, false, starter, fetchData), null);
    hidden.set(setupStorageKey(1), '1');
    assert.equal(await loadSetupProgress(1, true, starter, fetchData), null);
    assert.equal(fetchData.mock.callCount(), 0);
    assert.equal(await loadSetupProgress(2, true, starter, fetchData), null);
    assert.equal(fetchData.mock.callCount(), 1);
    assert.equal(await loadSetupProgress(2, true, starter, async () => { throw Error(); }), null);
    assert.deepEqual(await loadSetupProgress(2, true, () => true, fetchData), { done: 7, total: 8 });
});

test('Liên kết ?tab=setup chỉ mở khi được phép', () => {
    assert.equal(setupTab('?tab=setup', true), 'setup');
    assert.equal(setupTab('?tab=setup', false), 'docs');
    assert.equal(setupTab('', true), 'docs');
});
