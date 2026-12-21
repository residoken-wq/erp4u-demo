// PostgreSQL decimal values can arrive as strings even when the form is untouched.
export function normalizeReceiptQuantity(original: number | string, entered: number | string = original): number {
    return Number(entered);
}
