type StandardDays = number | string | null | undefined;

export function buildPayslipPayload(
    values: Record<string, unknown> & { standard_work_days?: StandardDays },
    initialDays: StandardDays,
    confirm26 = false,
) {
    const { standard_work_days: days, ...rest } = values;
    if (confirm26 && Number(days) === 26) return { ...rest, standard_work_days: 26 };
    const unchanged = days == null || initialDays == null
        ? days == initialDays
        : Number(days) === Number(initialDays);
    return unchanged ? rest : values;
}

export function getDefaultedPayslips<T extends { standard_work_days_defaulted?: boolean }>(rows: T[]): T[] {
    return rows.filter(row => row.standard_work_days_defaulted === true);
}

export function calcStandardWorkDays(
    year: number,
    month: number,
    daysPerWeek = 6,
): number {
    if (!Number.isInteger(year) || year <= 0 || !Number.isInteger(month) || month < 1 || month > 12) {
        return 0;
    }
    const daysInMonth = new Date(year, month, 0).getDate();
    let workDays = 0;
    for (let day = 1; day <= daysInMonth; day++) {
        const dow = new Date(year, month - 1, day).getDay(); // 0=Sun, 6=Sat
        if (daysPerWeek === 5) {
            if (dow >= 1 && dow <= 5) workDays++;
        } else {
            if (dow >= 1 && dow <= 6) workDays++;
        }
    }
    return workDays;
}

const WORK_DAYS_SOURCE_LABELS: Record<string, string> = {
    ATTENDANCE: 'Chấm công & nghỉ không lương',
    STANDARD_FALLBACK: 'Công chuẩn (chưa có chấm công)',
    HOURLY_ATTENDANCE: 'Chấm công theo giờ',
    HOURLY_NO_ATTENDANCE: 'Chưa có chấm công theo giờ',
    MANUAL: 'Nhập thủ công',
};

export function formatWorkDaysSourceLabel(source?: string | null): string {
    if (!source) return 'Chưa xác định';
    return WORK_DAYS_SOURCE_LABELS[source] || source;
}

export interface WorkDaysAlternatives {
    attendanceBasedDays: number;
    standardBasedDays: number;
}

/**
 * Trả về hai cách tính công khi chúng lệch nhau từ 1 ngày trở lên (ca theo ngày),
 * để HR chọn một trong hai. Trả về null khi không có đủ hai số hoặc lệch dưới 1 ngày.
 */
export function getWorkDaysAlternatives(summary?: {
    attendance_based_days?: number | string | null;
    standard_based_days?: number | string | null;
} | null): WorkDaysAlternatives | null {
    if (!summary) return null;
    const rawAttendance = summary.attendance_based_days;
    const rawStandard = summary.standard_based_days;
    if (rawAttendance === null || rawAttendance === undefined || rawAttendance === '') return null;
    if (rawStandard === null || rawStandard === undefined || rawStandard === '') return null;
    const attendanceBasedDays = Number(rawAttendance);
    const standardBasedDays = Number(rawStandard);
    if (!Number.isFinite(attendanceBasedDays) || !Number.isFinite(standardBasedDays)) return null;
    if (Math.abs(attendanceBasedDays - standardBasedDays) < 1) return null;
    return { attendanceBasedDays, standardBasedDays };
}

function nonNegativeNumber(value: unknown): number {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return 0;
    return num;
}

export interface PayslipDeductionInput {
    gross_income?: number | string | null;
    bhxh_employee?: number | string | null;
    bhyt_employee?: number | string | null;
    bhtn_employee?: number | string | null;
    union_fee?: number | string | null;
    tax_income?: number | string | null;
    other_deductions?: number | string | null;
}

export function calcPayslipDeductionsSummary(input: PayslipDeductionInput) {
    const insuranceTotal =
        nonNegativeNumber(input.bhxh_employee) +
        nonNegativeNumber(input.bhyt_employee) +
        nonNegativeNumber(input.bhtn_employee);
    const unionFee = nonNegativeNumber(input.union_fee);
    const taxIncome = nonNegativeNumber(input.tax_income);
    const otherDeductions = nonNegativeNumber(input.other_deductions);
    const totalDeductions = insuranceTotal + unionFee + taxIncome + otherDeductions;
    const grossIncome = nonNegativeNumber(input.gross_income);

    return {
        insuranceTotal,
        unionFee,
        taxIncome,
        otherDeductions,
        totalDeductions,
        netSalary: grossIncome - totalDeductions,
    };
}

type ShiftInfo = { calc_type?: string | null } | null | undefined;

const HOURLY_WORK_DAYS_SOURCES = new Set(['HOURLY_ATTENDANCE', 'HOURLY_NO_ATTENDANCE']);
const DAILY_WORK_DAYS_SOURCES = new Set(['ATTENDANCE', 'STANDARD_FALLBACK']);

function nullableNonNegativeNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return null;
    return num;
}

export function formatBreakHoursLabel(breakHours: number | string | null | undefined): string {
    const num = nullableNonNegativeNumber(breakHours);
    if (num === null) return 'Chưa có dữ liệu';
    return `${num} giờ`;
}

export function isHourlyPayslip(
    payslip?: {
        work_days_source?: string | null;
        employee_id?: number;
        employee?: { id?: number; work_shift?: ShiftInfo } | null;
    } | null,
    employees?: Array<{ id?: number; work_shift?: ShiftInfo }>,
): boolean {
    const source = payslip?.work_days_source;
    if (source && HOURLY_WORK_DAYS_SOURCES.has(source)) return true;
    if (source && DAILY_WORK_DAYS_SOURCES.has(source)) return false;

    const empId = payslip?.employee_id || payslip?.employee?.id;
    const calcType =
        payslip?.employee?.work_shift?.calc_type ||
        employees?.find((e) => e.id === empId)?.work_shift?.calc_type;
    return calcType === 'HOURLY';
}

export function getPayslipWorkHoursBreakdown(
    payslip?: {
        actual_work_days?: number | string | null;
        break_hours?: number | string | null;
        work_days_source?: string | null;
        employee_id?: number;
        employee?: { id?: number; work_shift?: ShiftInfo } | null;
    } | null,
    employees?: Array<{ id?: number; work_shift?: ShiftInfo }>,
) {
    const isHourly = isHourlyPayslip(payslip, employees);
    const actualHours = isHourly ? nonNegativeNumber(payslip?.actual_work_days) : 0;
    const breakHours = nullableNonNegativeNumber(payslip?.break_hours);
    return {
        isHourly,
        actualHours,
        breakHours,
        showBreakRow: isHourly || (breakHours !== null && breakHours > 0),
    };
}
