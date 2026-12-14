export const QC_RESULTS = {
    ACCEPT: 'Chấp nhận',
    CONDITIONAL_ACCEPT: 'Chấp nhận có điều kiện',
    REJECT: 'Loại',
    SORTING: 'Kiểm 100%',
} as const;

export type QcResult = keyof typeof QC_RESULTS;
export type QcSuggestion = 'ACCEPT' | 'REJECT';
export type QcScope = 'MATERIAL' | 'PRODUCT' | 'OUTSOURCING';
export const QC_SEVERITIES = ['critical', 'major', 'minor'] as const;
export const QC_SEVERITY_LABELS = { critical: 'Nghiêm trọng', major: 'Nặng', minor: 'Nhẹ' };
export const QC_RETURNABLE_RESULTS: readonly QcResult[] = ['REJECT', 'CONDITIONAL_ACCEPT', 'SORTING'];

export interface QcSamplingConfig {
    sampling_method: 'AQL' | 'FULL_100' | 'FIXED_PERCENT';
    inspection_level: string;
    aql_critical?: number | string;
    aql_major?: number | string;
    aql_minor?: number | string;
    fixed_percent?: number | string | null;
}

interface QcThreshold { ac: number; re: number; sampleSize: number }
export interface QcSamplingPlan {
    codeLetter: string | null;
    sampleSize: number;
    plans: Record<typeof QC_SEVERITIES[number], QcThreshold>;
}

export type QcCheckResult = 'PASS' | 'FAIL' | 'NA';
export interface QcSavedCheck {
    criterion_id: number;
    result: QcCheckResult;
    measured_value?: string | null;
    note?: string | null;
}

export interface QcInspectionLine {
    id: number;
    material_id: number | null;
    product_id: number | null;
    material_name?: string;
    product_name?: string;
    uom: string | null;
    lot_qty: number | string;
    defects_critical: number;
    defects_major: number;
    defects_minor: number;
    suggested_result: QcSuggestion | null;
    suggested_reason: string | null;
    accepted_qty: number | string | null;
    rejected_qty: number | string | null;
    criteria: { id: number; name: string; is_required: boolean; spec: string | null; tolerance: string | null }[];
    checks: QcSavedCheck[];
}

export interface QcReceiptInspection {
    id: number;
    code: string;
    status: string;
    goods_receipt_id: number;
    goods_receipt_code: string | null;
    sampling_plan: { scope: QcScope; lines: Record<number, QcSamplingPlan & { inspection_level: string }> };
    lines: QcInspectionLine[];
    suggested_result: QcSuggestion | null;
    final_result: QcResult | null;
    override_reason: string | null;
    confirmed_at?: string | null;
}

export interface QcReturnDraftLine {
    line_id: number;
    item_name: string;
    uom: string | null;
    lot_qty: number;
    rejected_qty: number;
}

export function defaultQcQuantities(lotQty: number | string, suggestion: QcSuggestion | null) {
    const quantity = Number(lotQty);
    return suggestion === 'REJECT'
        ? { accepted_qty: 0, rejected_qty: quantity }
        : { accepted_qty: quantity, rejected_qty: 0 };
}

export function qcQuantitiesMatchLot(lotQty: number | string, accepted: number, rejected: number) {
    const scaled = (value: number) => Math.round(value * 1000);
    return Number.isFinite(accepted) && Number.isFinite(rejected) && accepted >= 0 && rejected >= 0 &&
        scaled(accepted) + scaled(rejected) === scaled(Number(lotQty));
}

export function qcOverrideReasonRequired(result: QcResult, suggestion: QcSuggestion | null) {
    return result === 'CONDITIONAL_ACCEPT' || result !== suggestion;
}

export function formatAcRe(threshold?: Pick<QcThreshold, 'ac' | 're'>) {
    return threshold ? `${threshold.ac}/${threshold.re}` : '—';
}

export function qcItemName(
    scope: QcScope | undefined, item: { material_id: number | null; product_id: number | null },
    materialName?: string, productName?: string,
) {
    const material = item.material_id == null ? undefined : materialName || `Nguyên vật liệu #${item.material_id}`;
    const product = item.product_id == null ? undefined : productName || `Sản phẩm #${item.product_id}`;
    return (scope === 'MATERIAL' ? material ?? product : product ?? material) ?? '—';
}

export function qcReturnDraftLines(
    inspection: Pick<QcReceiptInspection, 'sampling_plan' | 'lines'>,
): QcReturnDraftLine[] {
    const scope = inspection.sampling_plan?.scope;
    return inspection.lines.flatMap(line => {
        const rejectedQty = Number(line.rejected_qty);
        if (!Number.isFinite(rejectedQty) || rejectedQty <= 0) return [];
        return [{
            line_id: line.id,
            item_name: qcItemName(scope, line, line.material_name, line.product_name),
            uom: line.uom ?? null,
            lot_qty: Number(line.lot_qty),
            rejected_qty: rejectedQty,
        }];
    });
}

export function canCreateQcReturnDraft(
    inspection: Pick<QcReceiptInspection, 'confirmed_at' | 'final_result' | 'sampling_plan' | 'lines'>,
    canUpdate: boolean,
): boolean {
    return Boolean(
        canUpdate &&
        inspection.confirmed_at &&
        inspection.final_result &&
        QC_RETURNABLE_RESULTS.includes(inspection.final_result) &&
        qcReturnDraftLines(inspection).length > 0,
    );
}
