import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    FLOATING_ACTION_BOTTOM,
    FLOATING_ACTION_GAP,
    FLOATING_ACTION_RIGHT,
    FLOATING_ACTION_SIZE,
    getPosFloatingButtonPosition,
    getStackedFloatingActionBottom,
} from '../layout.ts';

test('Nút POS đặt ở đáy chuẩn khi Copilot không hiển thị', () => {
    assert.equal(getStackedFloatingActionBottom(false), FLOATING_ACTION_BOTTOM);
    assert.deepEqual(getPosFloatingButtonPosition(false), {
        right: FLOATING_ACTION_RIGHT,
        bottom: FLOATING_ACTION_BOTTOM,
        width: FLOATING_ACTION_SIZE,
        height: FLOATING_ACTION_SIZE,
    });
});

test('Nút POS xếp cao hơn Copilot một bậc khi Copilot hiển thị và không chồng nhau', () => {
    const pos = getPosFloatingButtonPosition(true);
    const copilotTop = FLOATING_ACTION_BOTTOM + FLOATING_ACTION_SIZE;

    assert.equal(pos.right, FLOATING_ACTION_RIGHT);
    assert.equal(pos.width, FLOATING_ACTION_SIZE);
    assert.equal(pos.height, FLOATING_ACTION_SIZE);
    assert.equal(pos.bottom, copilotTop + FLOATING_ACTION_GAP);
    assert.ok(pos.bottom >= copilotTop, 'Nút POS không được chồng lên nút Copilot');
});

test('SalesPage dùng helper vị trí dùng chung và kiểm tra PackageKey.AI', () => {
    const salesPageSrc = readFileSync(resolve(import.meta.dirname, '../../pages/SalesPage.tsx'), 'utf8');
    assert.ok(salesPageSrc.includes('getPosFloatingButtonPosition'));
    assert.ok(salesPageSrc.includes('PackageKey.AI'));
});
