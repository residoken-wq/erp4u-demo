// Hàm thuần xử lý bảng đóng gói PO và đối chiếu SL đặt theo từng dòng PO (po_item_id).

const PACKING_FIELDS = ['n1', 'n2', 'c1', 'c2', 'g1', 'g2', 'odd', 'border'] as const;

function normalizePackingRow(p: any, fallbackId: number) {
    const out: any = {
        ...p,
        id: p.id || fallbackId,
        material_name: p.material_name,
        material_id: p.material_id || null,
        note: p.note || '',
    };
    for (const field of PACKING_FIELDS) {
        out[field] = p[field] ? String(p[field]) : '';
    }
    return out;
}

function mergePackingFields(target: any, src: any) {
    for (const field of PACKING_FIELDS) {
        if (src[field]) {
            target[field] = String((Number(target[field]) || 0) + Number(src[field]));
        }
    }
    if (src.note && (!target.note || !target.note.includes(src.note))) {
        target.note = target.note ? `${target.note}; ${src.note}` : src.note;
    }
}

function getPoItemDisplayName(item: any): string {
    return (item.material?.name || item.description || item.reference_name || item.sku || '-').trim();
}

function matchesLegacyPackingRow(item: any, p: any): boolean {
    const matId = item.material_id || item.material?.id || null;
    const pMatId = p.material_id || null;
    if (matId && pMatId) return Number(matId) === Number(pMatId);
    const itemName = (item.material?.name || item.description || item.reference_name || item.sku || '').trim().toLowerCase();
    const pName = (p.material_name || '').trim().toLowerCase();
    return Boolean(itemName && pName && itemName === pName);
}

/**
 * Tìm dòng PO tương ứng với một dòng trên bảng đóng gói/nhận hàng.
 * Ưu tiên khớp đúng `po_item_id`; chỉ fallback theo mã/tên khi dòng chưa gắn `po_item_id`.
 */
export function findMatchingPOItem(items: any[], row: any) {
    if (!items || !row) return null;
    if (row.po_item_id != null) {
        const matched = items.find((i: any) => i.id != null && String(i.id) === String(row.po_item_id));
        return matched || null;
    }
    if (row.agg_item_id != null) {
        const matched = items.find((i: any) => i.id != null && String(i.id) === String(row.agg_item_id));
        if (matched) return matched;
    }
    const rName = (row.material_name || '').trim().toLowerCase();
    const rId = row.material_id;
    return items.find((i: any) => {
        const iId = i.material_id || i.material?.id;
        if (rId && iId && Number(rId) === Number(iId)) return true;
        const iName = (i.material?.name || i.description || i.reference_name || i.sku || '').trim().toLowerCase();
        return iName && (iName === rName || (rName && (iName.includes(rName) || rName.includes(iName))));
    });
}

/** Đơn giá để phân biệt khi đơn mua có nhiều dòng cùng tên; dòng không trùng thì không cần. */
export function duplicateLinePrice(items: any[], row: any): number | null {
    const item = findMatchingPOItem(items, row);
    if (!item || item.unit_price == null) return null;
    const name = getPoItemDisplayName(item);
    const repeated = items.filter(other => getPoItemDisplayName(other) === name).length > 1;
    return repeated ? Number(item.unit_price) : null;
}

function aggregatePackingMap(list: any[], baseTime: number) {
    const map = new Map<string, any>();
    (list || []).forEach((p: any, idx: number) => {
        const nameKey = (p.material_name || '').trim().toLowerCase();
        const idKey = p.material_id ? `id-${p.material_id}` : null;
        const primaryKey = idKey || nameKey;
        if (!primaryKey) return;

        let existing = (idKey && map.get(idKey)) || (nameKey && map.get(nameKey));
        if (!existing) {
            existing = normalizePackingRow(p, baseTime + idx);
            if (idKey) map.set(idKey, existing);
            if (nameKey) map.set(nameKey, existing);
        } else {
            mergePackingFields(existing, p);
        }
    });
    return map;
}

/**
 * Đồng bộ Packing List với các dòng PO:
 * - PO gộp (`isPooled`): giữ nguyên tổng hợp từ các PO con.
 * - PO thường: mỗi dòng PO (`po_item_id`) là một dòng riêng; dữ liệu cũ chưa có `po_item_id`
 *   được rót lần lượt vào các dòng cùng mã theo thứ tự, dòng dư (nếu có) cộng vào dòng cuối cùng mã để không mất số.
 */
