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

function cleanCodes(codes: unknown): string[] {
    return Array.isArray(codes) ? [...new Set(codes.map(c => String(c ?? '').trim()).filter(Boolean))] : [];
}

/**
 * Lập phân bổ phiếu thu/chi theo các mã đơn đã chọn: chia số tiền theo giá trị đơn
 * (mã không có trong danh sách đơn → trọng số 1). Thiếu mã hoặc số tiền ≤ 0 → không phân bổ.
 */
export function buildReceiptAllocations(
    codes: unknown,
    amount: unknown,
    orders: { order_code: string; total_amount?: number | string | null }[],
): ReceiptAllocation[] {
    const list = cleanCodes(codes);
    const total = Number(amount) || 0;
    if (list.length === 0 || total <= 0) return [];
    const found = list.map(code => orders.find(s => s.order_code === code));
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

/** Phiếu thu chọn từ 2 mã đơn trở lên mà chưa có phân bổ → trả thông báo lỗi để chặn lưu. */
export function receiptAllocationError(type: unknown, codes: unknown, allocations: unknown): string | null {
    if (type !== 'INCOME' || cleanCodes(codes).length < 2) return null;
    const lines = Array.isArray(allocations) ? allocations.filter((a: any) => a && String(a.refCode ?? '').trim()) : [];
    return lines.length > 0 ? null : 'Phiếu thu nhiều đơn hàng cần phân bổ số tiền cho từng đơn. Hãy nhập số tiền để hệ thống tự chia, hoặc thêm dòng phân bổ.';
}
