import { DataSource } from 'typeorm';
import { isCashFlowTransaction } from '../cash-account.utils';
import { getOrderAllocatedCents, receiptCodes } from '../order-payment';

// Render real PostgreSQL queries without connecting. Reproduce the former JS totals on the fixtures.
export function aggregateBuilder(transactions: any[]) {
    return jest.fn(() => {
        const qb = new DataSource({ type: 'postgres' }).createQueryBuilder().from('transactions', 't');
        jest.spyOn(qb, 'getRawMany').mockImplementation(async () => {
            const { codes, status } = qb.getParameters();
            const completed = transactions.filter(t => t.status === status);
            if (codes) {
                const details = completed.flatMap(t => receiptCodes(t).filter(code => codes.includes(code)).map(code => ({
                    ...t, order_code: code, subtotal_cents: 0, allocated_cents: getOrderAllocatedCents(t, code),
                    category_name: t.category?.name, category_color: t.category?.color,
                }))).filter(row => row.allocated_cents);
                const first = new Map<string, typeof details[number]>();
                for (const row of details) {
                    const key = JSON.stringify([row.order_code, row.type, row.reference_type]);
                    if (!first.has(key)) first.set(key, row);
                    first.get(key)!.subtotal_cents += row.allocated_cents;
                }
                return details;
            }
            const totals = new Map<string, number>();
            for (const t of completed.filter(isCashFlowTransaction)) {
                totals.set(t.type, (totals.get(t.type) ?? 0) + Number(t.amount));
            }
            return Array.from(totals, ([type, total]) => ({ type, total }));
        });
        jest.spyOn(qb, 'leftJoinAndSelect').mockReturnValue(qb);
        jest.spyOn(qb, 'where').mockImplementation((where: any, params?: any) => {
            if (typeof where === 'string') return qb.andWhere(where, params);
            qb.setParameters(where);
            return qb;
        });
        jest.spyOn(qb, 'getRawAndEntities').mockImplementation(async () => {
            const { status, is_accounting } = qb.getParameters();
            const entities = transactions.filter(t => t.status === status && t.is_accounting === is_accounting);
            return { entities, raw: entities.map(t => ({ subtotal: t.amount })) };
        });
        return qb;
    });
}
