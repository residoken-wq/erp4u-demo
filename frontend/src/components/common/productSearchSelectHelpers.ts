export interface ProductLookupOptionItem {
    id: number;
    sku?: string | null;
    code?: string | null;
    name: string;
    unit?: string;
    category?: string | null;
}

export interface ProductSelectOption {
    value: number;
    label: string;
}

/**
 * Ghép nhãn hiển thị chuẩn `SKU — Tên` cho ô chọn sản phẩm.
 */
export function formatProductLabel(item: Pick<ProductLookupOptionItem, 'sku' | 'code' | 'name'>): string {
    const sku = (item.sku ?? item.code ?? '').trim();
    const name = (item.name ?? '').trim();
    if (sku && name) return `${sku} — ${name}`;
    return sku || name;
}

export function mapProductsToSelectOptions(items: ProductLookupOptionItem[]): ProductSelectOption[] {
    return items.map((item) => ({
        value: item.id,
        label: formatProductLabel(item),
    }));
}

/**
 * Chỉ chấp nhận kết quả của lượt tìm kiếm mới nhất để chống phản hồi cũ ghi đè.
 */
export function isLatestSearchResponse(requestSeq: number, latestSeq: number): boolean {
    return requestSeq === latestSeq;
}

export function extractProductIds(value: number | number[] | null | undefined): number[] {
    const raw = Array.isArray(value) ? value : value != null ? [value] : [];
    const seen = new Set<number>();
    const ids: number[] = [];
    for (const item of raw) {
        const num = Number(item);
        if (Number.isSafeInteger(num) && num >= 1 && !seen.has(num)) {
            seen.add(num);
            ids.push(num);
        }
    }
    return ids;
}

export function getMissingProductIds(
    value: number | number[] | null | undefined,
    knownLabels: ReadonlyMap<number, string>,
    attemptedIds?: ReadonlySet<number>,
): number[] {
    return extractProductIds(value).filter(
        (id) => !knownLabels.has(id) && !(attemptedIds?.has(id) ?? false),
    );
}

export function chunkProductIds(ids: number[], chunkSize = 200): number[][] {
    const size = Math.max(1, Math.trunc(chunkSize));
    const chunks: number[][] = [];
    for (let i = 0; i < ids.length; i += size) {
        chunks.push(ids.slice(i, i + size));
    }
    return chunks;
}

/**
 * Giữ lại nhãn của các ID đang chọn (kể cả sản phẩm đã ngừng hoặc nằm ngoài kết quả tìm mới)
 * khi gộp cùng danh sách kết quả tìm kiếm hiện tại.
 */
export function mergeProductOptions(
    searchOptions: ProductSelectOption[],
    selectedIds: number[],
    knownLabels: ReadonlyMap<number, string>,
): ProductSelectOption[] {
    const merged: ProductSelectOption[] = [];
    const seen = new Set<number>();

    for (const opt of searchOptions) {
        if (!seen.has(opt.value)) {
            seen.add(opt.value);
            merged.push(opt);
        }
    }

    for (const id of selectedIds) {
        if (seen.has(id)) continue;
        const label = knownLabels.get(id);
        if (label) {
            seen.add(id);
            merged.push({ value: id, label });
        }
    }

    return merged;
}
