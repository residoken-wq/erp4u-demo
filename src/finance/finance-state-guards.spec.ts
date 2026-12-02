import { FinanceService } from './finance.service';

describe('finance transaction state guards', () => {
    const transaction = { id: 1, type: 'EXPENSE', allocations: [{ po_id: 10, amount: 5000 }] };
    let repo: any;
    let orders: any;
    let purchasing: any;
    let service: FinanceService;

    beforeEach(() => {
        repo = {
            findOne: jest.fn().mockResolvedValue({ ...transaction }),
            update: jest.fn(),
            delete: jest.fn(),
            save: jest.fn(),
        };
        orders = {
            findOne: jest.fn(async ({ where }) => ({
                'SO-CANCELLED': { status: 'CANCELLED' },
                'SO-COMPLETED': { status: 'COMPLETED' },
            })[where.order_code] ?? null),
        };
        purchasing = {
            getPOByCode: jest.fn().mockResolvedValue(null),
            getPOById: jest.fn().mockResolvedValue(null),
            updatePaymentById: jest.fn(),
        };
        service = new FinanceService(repo, null, orders, null, purchasing, null, null);
    });

    function expectNoWrites() {
        expect(repo.update).not.toHaveBeenCalled();
        expect(repo.delete).not.toHaveBeenCalled();
        expect(repo.save).not.toHaveBeenCalled();
        expect(purchasing.updatePaymentById).not.toHaveBeenCalled();
    }

    it('rejects amount changes, deletion and approval after accounting', async () => {
        repo.findOne.mockResolvedValue({ ...transaction, is_accounting: true });
        await expect(service.updateTransaction(1, { amount: 10 })).rejects.toMatchObject({ status: 400 });
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        await expect(service.approveTransaction(1, {})).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
    });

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

    it('allows metadata edits and rejects amount edits for completed sales orders', async () => {
        repo.findOne.mockResolvedValue({ ...transaction, type: 'INCOME', reference_code: 'SO-COMPLETED', reference_type: 'SALES' });
        await expect(service.updateTransaction(1, { amount: 10 })).rejects.toMatchObject({
            status: 400,
            message: 'Chứng từ đã hoàn thành — lập bút toán điều chỉnh',
        });
        expectNoWrites();
        await service.updateTransaction(1, { description: 'Ghi chú demo', attachments: [] });
        expect(repo.update).toHaveBeenCalledWith(1, { description: 'Ghi chú demo', attachments: [] });
        expect(orders.findOne).toHaveBeenCalledTimes(2);
    });

    it('checks allocated POs before rolling back payments', async () => {
        purchasing.getPOById.mockResolvedValueOnce({ status: 'CANCELLED' });
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        expectNoWrites();
        await expect(service.deleteTransaction(1)).resolves.toEqual({ deleted: true });
        expect(purchasing.updatePaymentById).toHaveBeenCalledWith(10, -5000);
        expect(repo.delete).toHaveBeenCalledWith(1);
    });
});