export function buildSyncedPackingList(
    savedPacking: any[] | undefined,
    items: any[],
    childAggregatedPacking?: any[],
    isPooled?: boolean
) {
    const baseTime = Date.now();
    const listItems = items || [];

    if (isPooled) {
        const savedMap = aggregatePackingMap(savedPacking || [], baseTime);
        const childMap = aggregatePackingMap(childAggregatedPacking || [], baseTime);
        const usedIds = new Set<string | number>();

        return listItems.map((item: any, idx: number) => {
            const matName = getPoItemDisplayName(item);
            const matId = item.material_id || item.material?.id || null;
            const nameKey = matName.toLowerCase();
            const idKey = matId ? `id-${matId}` : null;

            const saved = (idKey && savedMap.get(idKey)) || (nameKey && savedMap.get(nameKey));
            const child = (idKey && childMap.get(idKey)) || (nameKey && childMap.get(nameKey));
            const source = child || saved;
            const rawIdNum = Number(item?.id);
            const poItemId = Number.isInteger(rawIdNum) && rawIdNum > 0 ? rawIdNum : null;
            const aggItemId = poItemId == null && item?.id != null ? item.id : null;

            let rowId: string | number = source?.id || (baseTime + idx);
            while (usedIds.has(rowId)) {
                rowId = typeof rowId === 'number' ? rowId + 1 : `${rowId}-${idx}`;
            }
            usedIds.add(rowId);

            if (source) {
                return {
                    ...source,
                    id: rowId,
                    po_form_code: source.po_form_code !== undefined ? source.po_form_code : (idx + 1),
                    ...(poItemId != null ? { po_item_id: poItemId } : {}),
                    ...(aggItemId != null ? { agg_item_id: aggItemId } : {}),
                    material_name: matName || source.material_name,
                    material_id: matId || source.material_id,
                    quantity: item.quantity !== undefined ? item.quantity : source.quantity,
                };
            }
            return {
                id: rowId,
                po_form_code: idx + 1,
                ...(poItemId != null ? { po_item_id: poItemId } : {}),
                ...(aggItemId != null ? { agg_item_id: aggItemId } : {}),
                material_name: matName,
                material_id: matId,
                quantity: item.quantity,
                n1: '', n2: '', c1: '', c2: '', g1: '', g2: '', odd: '', border: '', note: '',
            };
        });
    }

    const byPoItemId = new Map<string, any>();
    const legacySaved: any[] = [];
    const currentIds = new Set(listItems.filter(item => item?.id != null).map(item => String(item.id)));
    (savedPacking || []).forEach((p: any, idx: number) => {
        if (!p) return;
        // Dòng PO có thể đã được tạo lại với id mới: id cũ không còn thì khớp theo mã để không mất số.
        if (p.po_item_id != null && currentIds.has(String(p.po_item_id))) {
            const key = String(p.po_item_id);
            const existing = byPoItemId.get(key);
            if (!existing) {
                byPoItemId.set(key, normalizePackingRow(p, baseTime + idx));
            } else {
                mergePackingFields(existing, p);
            }
        } else {
            legacySaved.push(p);
        }
    });

    const matchedSources: Array<any | null> = listItems.map((item: any) => {
        if (item?.id != null) {
            return byPoItemId.get(String(item.id)) || null;
        }
        return null;
    });

    // Rót lần lượt dữ liệu cũ (không có po_item_id) vào các dòng cùng mã chưa có dữ liệu theo thứ tự.
    const usedLegacyIndices = new Set<number>();
    listItems.forEach((item: any, idx: number) => {
        if (matchedSources[idx]) return;
        const matchIdx = legacySaved.findIndex(
            (p, pIdx) => !usedLegacyIndices.has(pIdx) && matchesLegacyPackingRow(item, p),
        );
        if (matchIdx !== -1) {
            usedLegacyIndices.add(matchIdx);
            matchedSources[idx] = normalizePackingRow(legacySaved[matchIdx], baseTime + idx);
        }
    });

    // Nếu dữ liệu cũ có nhiều dòng hơn số dòng PO cùng mã, dồn phần dư vào dòng cuối cùng mã để không mất số.
    legacySaved.forEach((p, pIdx) => {
        if (usedLegacyIndices.has(pIdx)) return;
        let lastMatchItemIdx = -1;
        for (let i = listItems.length - 1; i >= 0; i -= 1) {
            if (matchesLegacyPackingRow(listItems[i], p)) {
                lastMatchItemIdx = i;
                break;
            }
        }
        if (lastMatchItemIdx !== -1) {
            usedLegacyIndices.add(pIdx);
            if (matchedSources[lastMatchItemIdx]) {
                mergePackingFields(matchedSources[lastMatchItemIdx], p);
            } else {
                matchedSources[lastMatchItemIdx] = normalizePackingRow(p, baseTime + lastMatchItemIdx);
            }
        }
    });

    const childMap = childAggregatedPacking?.length ? aggregatePackingMap(childAggregatedPacking, baseTime) : null;
    const usedIds = new Set<string | number>();

    return listItems.map((item: any, idx: number) => {
        const matName = getPoItemDisplayName(item);
        const matId = item.material_id || item.material?.id || null;
        const poItemId = item?.id ?? null;

        let source = matchedSources[idx];
        if (!source && childMap) {
            const nameKey = matName.toLowerCase();
            const idKey = matId ? `id-${matId}` : null;
            source = (idKey && childMap.get(idKey)) || (nameKey && childMap.get(nameKey)) || null;
        }

        let rowId: string | number = source?.id || (baseTime + idx);
        while (usedIds.has(rowId)) {
            rowId = typeof rowId === 'number' ? rowId + 1 : `${rowId}-${idx}`;
        }
        usedIds.add(rowId);

        if (source) {
            return {
                ...source,
                id: rowId,
                po_form_code: source.po_form_code !== undefined ? source.po_form_code : (idx + 1),
                ...(poItemId != null ? { po_item_id: poItemId } : {}),
                material_name: matName || source.material_name,
                material_id: matId || source.material_id,
                quantity: item.quantity !== undefined ? item.quantity : source.quantity,
            };
        }
        return {
            id: rowId,
            po_form_code: idx + 1,
            ...(poItemId != null ? { po_item_id: poItemId } : {}),
            material_name: matName,
            material_id: matId,
            quantity: item.quantity,
            n1: '', n2: '', c1: '', c2: '', g1: '', g2: '', odd: '', border: '', note: '',
        };
    });
}

