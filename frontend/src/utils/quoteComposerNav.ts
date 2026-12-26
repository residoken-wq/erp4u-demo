/** Đích quay lại từ trang soạn báo giá: có lịch sử trong app ⇒ lùi 1 bước, ngược lại về /sales. */
export type QuoteComposerBackTarget = { kind: 'back' } | { kind: 'path'; path: string };

export function resolveQuoteComposerBack(historyIdx: number | undefined | null): QuoteComposerBackTarget {
  return typeof historyIdx === 'number' && historyIdx > 0 ? { kind: 'back' } : { kind: 'path', path: '/sales' };
}

export function buildQuoteComposerPath(id: number | string | null | undefined): string | null {
  if (id === null || id === undefined || id === '') return null;
  const s = String(id);
  return /^[A-Za-z0-9_-]+$/.test(s) ? `/quotes/${s}` : null;
}
