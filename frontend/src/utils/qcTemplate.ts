export const QC_SCOPES = {
    MATERIAL: 'Vật tư nhập kho',
    PRODUCT: 'Thành phẩm',
    OUTSOURCING: 'Hàng gia công',
} as const;

export const QC_METHODS = {
    AQL: 'AQL',
    FULL_100: 'Kiểm 100%',
    FIXED_PERCENT: 'Tỉ lệ cố định',
} as const;

export const QC_CHECK_TYPES = {
    VISUAL: 'Ngoại quan',
    MEASURE: 'Đo lường',
    PASS_FAIL: 'Đạt / Không đạt',
} as const;

export const QC_SEVERITIES = {
    CRITICAL: 'Nghiêm trọng',
    MAJOR: 'Nặng',
    MINOR: 'Nhẹ',
} as const;

// Mirror the values accepted by SaveQcTemplateDto and sampling-tables.ts.
export const QC_LEVELS = ['I', 'II', 'III', 'S-1', 'S-2', 'S-3', 'S-4'] as const;
export const QC_AQL_VALUES = [0, 0.065, 0.10, 0.15, 0.25, 0.40, 0.65, 1, 1.5, 2.5, 4, 6.5, 10];

export type QcScope = keyof typeof QC_SCOPES;
export type QcLevel = typeof QC_LEVELS[number];

export interface QcCriterion {
    id?: number;
    name: string;
    check_type: keyof typeof QC_CHECK_TYPES;
    spec?: string | null;
    tolerance?: string | null;
    default_severity: keyof typeof QC_SEVERITIES;
    is_required: boolean;
    sort_order?: number;
}

export interface QcTemplateForm {
    code: string;
    name: string;
    scope: QcScope;
    sampling_method: keyof typeof QC_METHODS;
    inspection_level: QcLevel;
    aql_critical: number;
    aql_major: number;
    aql_minor: number;
    fixed_percent: number | null;
    is_default: boolean;
    is_active: boolean;
    criteria: QcCriterion[];
}

type DbNumber = number | string;
type AqlField = 'aql_critical' | 'aql_major' | 'aql_minor';

export interface QcTemplate extends Omit<QcTemplateForm, AqlField | 'fixed_percent'> {
    id: number;
    aql_critical: DbNumber;
    aql_major: DbNumber;
    aql_minor: DbNumber;
    fixed_percent: DbNumber | null;
}

export const QC_TARGETS = {
    MATERIAL: 'Vật tư',
    PRODUCT: 'Sản phẩm',
    MATERIAL_CATEGORY: 'Nhóm vật tư',
    PRODUCT_CATEGORY: 'Danh mục sản phẩm',
    SUPPLIER: 'Nhà cung cấp',
} as const;

export interface QcAssignment {
    id: number;
    template_id: number;
    target_type: keyof typeof QC_TARGETS;
    target_id: number;
    target_key: string;
    supplier_id: number;
    inspection_level_override: QcLevel | null;
}

export interface QcAssignmentForm {
    target_type: QcAssignment['target_type'];
    target?: number | string;
    supplier_id?: number;
    inspection_level_override?: QcLevel;
}

export function qcOptions<T extends string>(labels: Record<T, string>) {
    return (Object.keys(labels) as T[]).map(value => ({ value, label: labels[value] }));
}

export function formatQcNumber(value: DbNumber) {
    return Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
}

export function validateQcPercent(value: number | null | undefined) {
    return value != null && Number.isFinite(value) && value >= 0 && value <= 100
        && /^\d+(\.\d{1,2})?$/.test(String(value));
}

export function qcTemplateForm(template?: QcTemplate): QcTemplateForm {
    if (!template) {
        return {
            code: '', name: '', scope: 'MATERIAL', sampling_method: 'AQL',
            inspection_level: 'II', aql_critical: 0, aql_major: 2.5, aql_minor: 4,
            fixed_percent: null, is_default: false, is_active: true, criteria: [],
        };
    }
    const { id, aql_critical, aql_major, aql_minor, fixed_percent, ...fields } = template;
    return {
        ...fields,
        aql_critical: Number(aql_critical),
        aql_major: Number(aql_major),
        aql_minor: Number(aql_minor),
        fixed_percent: fixed_percent == null ? null : Number(fixed_percent),
    };
}

export function qcTemplatePayload(values: QcTemplateForm): QcTemplateForm {
    return {
        ...values,
        code: values.code.trim(),
        name: values.name.trim(),
        fixed_percent: values.sampling_method === 'FIXED_PERCENT' ? values.fixed_percent : null,
        is_default: values.is_active && values.is_default,
        criteria: values.criteria.map((criterion, sort_order) => ({
            id: criterion.id,
            name: criterion.name.trim(),
            check_type: criterion.check_type,
            spec: criterion.spec?.trim() || null,
            tolerance: criterion.tolerance?.trim() || null,
            default_severity: criterion.default_severity,
            is_required: criterion.is_required,
            sort_order,
        })),
    };
}

export function qcAssignmentPayload(templateId: number, values: QcAssignmentForm, withSupplier: boolean) {
    const { target_type, target, inspection_level_override } = values;
    return {
        template_id: templateId,
        target_type,
        target_id: typeof target === 'number' ? target : undefined,
        target_key: typeof target === 'string' ? target : undefined,
        supplier_id: withSupplier ? values.supplier_id : undefined,
        inspection_level_override,
    };
}

export function qcErrorMessage(error: unknown, fallback: string) {
    const detail = (error as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
    if (typeof detail === 'string' && detail) return detail;
    if (Array.isArray(detail) && detail.length) return detail.join(' · ');
    return fallback;
}
