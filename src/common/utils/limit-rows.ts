export function limitRows<T>(rows: T[], limit: number, onTruncated?: () => void): T[] {
  if (rows.length <= limit) return rows;
  onTruncated?.();
  return rows.slice(0, limit);
}
