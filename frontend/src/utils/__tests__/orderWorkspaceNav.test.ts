import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOrderWorkspaceBack, buildOrderWorkspacePath } from '../orderWorkspaceNav.ts';

test('quay lại: có lịch sử ⇒ back', () => {
  assert.deepEqual(resolveOrderWorkspaceBack(2), { kind: 'back' });
});
test('quay lại: mở trực tiếp ⇒ /orders', () => {
  assert.deepEqual(resolveOrderWorkspaceBack(0), { kind: 'path', path: '/orders' });
  assert.deepEqual(resolveOrderWorkspaceBack(undefined), { kind: 'path', path: '/orders' });
});
test('đường dẫn trang đơn', () => {
  assert.equal(buildOrderWorkspacePath(12), '/orders/12');
  assert.equal(buildOrderWorkspacePath(null), null);
  assert.equal(buildOrderWorkspacePath('a/b'), null);
});
