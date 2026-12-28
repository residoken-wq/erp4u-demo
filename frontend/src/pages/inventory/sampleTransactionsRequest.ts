export interface SampleTransactionsPayload {
  items?: unknown[];
  transactions?: unknown[];
  truncated?: boolean;
}

export interface SampleTransactionsHandlers<T = any> {
  setLoading: (loading: boolean) => void;
  setTransactions: (rows: T[]) => void;
  setTransactionsTruncated: (truncated: boolean) => void;
  onError: (error: unknown) => void;
}

export interface SeqRef {
  current: number;
}

export function normalizeSampleTransactionsPayload<T = any>(payload: unknown): {
  rows: T[];
  truncated: boolean;
} {
  if (Array.isArray(payload)) {
    return { rows: payload as T[], truncated: false };
  }
  const obj = payload as SampleTransactionsPayload | null | undefined;
  const rawRows = obj?.items ?? obj?.transactions ?? [];
  return {
    rows: Array.isArray(rawRows) ? (rawRows as T[]) : [],
    truncated: Boolean(obj?.truncated),
  };
}

/**
 * Runs a sample-transactions fetch and applies the result or error only if it is
 * still the latest request started via `seqRef`.
 */
export async function runLatestSampleTransactionsRequest<T = any>(
  seqRef: SeqRef,
  fetcher: () => Promise<unknown>,
  handlers: SampleTransactionsHandlers<T>,
): Promise<boolean> {
  const seq = ++seqRef.current;
  handlers.setLoading(true);
  try {
    const payload = await fetcher();
    if (seq !== seqRef.current) return false;
    const { rows, truncated } = normalizeSampleTransactionsPayload<T>(payload);
    handlers.setTransactions(rows);
    handlers.setTransactionsTruncated(truncated);
    handlers.setLoading(false);
    return true;
  } catch (error) {
    if (seq !== seqRef.current) return false;
    handlers.setTransactions([]);
    handlers.setTransactionsTruncated(false);
    handlers.onError(error);
    handlers.setLoading(false);
    return false;
  }
}
