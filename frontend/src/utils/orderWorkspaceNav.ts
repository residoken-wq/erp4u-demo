/** Đích quay lại từ trang đơn hàng: có lịch sử trong app ⇒ lùi 1 bước (giữ bộ lọc), ngược lại về /orders. */
export type OrderWorkspaceBackTarget = { kind: 'back' } | { kind: 'path'; path: string };

export function resolveOrderWorkspaceBack(historyIdx: number | undefined | null): OrderWorkspaceBackTarget {
  return typeof historyIdx === 'number' && historyIdx > 0 ? { kind: 'back' } : { kind: 'path', path: '/orders' };
}

export function buildOrderWorkspacePath(id: number | string | null | undefined): string | null {
  if (id === null || id === undefined || id === '') return null;
  const s = String(id);
  return /^[A-Za-z0-9_-]+$/.test(s) ? `/orders/${s}` : null;
}
