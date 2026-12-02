import dayjs from 'dayjs';

interface PayrollPeriod {
    employee_id: number;
    month: number;
    year: number;
    is_paid: boolean;
}

export function isPayrollLocked(payslips: PayrollPeriod[], employeeId: number, start: string | Date, end = start) {
    const monthKey = (date: string | Date) => dayjs(date).year() * 12 + dayjs(date).month() + 1;
    const first = monthKey(start);
    const last = monthKey(end);
    return payslips.some(({ employee_id, is_paid, year, month }) => {
        const period = year * 12 + month;
        return is_paid && employee_id === employeeId && period >= first && period <= last;
    });
}
