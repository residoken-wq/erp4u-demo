export interface SystemSettingsAccessInput {
    canViewSystem: boolean;
    canViewCostFormula: boolean;
}

export const COST_FORMULA_TAB = 'cost_formula';

/** Kế toán: có quyền giá vốn nhưng không có SYSTEM view -> chỉ thấy mục Giá vốn. */
export function isCostFormulaOnlyAccess({ canViewSystem, canViewCostFormula }: SystemSettingsAccessInput): boolean {
    return !canViewSystem && canViewCostFormula;
}

export function canOpenSystemSettings(input: SystemSettingsAccessInput): boolean {
    return input.canViewSystem || input.canViewCostFormula;
}

/** Tab hiệu lực: người chỉ có quyền giá vốn luôn bị đưa về mục giá vốn. */
export function resolveSettingsTab(requested: string | null | undefined, input: SystemSettingsAccessInput): string {
    if (isCostFormulaOnlyAccess(input)) return COST_FORMULA_TAB;
    return requested || 'company';
}
