import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';

function setup() {
    const order = { id: 1, order_code: 'SO-DEMO', total_amount: 2550000, paid_amount: 2550000, payment_status: 'PAID', status: 'COMPLETED' };
    const po = { id: 2, po_code: 'PO-DEMO', paid_amount: 100000, total_amount: 600000, status: 'COMPLETED' };
    const rows: any[] = [{ type: 'INCOME', reference_code: order.order_code, amount: order.paid_amount, status: 'COMPLETED' }];
    const repo: any = {
        create: (data: any) => data,
        save: async (data: any) => { rows.push(data); return data; },
        find: async () => rows,
        findOne: async () => rows[1],
        update: async (_id: number, data: any) => Object.assign(rows[1], data),
        delete: async () => rows.pop(),
    };
    const orders = { findOne: async () => order, save: jest.fn() };
    repo.manager = { transaction: (fn: any) => fn({ getRepository: (entity: any) => entity === Transaction ? repo : orders }) };
    const purchasing = { getPOByCode: async () => po, updatePayments: jest.fn() };
    const suppliers = { adjustDebt: jest.fn() };
    const service = new FinanceService(repo, null, orders as any, null, purchasing as any, suppliers as any, null);
    return { service, order, orders, po, purchasing, suppliers };
}

const voucher = {
    date: '2026-12-27', type: 'INCOME', status: 'COMPLETED', amount: 300000,
    reference_type: 'SALES', reference_code: 'SO-DEMO', is_external_order: true,
    allocations: [{ refCode: 'SO-DEMO', amount: 300000 }],
};

it('keeps a fully paid SO unchanged on external receipt, edit and deletion', async () => {
    const { service, order, orders } = setup();
    const saved = await service.createTransaction(voucher);
    expect(saved).toMatchObject({ amount: 300000, allocations: null, reference_code: 'SO-DEMO' });
    expect(await service.getOrderRemainingReceivable(order as any)).toBe(0);
    expect(await (service as any).computeNetOrderPayment(order, order.order_code)).toMatchObject({ paid_amount: 2550000 });
    await service.updateTransaction(1, { amount: 400000 });
    await expect(service.updateTransaction(1, { is_external_order: false })).rejects.toThrow();
    await service.deleteTransaction(1);
    expect(orders.save).not.toHaveBeenCalled();
    expect(order.payment_status).toBe('PAID');
});

it('still rejects a payment above the SO balance', async () => {
    const { service } = setup();
    await expect(service.createTransaction({ ...voucher, is_external_order: false })).rejects.toThrow('Thu/chi ngoài gắn đơn');
});

it('does not pay or reverse PO or supplier debt for an external expense', async () => {
    const { service, po, purchasing, suppliers } = setup();
    await service.createTransaction({ ...voucher, type: 'EXPENSE', reference_type: 'PURCHASE', reference_code: po.po_code, supplier_id: 3 });
    expect(await service.getTransactionsForPoReferences([po.id], [po.po_code])).toEqual([]);
    await service.updateTransaction(1, { amount: 200000 });
    await service.deleteTransaction(1);
    expect(po.total_amount - po.paid_amount).toBe(500000);
    expect(purchasing.updatePayments).not.toHaveBeenCalled();
    expect(suppliers.adjustDebt).not.toHaveBeenCalled();
});

it.each([
    ['INCOME', 'SALES', 'SO-DEMO'],
    ['EXPENSE', 'PURCHASE', 'PO-DEMO'],
])('approves an external %s draft without posting payment', async (type, reference_type, reference_code) => {
    const { service, orders, purchasing, suppliers } = setup();
    await service.createTransaction({ ...voucher, type, reference_type, reference_code, status: 'DRAFT', supplier_id: 3 });
    const result = await service.approveTransaction(1, {});
    expect(result.transaction).toMatchObject({ status: 'COMPLETED', is_external_order: true });
    expect(orders.save).not.toHaveBeenCalled();
    expect(purchasing.updatePayments).not.toHaveBeenCalled();
    expect(suppliers.adjustDebt).not.toHaveBeenCalled();
});