export function buildMatrixReceiptItems(
    validRows: any[],
    poItems: any[],
    canCreateInventory: boolean,
    options: { isPooled?: boolean } = {},
) {
    const items: any[] = [];
    for (const r of validRows) {
        const poItem = findMatchingPOItem(poItems, r);
        const totalQty =
            Number(r.n1_input || 0) + Number(r.n2_input || 0) +
            Number(r.c1_input || 0) + Number(r.c2_input || 0) +
            Number(r.g1_input || 0) + Number(r.g2_input || 0) +
            Number(r.odd_input || 0) + Number(r.border_input || 0);
        const quantity = canCreateInventory ? totalQty : Math.round(totalQty * 100) / 100;
        const packingData = {
            n1: Number(r.n1_input || 0), n2: Number(r.n2_input || 0),
            c1: Number(r.c1_input || 0), c2: Number(r.c2_input || 0),
            g1: Number(r.g1_input || 0), g2: Number(r.g2_input || 0),
            odd: Number(r.odd_input || 0), border: Number(r.border_input || 0)
        };

        const rawPoItemId = poItem?.id ?? r.po_item_id;
        const hasFakeId = rawPoItemId != null && (!Number.isInteger(Number(rawPoItemId)) || Number(rawPoItemId) <= 0);
        const isPooledRow = Boolean(options.isPooled || Array.isArray(poItem?.po_details) || hasFakeId);

        if (isPooledRow) {
            const details: any[] = Array.isArray(poItem?.po_details) ? poItem.po_details : [];
            const validDetails = details.filter((d) => Number.isInteger(Number(d?.po_item_id)) && Number(d?.po_item_id) > 0);
            if (!poItem || details.length === 0 || validDetails.length !== details.length) {
                const label = r.material_name || poItem?.description || 'mặt hàng đã chọn';
                throw new Error(`Không xác định được dòng PO con cho "${label}". Vui lòng kiểm tra lại hoặc nhập kho theo từng PO con.`);
            }

            if (validDetails.length === 1) {
                const d = validDetails[0];
                items.push({
                    po_item_id: Number(d.po_item_id),
                    material_id: d.material_id ?? (poItem?.material?.id || poItem?.material_id || r.material_id),
                    ...(d.product_id ?? poItem?.product_id ? { product_id: d.product_id ?? poItem?.product_id } : {}),
                    quantity,
                    packing_data: packingData,
                });
                continue;
            }

            let remainingUnits = Math.round(quantity * 100);
            const allocated: any[] = [];
            for (const d of validDetails) {
                if (remainingUnits <= 0) break;
                const rawRem = d.remaining !== undefined && d.remaining !== null
                    ? Number(d.remaining)
                    : Number(d.quantity || 0) - Number(d.delivered || 0) - Number(d.draft_quantity || 0);
                const capUnits = Math.max(0, Math.round(rawRem * 100));
                const take = Math.min(remainingUnits, capUnits);
                if (take > 0) {
                    allocated.push({
                        po_item_id: Number(d.po_item_id),
                        material_id: d.material_id ?? (poItem?.material?.id || poItem?.material_id || r.material_id),
                        ...(d.product_id ?? poItem?.product_id ? { product_id: d.product_id ?? poItem?.product_id } : {}),
                        quantity: take / 100,
                        packing_data: allocated.length === 0 ? packingData : null,
                    });
                    remainingUnits -= take;
                }
            }
            if (remainingUnits > 0) {
                if (allocated.length > 0) {
                    const last = allocated[allocated.length - 1];
                    last.quantity = Math.round((last.quantity * 100 + remainingUnits)) / 100;
                } else {
                    const lastDetail = validDetails[validDetails.length - 1];
                    allocated.push({
                        po_item_id: Number(lastDetail.po_item_id),
                        material_id: lastDetail.material_id ?? (poItem?.material?.id || poItem?.material_id || r.material_id),
                        ...(lastDetail.product_id ?? poItem?.product_id ? { product_id: lastDetail.product_id ?? poItem?.product_id } : {}),
                        quantity,
                        packing_data: packingData,
                    });
                }
            }
            items.push(...allocated);
            continue;
        }

        items.push({
            po_item_id: poItem?.id ?? r.po_item_id,
            material_id: poItem?.material?.id || poItem?.material_id || r.material_id,
            quantity,
            packing_data: packingData,
        });
    }
    return items;
}
