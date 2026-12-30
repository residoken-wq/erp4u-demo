// PostgreSQL decimal values can arrive as strings even when the form is untouched.
export function normalizeReceiptQuantity(original: number | string, entered: number | string = original): number {
    return Number(entered);
}

/** Tính thông tin ĐM / Đặt / Giao / Ma trận cho từng dòng PNK theo đúng po_item_id. */
export function getReceiptItemDeliveryInfo(receipt: any, item: any, idx?: number, purchaseOrders: any[] = []) {
    const po = receipt.purchase_order || purchaseOrders.find(p => p.id === receipt.po_id);
    const packingListDetails: any[] = po?.packing_list_details || [];
    const poItems: any[] = [
        ...(po?.items || []),
        ...((po?.child_pos || []).flatMap((c: any) => c.items || [])),
    ];

    const matchesPoItemMaterialOrName = (pi: any) =>
        (item.material_id && (pi.material_id === item.material_id || pi.material?.id === item.material_id)) ||
        (item.product_id && (pi.product_id === item.product_id || pi.product?.id === item.product_id)) ||
        (item.material?.name && (pi.material?.name === item.material.name || pi.description === item.material.name));

    const directPoItem = item.po_item && (item.po_item_id == null || Number(item.po_item.id) === Number(item.po_item_id))
        ? item.po_item
        : null;
    let matchedPoItem = directPoItem;
    if (!matchedPoItem && item.po_item_id != null) {
        matchedPoItem = poItems.find(pi => Number(pi.id) === Number(item.po_item_id)) || null;
    }
    if (!matchedPoItem && item.po_item_id == null) {
        matchedPoItem = poItems.find(matchesPoItemMaterialOrName) || null;
    }

    const receiptMatchingPoItemIds = new Set(
        (receipt?.items || [])
            .filter((ri: any) => ri.po_item_id != null && matchesPoItemMaterialOrName(ri))
            .map((ri: any) => Number(ri.po_item_id)),
    );
    const duplicateMaterialCount = Math.max(
        poItems.filter(matchesPoItemMaterialOrName).length,
        receiptMatchingPoItemIds.size,
    );

    let matchedPacking: any = null;
    if (packingListDetails.length > 0) {
        if (item.po_item_id != null) {
            matchedPacking = packingListDetails.find(
                (p: any) => p.po_item_id != null && Number(p.po_item_id) === Number(item.po_item_id)
            ) || null;
        }
        // Chỉ fallback theo material_id/name khi PO không có nhiều dòng cùng mã
        // để tránh lấy tổng đặt đã gộp của packing_list cũ cho từng dòng po_item_id.
        if (!matchedPacking && !(item.po_item_id != null && duplicateMaterialCount > 1)) {
            const candidate = packingListDetails.find((p: any) => {
                if (item.po_item_id != null && p.po_item_id != null && Number(p.po_item_id) !== Number(item.po_item_id)) {
                    return false;
                }
                if (item.material_id && p.material_id && Number(p.material_id) === Number(item.material_id)) return true;
                const matName = (item.material?.name || item.product?.name || '').toLowerCase().trim();
                const pMatName = (p.material_name || '').toLowerCase().trim();
                if (matName && pMatName && (matName === pMatName || matName.includes(pMatName) || pMatName.includes(matName))) return true;
                return false;
            });
            const isMergedPooledMismatch = Boolean(
                candidate &&
                candidate.po_item_id == null &&
                po?.type === 'POOLED' &&
                matchedPoItem &&
                candidate.quantity !== undefined &&
                candidate.quantity !== null &&
                candidate.quantity !== '' &&
                Number(candidate.quantity) !== Number(matchedPoItem.quantity || 0)
            );
            if (!isMergedPooledMismatch) {
                matchedPacking = candidate || null;
            }
            if (!matchedPacking && item.po_item_id == null && idx !== undefined && packingListDetails[idx]) {
                matchedPacking = packingListDetails[idx];
            }
        }
    }

    const normQty = matchedPacking?.quantity !== undefined && matchedPacking?.quantity !== null && matchedPacking?.quantity !== ''
        ? Number(matchedPacking.quantity)
        : (matchedPoItem?.quantity ? Number(matchedPoItem.quantity) : Number(item.quantity || 0));

    let orderQty = 0;

    let matchedBtp = null;
    if (po?.type === 'OUTSOURCING' && po?.semi_finished_products) {
        try {
            const btpList = typeof po.semi_finished_products === 'string'
                ? JSON.parse(po.semi_finished_products)
                : po.semi_finished_products;

            if (Array.isArray(btpList)) {
                matchedBtp = btpList.find((b: any) => {
                    const bProdId = b.product_id || b.product?.id;
                    const iProdId = item.product_id || item.product?.id;
                    return Number(bProdId) === Number(iProdId);
                });
            }
        } catch (e) {}
    }

    if (matchedBtp) {
        orderQty = Number(matchedBtp.output_quantity !== undefined ? matchedBtp.output_quantity : (matchedBtp.quantity || 0));
    } else if (po?.type === 'OUTSOURCING' && po?.semi_finished_products && !item.po_item_id) {
        orderQty = Number(item.quantity || 0);
    } else if (matchedPacking) {
        const matrixOrderTotal =
            Number(matchedPacking.n1 || 0) + Number(matchedPacking.n2 || 0) +
            Number(matchedPacking.c1 || 0) + Number(matchedPacking.c2 || 0) +
            Number(matchedPacking.g1 || 0) + Number(matchedPacking.g2 || 0) +
            Number(matchedPacking.odd || 0) + Number(matchedPacking.border || 0);
        orderQty = matrixOrderTotal > 0 ? matrixOrderTotal : (Number(matchedPacking.quantity) || Number(matchedPoItem?.quantity) || Number(item.quantity || 0));
    } else if (matchedPoItem) {
        orderQty = Number(matchedPoItem.quantity || 0);
    } else {
        orderQty = Number(item.quantity || 0);
    }

    const deliveryQty = Number(item.quantity || 0);

    const pData = item.packing_data || {};
    const matrix = {
        n1: { order: matchedPacking?.n1 ?? null, delivery: pData.n1 !== undefined ? pData.n1 : (matchedPacking?.n1_input ?? null) },
        n2: { order: matchedPacking?.n2 ?? null, delivery: pData.n2 !== undefined ? pData.n2 : (matchedPacking?.n2_input ?? null) },
        c1: { order: matchedPacking?.c1 ?? null, delivery: pData.c1 !== undefined ? pData.c1 : (matchedPacking?.c1_input ?? null) },
        c2: { order: matchedPacking?.c2 ?? null, delivery: pData.c2 !== undefined ? pData.c2 : (matchedPacking?.c2_input ?? null) },
        g1: { order: matchedPacking?.g1 ?? null, delivery: pData.g1 !== undefined ? pData.g1 : (matchedPacking?.g1_input ?? null) },
        g2: { order: matchedPacking?.g2 ?? null, delivery: pData.g2 !== undefined ? pData.g2 : (matchedPacking?.g2_input ?? null) },
        odd: { order: matchedPacking?.odd ?? null, delivery: pData.odd !== undefined ? pData.odd : (matchedPacking?.odd_input ?? null) },
        border: { order: matchedPacking?.border ?? null, delivery: pData.border !== undefined ? pData.border : (matchedPacking?.border_input ?? null) },
    };

    const hasMatrixData = Boolean(
        matchedPacking?.n1 || matchedPacking?.n2 || matchedPacking?.c1 || matchedPacking?.c2 ||
        matchedPacking?.g1 || matchedPacking?.g2 || matchedPacking?.odd || matchedPacking?.border ||
        pData.n1 !== undefined || pData.n2 !== undefined || pData.c1 !== undefined || pData.c2 !== undefined ||
        pData.g1 !== undefined || pData.g2 !== undefined || pData.odd !== undefined || pData.border !== undefined
    );

    return {
        matchedPoItem,
        matchedPacking,
        normQty,
        orderQty,
        deliveryQty,
        matrix,
        hasMatrixData,
        poFormCode: matchedPacking?.po_form_code || (idx !== undefined ? idx + 1 : 1)
    };
}

