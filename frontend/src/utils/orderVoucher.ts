export function orderKind(codes: string[], orders: { order_code: string }[] = []) {
    if (codes?.length !== 1) return undefined;
    const code = codes[0].trim();
    if (/^PO[-_]/i.test(code)) return 'PURCHASE';
    if (/^SO[-_]/i.test(code) || orders.some(order => order.order_code === code)) return 'SALES';
    return undefined;
}

export function defaultExternalOrder(type: string, kind?: string) {
    return (type === 'INCOME' && kind === 'PURCHASE') || (type === 'EXPENSE' && kind === 'SALES');
}
