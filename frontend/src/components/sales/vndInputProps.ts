import { formatCurrencyVND } from '../../utils/alertsHelper.ts';

export const vndInputProps = {
    formatter(value: unknown, { userTyping, input }: { userTyping: boolean; input: string }) {
        if (userTyping) return input;
        return value == null || value === '' ? '' : formatCurrencyVND(Number(value));
    },
    parser(display = '') {
        const amount = display.replace(/[\s₫]/g, '');
        if (!display.includes('₫') && /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(amount)) return amount.replace(/,/g, '');
        return amount.replace(/\.(?=\d{3}(?:\.|,|$))/g, '').replace(',', '.');
    },
};
