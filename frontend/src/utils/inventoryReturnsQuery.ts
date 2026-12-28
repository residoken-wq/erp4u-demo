export const INVENTORY_RETURN_TAB_STATUSES = ['APPROVED', 'RECEIVED', 'COMPLETED'] as const;

export function buildInventoryReturnsUrl(search?: string): string {
  const q = (search || '').trim();
  let url = '/inventory/sales-returns?limit_mode=1&statuses=' + INVENTORY_RETURN_TAB_STATUSES.join(',');
  if (q) url += '&search=' + encodeURIComponent(q);
  return url;
}

export function filterInventoryReturns<T extends Record<string, any>>(
  returns: T[],
  statusFilter: string,
  searchText: string,
  serverSearched: boolean,
): T[] {
  const q = searchText.trim().toLowerCase();
  return returns.filter((r) => {
    if (statusFilter === 'ALL') {
      if (!(INVENTORY_RETURN_TAB_STATUSES as readonly string[]).includes(r.status)) return false;
    } else if (r.status !== statusFilter) {
      return false;
    }
    if (q && !serverSearched) {
      return Boolean(
        r.return_code?.toLowerCase().includes(q) ||
          r.order_code?.toLowerCase().includes(q) ||
          r.customer_name?.toLowerCase().includes(q),
      );
    }
    return true;
  });
}
