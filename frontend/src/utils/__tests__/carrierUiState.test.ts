import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    getCarrierAutoPushState,
    getCarrierHeaderTag,
    getGhtkUnconfiguredModalState,
    getLalamoveModalTag,
} from '../carrierUiState.ts';

test('demo mode keeps existing Demo labels and allows auto-push even when unconfigured', () => {
    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'GHTK',
            isDemo: true,
            canUseShippingConfig: true,
            isConfigured: false,
        }),
        {
            canAutoPush: true,
            disabled: false,
            label: 'Tự động tạo vận đơn Demo khi lưu phiếu',
        },
    );

    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'LALAMOVE',
            isDemo: true,
            canUseShippingConfig: true,
            isConfigured: false,
        }),
        {
            canAutoPush: true,
            disabled: false,
            label: 'Tự động đặt cuốc Lalamove khi lưu phiếu',
        },
    );

    assert.deepEqual(getGhtkUnconfiguredModalState(true), {
        allowDemoFallback: true,
        showDemoNote: true,
        okText: 'Cấu hình Token ngay',
        cancelText: 'Vẫn tạo Demo',
    });

    assert.deepEqual(
        getLalamoveModalTag({ isDemo: true, isConfigured: false, isSandbox: false }),
        { color: 'orange', text: 'Chế độ Demo' },
    );

    assert.deepEqual(
        getCarrierHeaderTag({
            carrier: 'GHTK',
            isDemo: true,
            canUseShippingConfig: true,
            isConfigured: false,
        }),
        { color: 'warning', text: 'GHTK Chế độ Mô phỏng (Chưa cấu hình Token)' },
    );
});

test('non-demo unconfigured disables auto-push and removes Demo wording', () => {
    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'GHTK',
            isDemo: false,
            canUseShippingConfig: true,
            isConfigured: false,
        }),
        {
            canAutoPush: false,
            disabled: true,
            label: 'Chưa cấu hình GHTK nên chưa tự đẩy đơn',
        },
    );

    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'LALAMOVE',
            isDemo: false,
            canUseShippingConfig: true,
            isConfigured: false,
        }),
        {
            canAutoPush: false,
            disabled: true,
            label: 'Chưa cấu hình Lalamove nên chưa tự đặt cuốc',
        },
    );

    assert.deepEqual(getGhtkUnconfiguredModalState(false), {
        allowDemoFallback: false,
        showDemoNote: false,
        okText: 'Cấu hình Token ngay',
        cancelText: 'Đóng',
    });

    assert.deepEqual(
        getLalamoveModalTag({ isDemo: false, isConfigured: false, isSandbox: false }),
        { color: 'orange', text: 'Chưa cấu hình' },
    );

    assert.deepEqual(
        getCarrierHeaderTag({
            carrier: 'LALAMOVE',
            isDemo: false,
            canUseShippingConfig: true,
            isConfigured: false,
        }),
        { color: 'warning', text: 'Lalamove Chưa cấu hình' },
    );
});

test('non-demo configured allows auto-push with production/sandbox tags', () => {
    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'GHTK',
            isDemo: false,
            canUseShippingConfig: true,
            isConfigured: true,
        }),
        {
            canAutoPush: true,
            disabled: false,
            label: 'Tự động đẩy đơn sang GHTK khi lưu phiếu',
        },
    );

    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'LALAMOVE',
            isDemo: false,
            canUseShippingConfig: true,
            isConfigured: true,
        }),
        {
            canAutoPush: true,
            disabled: false,
            label: 'Tự động đặt cuốc Lalamove khi lưu phiếu',
        },
    );

    assert.deepEqual(
        getLalamoveModalTag({ isDemo: false, isConfigured: true, isSandbox: true }),
        { color: 'blue', text: 'Sandbox Test' },
    );

    assert.deepEqual(
        getCarrierHeaderTag({
            carrier: 'GHTK',
            isDemo: false,
            canUseShippingConfig: true,
            isConfigured: true,
            isSandbox: false,
        }),
        { color: 'green', text: 'GHTK API Đã kết nối (Production)' },
    );
});

test('user without shipping config permission keeps auto-push enabled and standard label', () => {
    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'GHTK',
            isDemo: false,
            canUseShippingConfig: false,
            isConfigured: null,
        }),
        {
            canAutoPush: true,
            disabled: false,
            label: 'Tự động đẩy đơn sang GHTK khi lưu phiếu',
        },
    );

    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'GHTK',
            isDemo: false,
            canUseShippingConfig: false,
            isConfigured: false,
        }),
        {
            canAutoPush: true,
            disabled: false,
            label: 'Tự động đẩy đơn sang GHTK khi lưu phiếu',
        },
    );

    assert.deepEqual(
        getCarrierAutoPushState({
            carrier: 'LALAMOVE',
            isDemo: false,
            canUseShippingConfig: false,
            isConfigured: null,
        }),
        {
            canAutoPush: true,
            disabled: false,
            label: 'Tự động đặt cuốc Lalamove khi lưu phiếu',
        },
    );

    assert.deepEqual(
        getCarrierHeaderTag({
            carrier: 'GHTK',
            isDemo: false,
            canUseShippingConfig: false,
            isConfigured: false,
        }),
        { color: 'default', text: 'Cần quyền xem Hệ thống để xem cấu hình GHTK' },
    );
});

test('chưa tải được cấu hình thì không tự ý tắt đẩy đơn', () => {
    for (const isConfigured of [null, undefined]) {
        const state = getCarrierAutoPushState({ carrier: 'GHTK', isDemo: false, canUseShippingConfig: true, isConfigured });
        assert.equal(state.canAutoPush, true);
        assert.equal(state.disabled, false);
    }
});
