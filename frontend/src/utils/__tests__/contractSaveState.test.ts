import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    shouldBumpRevisionSeq,
    shouldResetContractForm,
} from '../contractSaveState.ts';

test('shouldResetContractForm: khởi tạo khi mở lần đầu hoặc đổi sang đơn khác', () => {
    assert.equal(shouldResetContractForm({
        initializedOrderId: null,
        nextOrderId: 101,
        dirtySinceSave: false,
    }), true);

    assert.equal(shouldResetContractForm({
        initializedOrderId: null,
        nextOrderId: 101,
        dirtySinceSave: true,
    }), true);

    assert.equal(shouldResetContractForm({
        initializedOrderId: 101,
        nextOrderId: 102,
        dirtySinceSave: true,
    }), true);

    assert.equal(shouldResetContractForm({
        initializedOrderId: 101,
        nextOrderId: null,
        dirtySinceSave: false,
    }), false);
});

test('shouldResetContractForm: không reset form cùng đơn khi đã sửa sau lần lưu cuối', () => {
    assert.equal(shouldResetContractForm({
        initializedOrderId: 101,
        nextOrderId: 101,
        dirtySinceSave: true,
    }), false);

    assert.equal(shouldResetContractForm({
        initializedOrderId: 101,
        nextOrderId: 101,
        dirtySinceSave: false,
    }), true);
});

test('shouldBumpRevisionSeq: chỉ tăng dự phòng khi phát hành mà version không đổi', () => {
    assert.equal(shouldBumpRevisionSeq({
        createVersion: false,
        versionBeforeSave: 3,
        versionAfterReload: 3,
    }), false);

    assert.equal(shouldBumpRevisionSeq({
        createVersion: true,
        versionBeforeSave: 3,
        versionAfterReload: 4,
    }), false);

    assert.equal(shouldBumpRevisionSeq({
        createVersion: true,
        versionBeforeSave: undefined,
        versionAfterReload: 2,
    }), false);

    assert.equal(shouldBumpRevisionSeq({
        createVersion: true,
        versionBeforeSave: 3,
        versionAfterReload: 3,
    }), true);

    assert.equal(shouldBumpRevisionSeq({
        createVersion: true,
        versionBeforeSave: undefined,
        versionAfterReload: undefined,
    }), true);
});
