import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PackageKey } from '../../config/packages.ts';
import { productsPackageFlags } from '../productsPackageFlags.ts';
import { shouldShowPackageWarning } from '../packageWarning.ts';

test('Chờ tải gói dù demo mặc định cho phép mọi gói', () => {
    const flags = productsPackageFlags({ entLoading: true, isEnabled: () => true, canViewProduction: true });
    assert.deepEqual(flags, { hasProduction: false, canViewBooking: false });
});

test('CORE không gọi API sản xuất dù có quyền xem', () => {
    const flags = productsPackageFlags({
        entLoading: false, isEnabled: pkg => pkg === PackageKey.CORE, canViewProduction: true,
    });
    assert.deepEqual(flags, { hasProduction: false, canViewBooking: false });
});

test('Gói sản xuất mở các tab, booking cần thêm quyền xem', () => {
    for (const canViewProduction of [false, true]) {
        const flags = productsPackageFlags({
            entLoading: false, isEnabled: pkg => pkg === PackageKey.PRODUCTION, canViewProduction,
        });
        assert.deepEqual(flags, { hasProduction: true, canViewBooking: canViewProduction });
    }
});

test('Gộp cảnh báo 402 theo từng gói trong 3 giây từ lần hiển thị', () => {
    const shown = new Map([['AI', 100]]);
    assert.equal(shouldShowPackageWarning(shown, 'AI', 3099), false);
    assert.equal(shouldShowPackageWarning(shown, 'PRODUCTION', 3099), true);
    assert.equal(shouldShowPackageWarning(shown, 'AI', 3100), true);
});
