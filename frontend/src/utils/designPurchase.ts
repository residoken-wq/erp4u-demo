export function designOrders(rows: any[]) {
    return rows.filter(po => po.type === 'OUTSOURCING' &&
        ['DRAFT', 'ORDERED', 'SENT', 'CONFIRMED'].includes(po.status) &&
        po.items?.some((item: any) => designItemName(item).includes('gia công in')));
}

export function designItemName(item: any): string {
    return (item.description || item.product?.name || item.material?.name || '').toLowerCase();
}

// Detail can reorder lines and recover legacy products. Keep the list's product and quantity defaults.
export function createDesignSelection() {
    let sequence = 0;
    return {
        cancel() { ++sequence; },
        async load(po: any, item: any, fetchPO: (id: number) => Promise<any>,
            fetchDesign: ((id: number) => Promise<any>) | undefined,
            apply: (po: any, item: any, design: any) => void, fail: () => void) {
            const request = ++sequence;
            try {
                const detail = await fetchPO(po.id);
                if (request !== sequence) return;
                const line = detail?.items?.find((i: any) => i.id === item.id);
                if (!line || detail.id !== po.id) throw new Error('Không tìm thấy dòng PO');
                let design = null;
                let designFailed = false;
                if (line.design_order_id && fetchDesign) {
                    try {
                        design = await fetchDesign(line.design_order_id);
                    } catch {
                        // Optional prefill must not prevent working with a valid PO line.
                        designFailed = true;
                    }
                }
                if (request !== sequence) return;
                apply({ ...po, pfo: detail.pfo, plan: detail.plan, customer_id: detail.customer_id },
                    { ...item, design_order_id: line.design_order_id }, design);
                if (designFailed) fail();
            } catch {
                if (request === sequence) fail();
            }
        },
    };
}
