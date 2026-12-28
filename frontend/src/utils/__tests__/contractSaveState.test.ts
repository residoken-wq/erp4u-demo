import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    contractTemplateState,
    hasUnsavedContractEdits,
    shouldBumpRevisionSeq,
    shouldLateLoadContractTemplate,
    shouldResetContractForm,
    waitWithTimeout,
} from '../contractSaveState.ts';

test('Đổi ngày ký trước khi danh sách mẫu về: chặn lưu HTML cũ đến khi tạo lại', () => {
    assert.equal(contractTemplateState(7, null, false, false).waiting, true);
    const changed = contractTemplateState(7, null, false, true);
    assert.equal(changed.saveBlocked, true);
    assert.equal(changed.regenerate, false);
    assert.equal(contractTemplateState(7, 6, false, true).waiting, true);
    assert.equal(contractTemplateState(7, 7, true, true).saveBlocked, true);
    const loaded = contractTemplateState(7, 7, false, true);
    assert.equal(loaded.regenerate, true);
    assert.equal(loaded.saveBlocked, true);
    const regenerated = contractTemplateState(7, 7, false, false);
    assert.equal(regenerated.saveBlocked, false);
    assert.equal(regenerated.regenerate, false);
});

test('Hợp đồng cũ không gắn mẫu: không chờ, vẫn lưu được như trước', () => {
    const state = contractTemplateState(undefined, null, false, false);
    assert.equal(state.waiting, false);
    assert.equal(state.saveBlocked, false);
});

test('Mẫu đã lưu bị xoá khỏi danh sách: không chờ mãi; đổi biến thì chặn lưu đến khi chọn mẫu khác', () => {
    const idle = contractTemplateState(7, null, false, false, true);
    assert.equal(idle.waiting, false);
    assert.equal(idle.saveBlocked, false);
    const changed = contractTemplateState(7, null, false, true, true);
    assert.equal(changed.saveBlocked, true);
    assert.equal(changed.regenerate, false);
});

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

test('tải lại cùng đơn sau PUT: giữ nội dung gõ trong lúc lưu', () => {
    let editSeq = 1;
    const savedSeq = editSeq;
    editSeq += 1;
    assert.equal(shouldResetContractForm({
        initializedOrderId: 101,
        nextOrderId: 101,
        dirtySinceSave: hasUnsavedContractEdits(editSeq, savedSeq),
    }), false);
});

test('tải lại cùng đơn sau PUT: reset nếu không gõ thêm trong lúc lưu', () => {
    const editSeq = 2;
    const savedSeq = editSeq;
    assert.equal(shouldResetContractForm({
        initializedOrderId: 101,
        nextOrderId: 101,
        dirtySinceSave: hasUnsavedContractEdits(editSeq, savedSeq),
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

test('waitWithTimeout: trả done khi promise hoàn thành trước hạn chờ', async () => {
    const result = await waitWithTimeout(Promise.resolve('ok'), 500);
    assert.equal(result, 'done');
});

test('waitWithTimeout: trả timeout khi promise quá hạn chờ', async () => {
    const slow = new Promise((resolve) => setTimeout(resolve, 60));
    const result = await waitWithTimeout(slow, 10);
    assert.equal(result, 'timeout');
    await slow;
});

test('waitWithTimeout: trả error và không ném khi promise reject', async () => {
    const failing = Promise.reject(new Error('network fail'));
    const result = await waitWithTimeout(failing, 500);
    assert.equal(result, 'error');
});

test('waitWithTimeout: không gây unhandled rejection nếu promise reject sau khi timeout', async () => {
    const lateReject = new Promise((_, reject) => setTimeout(() => reject(new Error('late')), 40));
    const result = await waitWithTimeout(lateReject, 10);
    assert.equal(result, 'timeout');
    await new Promise((resolve) => setTimeout(resolve, 50));
});

test('shouldLateLoadContractTemplate: nạp mẫu khi templates về muộn cho cùng đơn chưa tải mẫu', () => {
    assert.equal(shouldLateLoadContractTemplate({
        initializedOrderId: 101,
        nextOrderId: 101,
        selectedTemplateId: null,
        loadingTemplateId: null,
        formTemplateId: 5,
        templates: [{ id: 5 }, { id: 6 }],
    }), true);

    assert.equal(shouldLateLoadContractTemplate({
        initializedOrderId: 101,
        nextOrderId: 101,
        selectedTemplateId: 5,
        loadingTemplateId: null,
        formTemplateId: 5,
        templates: [{ id: 5 }],
    }), false);

    assert.equal(shouldLateLoadContractTemplate({
        initializedOrderId: 101,
        nextOrderId: 101,
        selectedTemplateId: null,
        loadingTemplateId: 5,
        formTemplateId: 5,
        templates: [{ id: 5 }],
    }), false);

    assert.equal(shouldLateLoadContractTemplate({
        initializedOrderId: 101,
        nextOrderId: 101,
        selectedTemplateId: null,
        loadingTemplateId: null,
        formTemplateId: 99,
        templates: [{ id: 5 }],
    }), false);

    assert.equal(shouldLateLoadContractTemplate({
        initializedOrderId: 101,
        nextOrderId: 102,
        selectedTemplateId: null,
        loadingTemplateId: null,
        formTemplateId: 5,
        templates: [{ id: 5 }],
    }), false);
});
