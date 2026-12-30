export type PaymentVoucherCircular = 'TT99_2025' | 'TT133_2016';

export const DEFAULT_PAYMENT_VOUCHER_CIRCULAR: PaymentVoucherCircular = 'TT99_2025';

export const PAYMENT_VOUCHER_CIRCULAR_OPTIONS: ReadonlyArray<{
    value: PaymentVoucherCircular;
    label: string;
    description: string;
    circularNumber: string;
    issueDate: string;
}> = [
    {
        value: 'TT99_2025',
        label: 'Thông tư 99/2025/TT-BTC ngày 27/10/2025 (Mặc định)',
        description: 'Thay thế Thông tư 200/2014/TT-BTC (hết hiệu lực từ 01/01/2026)',
        circularNumber: '99/2025/TT-BTC',
        issueDate: '27/10/2025',
    },
    {
        value: 'TT133_2016',
        label: 'Thông tư 133/2016/TT-BTC ngày 26/8/2016',
        description: 'Chế độ kế toán doanh nghiệp nhỏ và vừa',
        circularNumber: '133/2016/TT-BTC',
        issueDate: '26/8/2016',
    },
];

export function normalizePaymentVoucherCircular(raw: unknown): PaymentVoucherCircular {
    const normalized = String(raw ?? '').trim().toUpperCase();
    if (normalized === 'TT133_2016' || normalized === '133' || normalized === '133/2016/TT-BTC') {
        return 'TT133_2016';
    }
    return DEFAULT_PAYMENT_VOUCHER_CIRCULAR;
}

export function getPaymentVoucherCircularText(circular?: unknown): string {
    const resolved = normalizePaymentVoucherCircular(circular);
    const meta = PAYMENT_VOUCHER_CIRCULAR_OPTIONS.find((item) => item.value === resolved)
        ?? PAYMENT_VOUCHER_CIRCULAR_OPTIONS[0];
    return `(Ban hành theo Thông tư số ${meta.circularNumber} ngày ${meta.issueDate} của Bộ Tài chính)`;
}
