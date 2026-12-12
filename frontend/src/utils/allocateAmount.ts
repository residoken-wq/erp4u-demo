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
