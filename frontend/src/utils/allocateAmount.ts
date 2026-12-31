/**
 * Chia một khoản tiền (đồng) theo trọng số thành các phần nguyên, tổng luôn bằng số tiền gốc.
 * Trọng số không hợp lệ hoặc tổng trọng số bằng 0 → chia đều. Phần dư dồn cho các phần có
 * phần lẻ lớn nhất (cách chia phần dư lớn nhất), hoà thì ưu tiên phần đứng trước.
 */
export function allocateAmount(amount: number, weights: number[]): number[] {
    const n = weights.length;
    if (n === 0) return [];
    const total = Math.round(Number(amount) || 0);
    const clean = weights.map(w => (Number.isFinite(Number(w)) && Number(w) > 0 ? Number(w) : 0));
    const weightSum = clean.reduce((s, w) => s + w, 0);
    const shares = weightSum > 0 ? clean.map(w => (total * w) / weightSum) : clean.map(() => total / n);
    const floors = shares.map(Math.floor);
    let remainder = total - floors.reduce((s, v) => s + v, 0);
    const order = shares
        .map((share, i) => ({ i, frac: share - floors[i] }))
        .sort((a, b) => b.frac - a.frac || a.i - b.i);
    for (let k = 0; remainder > 0 && k < order.length; k++, remainder--) floors[order[k].i] += 1;
    return floors;
}

export interface ReceiptAllocation {
    refCode: string;
    amount: number;
}

export interface AllocationOrder {
    id?: number | string | null;
    order_code: string;
    order_date?: string | Date | null;
    total_amount?: number | string | null;
    remaining_amount?: number | string | null;
}

export interface BuildReceiptAllocationsOptions {
    type?: string | null;
    /** Phân bổ đã ghi sổ của chính phiếu đang sửa để cộng trả vào số còn nợ trước khi chia lại. */
    existingAllocations?: readonly { refCode?: string | null; amount?: number | string | null }[] | null;
}

export interface ReceiptAllocationResult {
    allocations: ReceiptAllocation[];
    mode: 'oldest_first' | 'proportional_fallback' | 'legacy';
    zeroAmountCodes: string[];
    excessAmount: number;
    excessTargetCode: string | null;
    missingDebtInfo: boolean;
    missingDebtCodes: string[];
}

function cleanCodes(codes: unknown): string[] {
    return Array.isArray(codes) ? [...new Set(codes.map(c => String(c ?? '').trim()).filter(Boolean))] : [];
}

function toCents(value: unknown): number {
    const num = Number(value);
    if (!Number.isFinite(num)) return NaN;
    const [digits, exponent = '0'] = num.toString().split('e');
    return Math.round(Number(digits + 'e' + (Number(exponent) + 2)));
}

function parseOrderTimestamp(value: string | Date | null | undefined): number {
    if (value instanceof Date) {
        const ms = value.getTime();
        return Number.isFinite(ms) ? ms : Infinity;
    }
    if (typeof value === 'string' && value.trim()) {
        const ms = Date.parse(value.trim());
        return Number.isFinite(ms) ? ms : Infinity;
    }
    return Infinity;
}

function parseOrderId(value: number | string | null | undefined): number {
    if (value === null || value === undefined || value === '') return Infinity;
    const n = Number(value);
    return Number.isFinite(n) ? n : Infinity;
}

function hasValidRemaining(order: AllocationOrder | undefined): order is AllocationOrder {
    if (!order) return false;
    const raw = order.remaining_amount;
    if (raw === null || raw === undefined || String(raw).trim() === '') return false;
    return Number.isFinite(Number(raw));
}

function findOrderByCode(orders: readonly AllocationOrder[], code: string): AllocationOrder | undefined {
    const exact = orders.find(s => s.order_code === code);
    if (exact) return exact;
    const lower = code.toLowerCase();
    return orders.find(s => String(s.order_code ?? '').trim().toLowerCase() === lower);
}

