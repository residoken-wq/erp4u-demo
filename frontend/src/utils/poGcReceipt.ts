/**
 * PO gia công — tính Tổng / Đã giao / Còn lại cho modal "Tạo Phiếu Kho" (nhiều đợt giao).
 * Quy tắc khớp với BE (`validatePoReceiptItems`): Đã giao = phiếu nhập NHÁP + ĐÃ XÁC NHẬN (không tính phiếu huỷ).
 * Số lượng tính bằng phần trăm đơn vị (x100) để tránh sai số số thực.
 */

export interface PoGcReceiptRow {
    key: string;
    kind: 'ITEM' | 'OUTPUT';
    po_item_id: number | null;
    product_id: number | null;
    material_id: number | null;
    code: string;
    name: string;
    unit: string;
    total: number;
    draft: number;
    confirmed: number;
    delivered: number;
    remaining: number;
}

const toUnits = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const fromUnits = (u: number): number => u / 100;

const parseOutputs = (po: any): any[] => {
    let list = po?.semi_finished_products;
    if (typeof list === 'string') {
        try { list = JSON.parse(list); } catch { list = []; }
    }
    return Array.isArray(list) ? list : [];
};

/** Hạn mức đầu ra BTP/TP theo product_id (x100); rỗng nếu PO không cấu hình đầu ra. */
export function outputLimitUnits(po: any): Map<number, { units: number; name: string; code: string; unit: string }> {
    const result = new Map<number, { units: number; name: string; code: string; unit: string }>();
    if (po?.type !== 'OUTSOURCING') return result;
    for (const o of parseOutputs(po)) {
        const productId = Number(o?.product_id);
        const units = toUnits(o?.output_quantity ?? o?.quantity ?? 1);
        if (!Number.isSafeInteger(productId) || productId <= 0 || units <= 0) continue;
        const prev = result.get(productId);
        result.set(productId, {
            units: (prev?.units ?? 0) + units,
            name: prev?.name || o?.btp_name || o?.product_name || `SP #${productId}`,
            code: prev?.code || o?.btp_code || '',
            unit: prev?.unit || o?.unit || '',
        });
    }
    return result;
}

/**
 * Dựng các dòng của modal. Nếu PO có cấu hình đầu ra (BTP) thì giao theo đầu ra (đúng ưu tiên mã BTP hiện tại),
 * ngược lại giao theo các dòng hàng của PO.
 */
export function buildPoGcReceiptRows(po: any, items: any[], receipts: any[]): PoGcReceiptRow[] {
    const outputs = outputLimitUnits(po);
    const live = (receipts || []).filter((r) => r && r.status !== 'CANCELLED');
    const sumLines = (match: (line: any) => boolean) => {
        let draft = 0;
        let confirmed = 0;
        for (const r of live) {
            for (const line of r.items || []) {
                if (!match(line)) continue;
                const u = toUnits(line.quantity);
                if (r.status === 'COMPLETED') confirmed += u; else draft += u;
            }
        }
        return { draft, confirmed };
    };

    if (outputs.size > 0) {
        return Array.from(outputs.entries()).map(([productId, o]) => {
            const { draft, confirmed } = sumLines((l) => !l.po_item_id && !l.material_id && Number(l.product_id) === productId);
            const delivered = draft + confirmed;
            return {
                key: `out-${productId}`, kind: 'OUTPUT' as const, po_item_id: null, product_id: productId, material_id: null,
                code: o.code, name: o.name, unit: o.unit, total: fromUnits(o.units),
                draft: fromUnits(draft), confirmed: fromUnits(confirmed), delivered: fromUnits(delivered),
                remaining: fromUnits(Math.max(0, o.units - delivered)),
            };
        });
    }

    const poItems = items || [];
    return poItems.filter((i) => i && i.id != null).map((item) => {
        const { draft, confirmed } = sumLines((l) => {
            if (l.po_item_id) return Number(l.po_item_id) === Number(item.id);
            // Phiếu cũ chưa gắn dòng PO: chỉ tính khi khớp duy nhất một dòng PO (giống BE).
            const matches = poItems.filter((i) => l.material_id
                ? Number(i.material_id ?? i.material?.id) === Number(l.material_id)
                : l.product_id && Number(i.product_id ?? i.product?.id) === Number(l.product_id));
            return matches.length === 1 && Number(matches[0].id) === Number(item.id);
        });
        const total = toUnits(item.quantity);
        const delivered = draft + confirmed;
        return {
            key: `item-${item.id}`, kind: 'ITEM' as const, po_item_id: Number(item.id),
            product_id: item.product?.id ?? item.product_id ?? null,
            material_id: item.material?.id ?? item.material_id ?? null,
            code: item.product?.sku ?? item.material?.code ?? '',
            name: item.product?.name ?? item.material?.name ?? item.description ?? '',
            unit: item.product?.unit ?? item.material?.unit ?? item.unit ?? '',
            total: fromUnits(total), draft: fromUnits(draft), confirmed: fromUnits(confirmed),
            delivered: fromUnits(delivered), remaining: fromUnits(Math.max(0, total - delivered)),
        };
    });
}

/** Lỗi nhập "SL giao đợt này" (null = hợp lệ). 0 = không giao dòng này. */
export function validateDeliverQty(qty: unknown, remaining: number): string | null {
    if (qty === null || qty === undefined || qty === '') return null;
    const n = Number(qty);
    if (!Number.isFinite(n) || n < 0) return 'Số lượng không được âm';
    if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) return 'Tối đa 2 chữ số thập phân';
    if (toUnits(n) > toUnits(remaining)) return `Vượt số lượng còn lại (${remaining})`;
    return null;
}

/** Danh sách dòng gửi API (bỏ dòng SL 0/trống) — null nếu có dòng sai hoặc không có dòng nào để giao. */
export function buildReceiptPayload(rows: PoGcReceiptRow[], qtyByKey: Record<string, number | null | undefined>) {
    const lines: Array<{ po_item_id?: number; material_id?: number; product_id?: number; quantity: number }> = [];
    for (const row of rows) {
        const qty = qtyByKey[row.key];
        if (qty === null || qty === undefined || Number(qty) === 0) continue;
        if (validateDeliverQty(qty, row.remaining)) return null;
        const quantity = Math.round(Number(qty) * 100) / 100;
        if (row.kind === 'OUTPUT') lines.push({ product_id: row.product_id!, quantity });
        else lines.push({
            po_item_id: row.po_item_id!,
            ...(row.material_id ? { material_id: row.material_id } : {}),
            ...(row.product_id ? { product_id: row.product_id } : {}),
            quantity,
        });
    }
    return lines.length > 0 ? lines : null;
}

/** Tổng kết đợt giao hiện tại: số dòng, tổng SL đợt này, tổng còn lại sau đợt này. */
export function summarizeBatch(rows: PoGcReceiptRow[], qtyByKey: Record<string, number | null | undefined>) {
    let batch = 0;
    let remainingAfter = 0;
    let lineCount = 0;
    for (const row of rows) {
        const u = toUnits(qtyByKey[row.key] ?? 0);
        if (u > 0) lineCount += 1;
        batch += u;
        remainingAfter += Math.max(0, toUnits(row.remaining) - u);
    }
    return { lineCount, batch: fromUnits(batch), remainingAfter: fromUnits(remainingAfter) };
}