function addPfoCustomerNames(pfo: any, names: Set<string>) {
    if (!pfo) return;
    const directName = pfo.sales_order?.customer?.name || pfo.sales_order?.customer_name;
    if (directName) names.add(directName);
    if (Array.isArray(pfo.sales_orders)) {
        for (const so of pfo.sales_orders) {
            const n = so?.customer?.name || so?.customer_name;
            if (n) names.add(n);
        }
    }
}

/** Lấy tên khách hàng cho phiếu nhập kho; với PO gộp chỉ lấy qua PO con của các dòng thực có trên phiếu. */
export function getReceiptCustomerName(receipt: any, purchaseOrders: any[] = []): string {
    if (!receipt) return '';
    const po = receipt.purchase_order || purchaseOrders.find(p => p.id === receipt.po_id);

    const matchedChildPos: any[] = [];
    const seenChildIds = new Set<number>();
    const childPos: any[] = Array.isArray(po?.child_pos) ? po.child_pos : [];

    for (const item of receipt.items || []) {
        const directChild = item?.po_item?.purchase_order;
        if (directChild && !seenChildIds.has(Number(directChild.id))) {
            seenChildIds.add(Number(directChild.id));
            matchedChildPos.push(directChild);
            continue;
        }
        if (item?.po_item_id != null && childPos.length > 0) {
            const child = childPos.find((c: any) =>
                Array.isArray(c.items) && c.items.some((pi: any) => Number(pi.id) === Number(item.po_item_id)),
            );
            if (child && !seenChildIds.has(Number(child.id))) {
                seenChildIds.add(Number(child.id));
                matchedChildPos.push(child);
            }
        }
    }

    if (po?.type === 'POOLED' || matchedChildPos.length > 0) {
        if (matchedChildPos.length > 0) {
            const names = new Set<string>();
            for (const child of matchedChildPos) {
                addPfoCustomerNames(child.pfo || child.plan, names);
            }
            if (names.size > 0) return Array.from(names).join(', ');
            return '';
        }
    }

    if (!po) return '';
    const directNames = new Set<string>();
    addPfoCustomerNames(po.pfo || po.plan, directNames);
    if (directNames.size > 0) return Array.from(directNames).join(', ');

    if (po.type === 'POOLED' && childPos.length > 0) {
        const fallbackNames = new Set<string>();
        for (const c of childPos) {
            addPfoCustomerNames(c.pfo || c.plan, fallbackNames);
        }
        if (fallbackNames.size > 0) return Array.from(fallbackNames).join(', ');
    }
    return '';
}