function buildProportionalAllocations(
    list: string[],
    total: number,
    orders: readonly AllocationOrder[],
): ReceiptAllocation[] {
    const found = list.map(code => findOrderByCode(orders, code));
    const orderSum = found.reduce((sum, so) => sum + (so ? Number(so.total_amount) || 0 : 0), 0);
    const weights = found.map(so => (orderSum > 0 && so ? Number(so.total_amount) : 1));
    // Giữ cách chia đồng nguyên, chỉ chia theo xu khi phiếu có phần lẻ.
    const scale = Number.isInteger(total) ? 1 : 100;
    // Dịch dấu thập phân như allocationCents ở BE để 1.005 không bị làm tròn xuống.
    const [digits, exponent = '0'] = total.toString().split('e');
    const units = scale === 1 ? total : Number(digits + 'e' + (Number(exponent) + 2));
    const parts = allocateAmount(units, weights);
    return list.map((refCode, i) => ({ refCode, amount: parts[i] / scale }));
}

/** Trích xuất phần phân bổ đã ghi sổ của phiếu thu cũ (COMPLETED) để cộng trả vào nợ khi chia lại. */
export function getExistingReceiptAllocations(
    tx: {
        type?: string | null;
        status?: string | null;
        is_external_order?: boolean | null;
        reference_code?: string | string[] | null;
        amount?: number | string | null;
        allocations?: readonly { refCode?: string | null; amount?: number | string | null }[] | null;
    } | null | undefined,
): ReceiptAllocation[] {
    if (!tx || tx.is_external_order || tx.type !== 'INCOME') return [];
    // Phiếu DRAFT chưa trừ vào remaining_amount trên máy chủ nên không cộng trả.
    if (tx.status && tx.status !== 'COMPLETED') return [];
    if (Array.isArray(tx.allocations) && tx.allocations.length > 0) {
        return tx.allocations
            .map(a => ({ refCode: String(a?.refCode ?? '').trim(), amount: Number(a?.amount) || 0 }))
            .filter(a => a.refCode && a.amount > 0);
    }
    const rawRef = Array.isArray(tx.reference_code)
        ? (tx.reference_code.length === 1 ? tx.reference_code[0] : '')
        : String(tx.reference_code ?? '');
    const code = rawRef.trim();
    const amt = Number(tx.amount) || 0;
    if (code && !code.includes(',') && amt > 0) {
        return [{ refCode: code, amount: amt }];
    }
    return [];
}

/**
 * Tính phân bổ phiếu thu/chi:
 * - Phiếu THU (`INCOME`): trả hết nợ đơn cũ nhất trước (`order_date` nhỏ hơn, bằng nhau thì `id` nhỏ hơn);
 *   bỏ dòng 0 đ (máy chủ không nhận dòng ≤ 0), đặt phần dư vào đơn mới nhất, thiếu số nợ thì chia theo tỷ lệ.
 * - Phiếu CHI (`EXPENSE`) hoặc không truyền loại: giữ cách chia tỷ lệ theo giá trị đơn.
 */
