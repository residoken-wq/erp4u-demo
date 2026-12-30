import { toVnDateString } from './dateUtils.ts';

export function poUpdatePayload(po: any, items: unknown[], packing: unknown[]) {
    const pooled = po.type === 'POOLED';
    return {
        items: pooled ? undefined : items,
        packing_list_details: packing,
        supplier_id: po.supplier?.id,
        project_id: po.project_id,
        task_id: po.task_id,
        note: po.note,
        expected_delivery_date: po.expected_delivery_date === undefined ? undefined : toVnDateString(po.expected_delivery_date),
        vat_rate: pooled ? undefined : po.vat_rate,
    };
}
