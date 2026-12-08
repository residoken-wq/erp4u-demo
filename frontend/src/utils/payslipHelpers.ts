/**
 * Merges a server-returned payslip into the local list so recalculated totals
 * (actual_salary, gross_income, net_salary, insurance) are shown immediately
 * from the server response while preserving employee metadata if omitted.
 */
export function mergePayslipFromServer<T extends Record<string, any>>(
    payslips: T[],
    saved: (Partial<T> & Record<string, any>) | null | undefined,
    employees: any[] = [],
): (T & { employee?: any })[] {
    if (!saved || saved.id == null) return payslips;
    const existing = payslips.find((p) => p.id === saved.id);
    const employee =
        saved.employee ??
        existing?.employee ??
        employees.find((e) => e.id === saved.employee_id);
    const merged = (employee ? { ...saved, employee } : { ...saved }) as T & { employee?: any };

    if (existing) {
        return payslips.map((p) => (p.id === saved.id ? merged : p));
    }
    return [merged, ...payslips];
}
