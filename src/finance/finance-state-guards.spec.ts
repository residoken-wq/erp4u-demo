import { FinanceService } from './finance.service';
import { Transaction } from './transaction.entity';
import { paymentStatus } from './order-payment';
import { computeOrderReceivableFromPayments } from './order-receivable';

describe('finance transaction state guards', () => {
    const transaction = { id: 1, type: 'EXPENSE', allocations: [{ po_id: 10, amount: 5000 }] };
    let repo: any;
    let orders: any;
    let purchasing: any;
    let service: FinanceService;

    beforeEach(() => {
        repo = {
            create: jest.fn(data => ({ ...data })),
            findOne: jest.fn().mockResolvedValue({ ...transaction }),
            find: jest.fn().mockResolvedValue([]),
            update: jest.fn(),
            delete: jest.fn(),
            save: jest.fn(async data => data),
        };
        orders = {
            findOne: jest.fn(async ({ where }) => ({
                'SO-CANCELLED': { status: 'CANCELLED' },
                'SO-COMPLETED': { status: 'COMPLETED' },
                'SO-DELIVERED': { status: 'DELIVERED' },
            })[where.order_code] ?? null),
            save: jest.fn(),
        };
        repo.manager = {
            transaction: async callback => callback({ getRepository: entity => entity === Transaction ? repo : orders }),
        };
        purchasing = {
            getPOByCode: jest.fn().mockResolvedValue(null),
            getPOById: jest.fn().mockResolvedValue(null),
            updatePayments: jest.fn(),
        };
        service = new FinanceService(repo, null, orders, null, purchasing, null, null);
    });

    function expectNoWrites() {
        expect(repo.update).not.toHaveBeenCalled();
        expect(repo.delete).not.toHaveBeenCalled();
        expect(repo.save).not.toHaveBeenCalled();
        expect(purchasing.updatePayments).not.toHaveBeenCalled();
    }

    it('rejects amount changes, deletion and approval after accounting', async () => {
        repo.findOne.mockResolvedValue({ ...transaction, is_accounting: true });
        await expect(service.updateTransaction(1, { amount: 10 })).rejects.toMatchObject({ status: 400 });
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        await expect(service.approveTransaction(1, {})).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
    });

    it.each(['SUPPLIER_CREDIT_APPLIED', 'supplier_debt_adjustment'])(
        'protects supplier entry %s from updates and direct deletion',
        async reference_type => {
            repo.findOne.mockResolvedValue({ ...transaction, reference_type, status: 'COMPLETED' });
            await expect(service.updateTransaction(1, { description: 'Demo' })).rejects.toMatchObject({ status: 400 });
            await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
            expectNoWrites();
        },
    );

    it('checks existing SO references even when an update removes them', async () => {
        repo.findOne.mockResolvedValue({ ...transaction, reference_code: 'SO-OPEN, SO-CANCELLED' });
        await expect(service.updateTransaction(1, { reference_code: '' })).rejects.toMatchObject({ status: 400 });
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        await expect(service.approveTransaction(1, {})).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
    });

    it('rejects new references and allocations to cancelled sales orders', async () => {
        await expect(service.updateTransaction(1, { reference_code: 'SO-CANCELLED' })).rejects.toMatchObject({ status: 400 });
        await expect(service.updateTransaction(1, { allocations: [{ refCode: 'SO-CANCELLED' }] })).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
    });

    it('blocks creating a receipt on a cancelled SO through either finance endpoint', async () => {
        await expect(service.createPayment({ refCode: 'SO-CANCELLED', amount: 50 })).rejects.toMatchObject({ status: 400 });
        await expect(service.createTransaction({
            type: 'INCOME', allocations: [{ refCode: 'SO-CANCELLED', amount: 50 }],
        })).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
    });

    it.each(['createTransaction', 'createPayment'] as const)('rejects mismatched allocations in %s before saving', async method => {
        await expect(service[method]({
            type: 'INCOME',
            amount: 101,
            allocations: [{ refCode: 'SO-DELIVERED', amount: 40 }, { refCode: 'SO-COMPLETED', amount: 60 }],
        })).rejects.toMatchObject({
            status: 400,
            message: 'Tổng số tiền phân bổ (100.00 đ) phải bằng số tiền phiếu thu (101.00 đ).',
        });
        expectNoWrites();
    });

    it.each([
        ['INCOME', 'SALES', 'phiếu thu'],
        ['EXPENSE', 'SALES_REFUND', 'phiếu hoàn tiền'],
    ])('rejects a 40-cent shortfall on %s', async (type, reference_type, label) => {
        await expect(service.createTransaction({
            type, reference_type, status: 'DRAFT', amount: 100000,
            allocations: [{ refCode: 'SO-DELIVERED', amount: 50000 }, { refCode: 'SO-COMPLETED', amount: '49999.60' }],
        })).rejects.toMatchObject({
            status: 400,
            message: `Tổng số tiền phân bổ (99999.60 đ) phải bằng số tiền ${label} (100000.00 đ).`,
        });
        expectNoWrites();
    });

    it('settles the exact remaining cents after a partial return with a legacy string amount', () => {
        const rec = computeOrderReceivableFromPayments(
            { id: 1, order_code: 'SO-TEST', total_amount: 33010 },
            [{ type: 'INCOME', status: 'COMPLETED', allocations: [{ refCode: 'SO-TEST', amount: '11003.40' }] }],
            { returned_amount: 22006.60, refunded_amount: 0, credited_amount: 0 },
        );
        expect(rec.remaining).toBe(0);
        expect(paymentStatus(rec.paidAmount, rec.netAmount)).toBe('PAID');
        expect(paymentStatus(11003.39, rec.netAmount)).toBe('PARTIAL_PAID');
    });

    it('keeps zero-value, overpaid and fully returned orders out of partial payment', () => {
        expect(paymentStatus(0, 0)).toBe('UNPAID');
        expect(paymentStatus(0, 1)).toBe('UNPAID');
        expect(paymentStatus(1.01, 1)).toBe('PAID');
        expect(paymentStatus(1, 0)).toBe('PAID');
        expect(paymentStatus(0, 0, 100)).toBe('PAID');
    });

    it('allows a multi-order receipt when the allocation total matches in cents', async () => {
        await expect(service.createTransaction({
            type: 'INCOME',
            status: 'DRAFT',
            amount: 100.49,
            allocations: [{ refCode: 'SO-DELIVERED', amount: '40.20' }, { refCode: 'SO-COMPLETED', amount: 60.29 }],
        })).resolves.toMatchObject({ amount: 100.49 });
        expect(repo.save).toHaveBeenCalledTimes(1);
    });

    it('rejects an amount edit that leaves a draft receipt out of balance', async () => {
        orders.findOne.mockResolvedValue({ status: 'DELIVERED' });
        repo.findOne.mockResolvedValue({
            id: 1, type: 'INCOME', reference_type: 'SALES', status: 'DRAFT', amount: 100,
            allocations: [{ refCode: 'SO-DELIVERED', amount: 40 }, { refCode: 'SO-COMPLETED', amount: 60 }],
        });
        await expect(service.updateTransaction(1, { amount: 101 })).rejects.toMatchObject({
            status: 400,
            message: 'Tổng số tiền phân bổ (100.00 đ) phải bằng số tiền phiếu thu (101.00 đ).',
        });
        expectNoWrites();
    });

    it('allows a new receipt on a completed SO', async () => {
        await expect(service.createPayment({ refCode: 'SO-COMPLETED', amount: 50 })).resolves.toMatchObject({
            status: 'COMPLETED', reference_code: 'SO-COMPLETED',
        });
        expect(repo.save).toHaveBeenCalledTimes(1);
    });

    it.each(['DELIVERED', 'COMPLETED'])('approves a draft receipt and syncs a %s SO', async status => {
        const code = `SO-${status}`;
        const receipt = { id: 1, type: 'INCOME', reference_type: 'SALES', reference_code: code, status: 'DRAFT', amount: 50 };
        repo.findOne.mockResolvedValue(receipt);
        orders.findOne.mockResolvedValue({ status, total_amount: 100, payment_status: 'UNPAID' });
        repo.find.mockImplementation(async () => receipt.status === 'COMPLETED' ? [receipt] : []);

        await expect(service.approveTransaction(1, {})).resolves.toMatchObject({
            success: true, transaction: { status: 'COMPLETED' },
        });
        expect(orders.save).toHaveBeenCalledWith(expect.objectContaining({ payment_status: 'PARTIAL_PAID' }));
    });

    it('rejects approval on a cancelled SO or a completed PO', async () => {
        repo.findOne.mockResolvedValue({ id: 1, type: 'INCOME', reference_type: 'SALES', status: 'DRAFT', reference_code: 'SO-CANCELLED' });
        await expect(service.approveTransaction(1, {})).rejects.toMatchObject({ status: 400 });
        repo.findOne.mockResolvedValue({ ...transaction, status: 'DRAFT' });
        purchasing.getPOById.mockResolvedValue({ status: 'COMPLETED' });
        await expect(service.approveTransaction(1, {})).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
    });

    it('syncs each allocated SO using its own share of an approved receipt', async () => {
        const delivered = { status: 'DELIVERED', total_amount: 40, payment_status: 'UNPAID' };
        const completed = { status: 'COMPLETED', total_amount: 100, payment_status: 'UNPAID' };
        orders.findOne.mockImplementation(async ({ where }) => where.order_code === 'SO-DELIVERED' ? delivered : completed);
        const receipt = {
            id: 1, type: 'INCOME', status: 'DRAFT', amount: 100,
            allocations: [{ refCode: 'SO-DELIVERED', amount: 40 }, { refCode: 'SO-COMPLETED', amount: 60 }],
        };
        repo.findOne.mockResolvedValue(receipt);
        repo.find.mockResolvedValue([receipt]);
        await expect(service.approveTransaction(1, {})).resolves.toMatchObject({ success: true });
        expect(delivered.payment_status).toBe('PAID');
        expect(completed.payment_status).toBe('PARTIAL_PAID');
    });

    it('protects approved receipts from financial edits, deletion and reapproval', async () => {
        repo.findOne.mockResolvedValue({ type: 'INCOME', reference_type: 'SALES', status: 'COMPLETED', reference_code: 'SO-DELIVERED' });
        await expect(service.updateTransaction(1, { amount: 10 })).rejects.toMatchObject({ status: 400 });
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        await expect(service.approveTransaction(1, {})).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
    });

    it('allows metadata edits and rejects amount edits for completed sales orders', async () => {
        repo.findOne.mockResolvedValue({ ...transaction, type: 'INCOME', reference_code: 'SO-COMPLETED', reference_type: 'SALES' });
        await expect(service.updateTransaction(1, { amount: 10 })).rejects.toMatchObject({
            status: 400,
            message: 'Chứng từ đã hoàn thành — lập bút toán điều chỉnh',
        });
        expectNoWrites();
        await service.updateTransaction(1, { description: 'Ghi chú demo', attachments: [] });
        expect(repo.update).toHaveBeenCalledWith(1, { description: 'Ghi chú demo', attachments: [] });
        expect(orders.findOne.mock.calls.filter(([options]) => options.lock)).toHaveLength(2);
    });

    it('checks allocated POs before rolling back payments', async () => {
        purchasing.getPOById.mockResolvedValueOnce({ status: 'CANCELLED' });
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
        await expect(service.deleteTransaction(1)).resolves.toEqual({ deleted: true });
        expect(purchasing.updatePayments).toHaveBeenCalledWith([{ id: 10, code: undefined, amount: -5000 }], expect.anything(), undefined);
        expect(repo.delete).toHaveBeenCalledWith(1);
    });

    it('does not change PO paid_amount when deleting a DRAFT purchase expense', async () => {
        const po = { id: 10, paid_amount: 5000, status: 'ORDERED' };
        purchasing.updatePayments.mockImplementation(async (splits: any[]) => {
            for (const s of splits) {
                if (s.id === po.id) po.paid_amount += s.amount;
            }
        });
        repo.findOne.mockResolvedValue({
            id: 2,
            type: 'EXPENSE',
            reference_type: 'PURCHASE',
            status: 'DRAFT',
            amount: 3000,
            allocations: [{ po_id: 10, amount: 3000 }],
        });

        await expect(service.deleteTransaction(2)).resolves.toEqual({ deleted: true });
        expect(purchasing.updatePayments).not.toHaveBeenCalled();
        expect(po.paid_amount).toBe(5000);
        expect(repo.delete).toHaveBeenCalledWith(2);
    });

    it('subtracts PO paid_amount when deleting a COMPLETED purchase expense', async () => {
        const po = { id: 10, paid_amount: 5000, status: 'ORDERED' };
        purchasing.updatePayments.mockImplementation(async (splits: any[]) => {
            for (const s of splits) {
                if (s.id === po.id) po.paid_amount += s.amount;
            }
        });
        repo.findOne.mockResolvedValue({
            id: 3,
            type: 'EXPENSE',
            reference_type: 'PURCHASE',
            status: 'COMPLETED',
            amount: 3000,
            allocations: [{ po_id: 10, amount: 3000 }],
        });

        await expect(service.deleteTransaction(3)).resolves.toEqual({ deleted: true });
        expect(purchasing.updatePayments).toHaveBeenCalledWith([{ id: 10, code: undefined, amount: -3000 }], expect.anything(), undefined);
        expect(po.paid_amount).toBe(2000);
        expect(repo.delete).toHaveBeenCalledWith(3);
    });
});