export function planReceiptAllocations(
    codes: unknown,
    amount: unknown,
    orders: readonly AllocationOrder[],
    options?: BuildReceiptAllocationsOptions,
): ReceiptAllocationResult {
    const list = cleanCodes(codes);
    const total = Number(amount) || 0;
    const isIncome = options?.type === 'INCOME';
    if (list.length === 0 || total <= 0) {
        return {
            allocations: [],
            mode: isIncome ? 'oldest_first' : 'legacy',
            zeroAmountCodes: [],
            excessAmount: 0,
            excessTargetCode: null,
            missingDebtInfo: false,
            missingDebtCodes: [],
        };
    }

    if (!isIncome) {
        return {
            allocations: buildProportionalAllocations(list, total, orders),
            mode: 'legacy',
            zeroAmountCodes: [],
            excessAmount: 0,
            excessTargetCode: null,
            missingDebtInfo: false,
            missingDebtCodes: [],
        };
    }

    const totalCents = toCents(total);
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
        return {
            allocations: [],
            mode: 'oldest_first',
            zeroAmountCodes: [],
            excessAmount: 0,
            excessTargetCode: null,
            missingDebtInfo: false,
            missingDebtCodes: [],
        };
    }

    const resolvedOrders = list.map(code => ({ code, order: findOrderByCode(orders, code) }));
    const missingDebtCodes = resolvedOrders
        .filter(item => !hasValidRemaining(item.order))
        .map(item => item.code);

    if (missingDebtCodes.length > 0) {
        const proportional = buildProportionalAllocations(list, total, orders);
        const allocations: ReceiptAllocation[] = [];
        const zeroAmountCodes: string[] = [];
        for (const item of proportional) {
            if (toCents(item.amount) > 0) allocations.push(item);
            else zeroAmountCodes.push(item.refCode);
        }
        return {
            allocations,
            mode: 'proportional_fallback',
            zeroAmountCodes,
            excessAmount: 0,
            excessTargetCode: null,
            missingDebtInfo: true,
            missingDebtCodes,
        };
    }

    const existingCentsByCode = new Map<string, number>();
    for (const prev of options?.existingAllocations ?? []) {
        const ref = String(prev?.refCode ?? '').trim().toLowerCase();
        const prevCents = toCents(prev?.amount);
        if (ref && Number.isSafeInteger(prevCents) && prevCents > 0) {
            existingCentsByCode.set(ref, (existingCentsByCode.get(ref) ?? 0) + prevCents);
        }
    }

    const sorted = resolvedOrders
        .map((item, index) => {
            const order = item.order!;
            const existingCents = existingCentsByCode.get(item.code.toLowerCase()) ?? 0;
            return {
                code: item.code,
                index,
                orderTimestamp: parseOrderTimestamp(order.order_date),
                orderId: parseOrderId(order.id),
                debtCents: Math.max(0, toCents(order.remaining_amount) + existingCents),
            };
        })
        .sort((a, b) => {
            if (a.orderTimestamp !== b.orderTimestamp) return a.orderTimestamp - b.orderTimestamp;
            if (a.orderId !== b.orderId) return a.orderId - b.orderId;
            return a.index - b.index;
        });

    let remainingToAllocate = totalCents;
    const allocatedCents = new Array<number>(sorted.length).fill(0);
    for (let i = 0; i < sorted.length && remainingToAllocate > 0; i++) {
        const take = Math.min(remainingToAllocate, sorted[i].debtCents);
        allocatedCents[i] = take;
        remainingToAllocate -= take;
    }

    const excessCents = remainingToAllocate;
    if (excessCents > 0) {
        allocatedCents[sorted.length - 1] += excessCents;
    }

    const allocations: ReceiptAllocation[] = [];
    const zeroAmountCodes: string[] = [];
    for (let i = 0; i < sorted.length; i++) {
        if (allocatedCents[i] > 0) {
            allocations.push({ refCode: sorted[i].code, amount: allocatedCents[i] / 100 });
        } else {
            zeroAmountCodes.push(sorted[i].code);
        }
    }

    return {
        allocations,
        mode: 'oldest_first',
        zeroAmountCodes,
        excessAmount: excessCents / 100,
        excessTargetCode: excessCents > 0 ? sorted[sorted.length - 1].code : null,
        missingDebtInfo: false,
        missingDebtCodes: [],
    };
}

/**
 * Lập phân bổ phiếu thu/chi theo các mã đơn đã chọn.
 */
export function buildReceiptAllocations(
    codes: unknown,
    amount: unknown,
    orders: readonly AllocationOrder[],
    options?: BuildReceiptAllocationsOptions,
): ReceiptAllocation[] {
    return planReceiptAllocations(codes, amount, orders, options).allocations;
}

/** Dòng hiện trên biểu mẫu: giữ cả đơn được chia 0 đ để người lập phiếu còn sửa tay được. */
export function receiptAllocationRows(plan: Pick<ReceiptAllocationResult, 'allocations' | 'zeroAmountCodes'>): ReceiptAllocation[] {
    return [...plan.allocations, ...plan.zeroAmountCodes.map(refCode => ({ refCode, amount: 0 }))];
}

/** Máy chủ không nhận dòng 0 đ nên bỏ các dòng đó trước khi gửi; số âm giữ nguyên để máy chủ báo lỗi. */
export function dropZeroAllocations<T extends { amount?: number | string | null }>(rows: readonly T[]): T[] {
    return rows.filter(row => Number(row?.amount) !== 0);
}

/** Phiếu thu chọn từ 2 mã đơn trở lên mà chưa có phân bổ → trả thông báo lỗi để chặn lưu. */
export function receiptAllocationError(type: unknown, codes: unknown, allocations: unknown): string | null {
    if (type !== 'INCOME' || cleanCodes(codes).length < 2) return null;
    const lines = Array.isArray(allocations) ? allocations.filter((a: any) => a && String(a.refCode ?? '').trim()) : [];
    return lines.length > 0 ? null : 'Phiếu thu nhiều đơn hàng cần phân bổ số tiền cho từng đơn. Hãy nhập số tiền để hệ thống tự chia, hoặc thêm dòng phân bổ.';
}
