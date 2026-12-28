import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    hasUnsavedContractEdits,
    shouldBumpRevisionSeq,
    shouldLateLoadContractTemplate,
    shouldResetContractForm,
    waitWithTimeout,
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
