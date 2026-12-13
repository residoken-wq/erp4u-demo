export interface PosReturnLine {
  order_item_id: number;
  sku: string;
  returnable_quantity: number;
}

export interface PosReturnSelection {
  order_item_id: number;
  quantity: number;
}

export interface PosReturnPreview {
  order_id: number;
  order_code: string;
  items: PosReturnLine[];
  refund_amount: number;
  eligible: boolean;
  blocking_reasons: string[];
  guidance: string | null;
}

export interface PosReturnResult {
  replayed?: boolean;
  order_code: string;
  return_code: string;
  refund_amount: number;
}

export interface PosReturnRequest {
  order_id: number;
  pos_shift_id: number;
  expected_refund_amount: number;
  reason: string;
  items: PosReturnSelection[];
}

export interface PosReturnPending {
  request_key: string;
  recorded: boolean;
  result?: PosReturnResult;
}

export const posReceiptQr = (orderCode: string) => `ERP4U:POS:V1:${orderCode}`;

interface PosReturnDraft {
  receipt: string;
  quantities: Record<number, number>;
  request_key?: string;
}

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const draftPrefix = 'erp4u:pos-return-draft:v1:';
const draftLifetimeMs = 8 * 60 * 60 * 1000;

export function posReturnDraftKey(userId: number | null, shiftId?: number) {
  return userId && shiftId ? `${draftPrefix}${userId}:${shiftId}` : undefined;
}

export function readPosReturnDraft(storage: DraftStorage, key: string, now = Date.now()): PosReturnDraft | undefined {
  try {
    const raw = storage.getItem(key);
    if (!raw) return;
    const { expiresAt, draft } = JSON.parse(raw);
    if (Number.isFinite(expiresAt) && expiresAt > now && typeof draft?.receipt === 'string' &&
        draft.quantities && typeof draft.quantities === 'object') {
      const sanitized: PosReturnDraft = { receipt: draft.receipt, quantities: draft.quantities };
      const requestKey = draft.request_key ?? draft.retry?.request_key;
      if (typeof requestKey === 'string') sanitized.request_key = requestKey;
      if ('reason' in draft || 'retry' in draft) {
        storage.setItem(key, JSON.stringify({ expiresAt, draft: sanitized }));
      }
      return sanitized;
    }
    storage.removeItem(key);
  } catch {
    // Storage can be unavailable in restricted browser sessions.
  }
}

export function writePosReturnDraft(
  storage: DraftStorage, key: string, draft?: PosReturnDraft, now = Date.now(), expectedRequestKey?: string,
) {
  try {
    if (readPosReturnDraft(storage, key, now)?.request_key !== expectedRequestKey) return false;
    if (draft?.receipt.trim()) {
      const { receipt, quantities, request_key } = draft;
      storage.setItem(key, JSON.stringify({
        expiresAt: now + draftLifetimeMs, draft: { receipt, quantities, request_key },
      }));
    } else {
      storage.removeItem(key);
    }
  } catch {
    // Storage can be unavailable in restricted browser sessions.
  }
  return true;
}

export function clearPosReturnDrafts(storage: Storage) {
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (key?.startsWith(draftPrefix)) storage.removeItem(key);
  }
}

export function prunePosReturnDrafts(storage: Storage) {
  try {
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key?.startsWith(draftPrefix)) readPosReturnDraft(storage, key);
    }
  } catch {
    // Storage can be unavailable in restricted browser sessions.
  }
}

export function reconcilePosReturnSelection(
  lines: PosReturnLine[],
  selection: Record<number, number>,
): PosReturnSelection[] {
  return lines.flatMap(({ order_item_id, returnable_quantity }) => {
    const quantity = Math.min(selection[order_item_id] ?? 0, returnable_quantity);
    return Number.isFinite(quantity) && quantity >= 0.01
      ? [{ order_item_id, quantity: Number(quantity.toFixed(2)) }]
      : [];
  });
}

export function getPosReturnAttempt(
  request: PosReturnRequest,
  previous: { signature: string; request_key: string } | null,
  makeKey: () => string,
) {
  const signature = JSON.stringify([
    request.order_id, request.pos_shift_id, request.reason.trim(),
    [...request.items].sort((a, b) => a.order_item_id - b.order_item_id),
  ]);
  return previous?.signature === signature ? previous : { signature, request_key: makeKey() };
}
