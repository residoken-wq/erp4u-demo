import { todayVN } from '../common/business-date';
import { FinanceService } from '../finance/finance.service';
import { CashFlowService } from '../finance/cash-flow.service';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
import { SuppliersService } from '../suppliers/suppliers.service';
import { calculatePurchasePayable } from './purchase-payable.query';
import { PurchasingService } from './purchasing.service';

describe('Supplier purchase balances', () => {
    it.each(['DRAFT', 'COMPLETED'])('reconciles reports and the credit limit with a %s refund', async refundStatus => {
        const supplier = { id: 1, name: 'NCC Demo 01' };
        const order = (id: number, total: number, status = 'CONFIRMED', type = 'MATERIAL', paid = 0) => ({
            id, status, type, supplier_id: supplier.id, supplier, po_code: 'PO-DEMO-' + id,
            total_amount: total, paid_amount: paid, created_at: new Date(),
            expected_delivery_date: todayVN(),
        });
        const partial = { ...order(1, 1000), vat_rate: 10 };
        const child = { ...order(2, 600), parent_po_id: 5, items: [{ id: 2 }] };
        const cancelled = order(3, 400, 'CANCELLED');
        const refunded = order(4, 1000, 'DELIVERED', 'MATERIAL', refundStatus === 'COMPLETED' ? 800 : 1000);
        const pool = { ...order(5, 1000, 'CONFIRMED', 'POOLED'), child_pos: [child, cancelled] };
        const later = { ...order(7, 500), expected_delivery_date: '2099-01-01' };
        const orders = [partial, child, cancelled, refunded, pool, order(6, 300, 'DRAFT'), later];
        const receipt = (po_id: number, price: number, vat_rate = 0, shipping_fee = 0) => ({
            po_id, status: 'COMPLETED', shipping_fee,
            items: [{ id: 1, po_item_id: 1, quantity: 1, return_snapshot: { unit_price: price, vat_rate } }],
        });
        const pooledReceipt = receipt(5, 600);
        pooledReceipt.items[0].po_item_id = 2;
        const receipts = [receipt(1, 350, 8, 15), { ...pooledReceipt, payable_amount: 600 },
            receipt(3, 400), receipt(4, 1000), receipt(6, 300)];
        const line = (id: number, subtotal: number, source_vat_rate = 0, child_po_id?: number) => ({
            id, subtotal, source_vat_rate, child_po_id, quantity: 1,
        });
        const vendorReturn = (id: number, po_id: number, shipping_fee_refund: number, items: ReturnType<typeof line>[]) => ({
            id, po_id, shipping_fee_refund, items, return_type: 'VENDOR_RETURN', status: 'COMPLETED',
            debt_reduced_amount: 3,
        });
        const returns = [
            vendorReturn(1, 1, 5, [line(1, 50, 10)]),
            vendorReturn(2, 1, 2, [line(2, 20, 10)]),
            vendorReturn(3, 5, 20, [line(4, 100, 10, 3), line(3, 100, 10, 2)]),
            vendorReturn(4, 4, 0, [line(5, 200)]),
            { ...vendorReturn(5, 1, 0, [line(6, 300)]), status: 'DRAFT' },
        ];
        const query = () => ({
            leftJoin: jest.fn().mockReturnThis(), leftJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(),
            groupBy: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(),
            setParameter: jest.fn().mockReturnThis(), getRawOne: jest.fn().mockResolvedValue({}),
        });
        const poQuery = {
            ...query(),
            getMany: jest.fn(async () => {
                const excluded = poQuery.where.mock.calls.at(-1)[1].excluded;
                const pooledType = poQuery.andWhere.mock.calls.find(([, params]) => params?.pooled)[1].pooled;
                const window = poQuery.andWhere.mock.calls.find(([, params]) => params?.start)?.[1];
                poQuery.where.mockClear();
                poQuery.andWhere.mockClear();
                return orders.filter(po => !excluded.includes(po.status) && po.type !== pooledType &&
                    (!window || (po.expected_delivery_date >= window.start && po.expected_delivery_date <= window.end)));
            }),
        };
        const receiptQuery = { ...query(), getMany: jest.fn().mockResolvedValue(receipts) };
        const returnQuery = { ...query(), getMany: jest.fn().mockResolvedValue(returns) };
        const inventory: PurchaseReturnsService = Object.assign(Object.create(PurchaseReturnsService.prototype), {
            dataSource: {
                transaction: async (_isolation, work) => work({
                    getRepository: entity => ({
                        createQueryBuilder: () => ({
                            PurchaseOrder: poQuery, GoodsReceipt: receiptQuery, PurchaseReturn: returnQuery,
                        })[entity.name],
                    }),
                }),
            },
            poRepo: {
                createQueryBuilder: () => poQuery,
                findOne: async ({ where }) => orders.find(po => po.id === where.id),
            },
            receiptRepo: {
                createQueryBuilder: () => receiptQuery,
                find: async ({ where }) => receipts.filter(row => where.po_id.value.includes(row.po_id)),
            },
            returnRepo: {
                createQueryBuilder: () => returnQuery,
                // getPurchaseReversalBalance (#367) nạp lại phiếu trả của PO con theo id
                find: async ({ where }) => returns.filter(row => where.po_id
                    ? where.po_id.value.includes(row.po_id)
                    : where.id.value.includes(row.id)),
            },
            returnItemRepo: {
                find: async ({ where }) => returns.flatMap(ret => ret.items
                    .filter(item => where.child_po_id.value.includes(item.child_po_id))
                    .map(() => ({ purchase_return: ret }))),
            },
            issueRepo: { find: async () => [] },
            financeService: {
                getTransactionsForPoReferences: async (ids: number[]) => ids.includes(refunded.id) ? [{
                    id: 9, type: 'INCOME', status: refundStatus, reference_type: 'PURCHASE_RETURN_REFUND',
                    reference_code: refunded.po_code, amount: 200,
                }] : [],
            },
        });

        const supplierQuery = { ...query(), getRawAndEntities: async () => ({ entities: [supplier], raw: [] }) };
        const supplierService = new SuppliersService(
            { createQueryBuilder: () => supplierQuery } as any, null, null, null, inventory,
        );
        const aggregates = { createQueryBuilder: query, find: async () => [] } as any;
        const cashFlow = new CashFlowService(aggregates, aggregates, inventory, null);
        const summary = await cashFlow.getCashFlowSummary();
        expect(summary).toMatchObject({ payablesTotal: 796, forecast7Days: -1396 });
        expect(await supplierService.findAll()).toEqual([expect.objectContaining({ debt: 796 })]);
        expect(await cashFlow.getPayables()).toEqual([expect.objectContaining({
            remaining: 796,
            orders: [
                expect.objectContaining({ po_code: partial.po_code, remaining: 316 }),
                expect.objectContaining({ po_code: child.po_code, remaining: 480 }),
            ],
        })]);

        for (const [po, expected] of [[partial, 316], [child, 480], [refunded, 0], [cancelled, 0]] as const) {
            const balance = await inventory.getPurchaseReversalBalance(po.id, undefined, po.id === child.id);
            expect(calculatePurchasePayable(
                po.total_amount, po.paid_amount, balance.received_payable_amount, balance.returned_payable_amount,
            )).toBe(expected);
        }
        expect(await inventory.getPurchaseReversalBalance(pool.id)).toMatchObject({
            received_payable_amount: 600, returned_payable_amount: 120,
        });
        expect(await inventory.getPurchaseReversalBalance(refunded.id)).toMatchObject({
            refunded_amount: refundStatus === 'COMPLETED' ? 200 : 0,
            pending_refund_amount: refundStatus === 'DRAFT' ? 200 : 0,
        });
        const updatePaymentById = jest.fn();
        const purchasing = Object.assign(Object.create(PurchasingService.prototype), {
            purchaseReturnsService: inventory,
            lockPaymentOrder: async ({ id }) => orders.find(po => po.id === id),
            updatePaymentById,
        });
        const finance: FinanceService = Object.assign(Object.create(FinanceService.prototype), {
            transRepo: { manager: { transaction: async work => work({
                getRepository: entity => ['Supplier', 'Transaction'].includes(entity.name) ? {
                    findOne: async () => entity.name === 'Supplier'
                        ? { ...supplier, debt: 1000, credit_balance: 1000 }
                        : null,
                    save: jest.fn(),
                } : undefined,
            }) } },
            purchasingService: purchasing,
            createTransaction: jest.fn(),
        });
        const entry = { po_id: child.id, document: 'DEMO', request_key: 'demo-1' };
        await expect(finance.postSupplierBalanceEntry(1, { ...entry, amount: 480.01 }, {}, true)).rejects.toThrow();
        expect(updatePaymentById).not.toHaveBeenCalled();
        await finance.postSupplierBalanceEntry(1, { ...entry, amount: 480 }, {}, true);
        expect(updatePaymentById).toHaveBeenCalledWith(child.id, 480, expect.anything());

        expect(receiptQuery.where).toHaveBeenCalledWith('receipt.po_id = ANY(:ids)', { ids: [1, 2, 4, 7, 5] });
        expect(returnQuery.andWhere).toHaveBeenCalledWith(expect.stringContaining('target.child_po_id = ANY(:ids)'), {
            ids: [1, 2, 4],
            receiptPoIds: [1, 2, 4, 5],
        });
    });
});
