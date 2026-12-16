import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';

/**
 * GOLIVE-VERIFY1 / 32-08B: xoá (đảo) phiếu chi PO sau khi trả hàng NCC đã hoàn tiền / cấn trừ.
 * Mô phỏng sổ: PO tổng 100, đã nhận đủ, trả lại hàng trị giá 40 (giữ lại 60).
 * updatePayments mô phỏng đúng hành vi thật: paid_amount kẹp ở 0.
 */
describe('32-08B purchase payment reversal after supplier return settlement', () => {
    let repo: any;
    let orders: any;
    let purchasing: any;
    let suppliers: any;
    let service: FinanceService;
    let po: any;
    let supplier: { debt: number };
    let txRows: any[];

    function payment(id: number, amount: number) {
        return {
            id, type: 'EXPENSE', reference_type: 'PURCHASE', status: 'COMPLETED', amount, supplier_id: 7,
            allocations: [{ po_id: 10, amount }],
        };
    }

    function refund(status: string, amount: number, extra: any = {}) {
        return {
            id: 90, type: 'INCOME', reference_type: 'PURCHASE_RETURN_REFUND', status, amount, supplier_id: 7,
            reference_code: 'PO-T01', allocations: [{ po_id: 10, poCode: 'PO-T01', amount }], ...extra,
        };
    }

    beforeEach(() => {
        po = { id: 10, po_code: 'PO-T01', supplier_id: 7, status: 'DELIVERED', total_amount: 100, paid_amount: 0 };
        supplier = { debt: 0 };
        txRows = [];
        repo = {
            findOne: jest.fn(async ({ where }) => txRows.find(row => row.id === where.id) ?? null),
            find: jest.fn(async ({ where }) => txRows.filter(row =>
                Object.entries(where).every(([key, value]) => row[key] === value))),
            delete: jest.fn(async (id: number) => { txRows = txRows.filter(row => row.id !== id); }),
            save: jest.fn(async data => data),
            update: jest.fn(),
        };
        orders = { findOne: jest.fn().mockResolvedValue(null), save: jest.fn() };
        repo.manager = {
            transaction: async (callback: any) => callback({ getRepository: (entity: any) => entity === Transaction ? repo : orders }),
        };
        purchasing = {
            getPOByCode: jest.fn(async () => po),
            getPOById: jest.fn(async () => po),
            updatePayments: jest.fn(async (allocations: any[]) => {
                for (const a of allocations) {
                    if (a.id === po.id) po.paid_amount = Math.max(0, po.paid_amount + a.amount);
                }
            }),
        };
        suppliers = { adjustDebt: jest.fn(async (_id: number, delta: number) => { supplier.debt += delta; }) };
        service = new FinanceService(repo, null as any, orders, null as any, purchasing, suppliers, null as any);
    });

    /** Công nợ NCC trên PO = giá trị hàng giữ lại - paid_amount; phải khớp công nợ NCC (không có PO khác). */
    const poRemaining = (keptGoods: number) => keptGoods - po.paid_amount;

    it('refund DRAFT pending: blocks deleting the payment that created the overpayment', async () => {
        // Trả tiền 100, trả hàng 40 -> phiếu thu hoàn NCC 40 còn DRAFT (paid_amount chưa giảm).
        po.paid_amount = 100;
        txRows = [payment(1, 100), refund('DRAFT', 40)];
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        expect(purchasing.updatePayments).not.toHaveBeenCalled();
        expect(suppliers.adjustDebt).not.toHaveBeenCalled();
        expect(repo.delete).not.toHaveBeenCalled();
        expect(po.paid_amount).toBe(100);
    });

    it('refund COMPLETED: blocks deletion (paid_amount would be clamped and payable would drift)', async () => {
        po.paid_amount = 60; // 100 - hoàn 40 đã duyệt
        txRows = [payment(1, 100), refund('COMPLETED', 40)];
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        expect(po.paid_amount).toBe(60);
        expect(supplier.debt).toBe(0);
        expect(repo.delete).not.toHaveBeenCalled();
    });

    it('debt offset that consumed overpayment: blocks deletion', async () => {
        // Cấn trừ: phần dư 40 chuyển sang credit NCC, paid_amount 100 -> 60.
        po.paid_amount = 60;
        txRows = [payment(1, 100), {
            id: 91, type: 'INCOME', reference_type: 'PURCHASE_RETURN_DEBT_OFFSET', status: 'COMPLETED', amount: 40,
            supplier_id: 7, reference_code: 'PO-T01', allocations: [{ po_id: 10, amount: 40, overpaidOffset: 40, nonCash: true }],
        }];
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        expect(po.paid_amount).toBe(60);
        expect(repo.delete).not.toHaveBeenCalled();
    });

    it('debt offset without overpayment (return only reduced unpaid debt): deletion stays consistent', async () => {
        // Trả 50 trên PO 100; trả hàng 40 chỉ giảm công nợ (100-50-40 = 10); paid_amount giữ 50.
        po.paid_amount = 50;
        supplier.debt = 10;
        txRows = [payment(1, 50)];
        await expect(service.deleteTransaction(1)).resolves.toEqual({ deleted: true });
        expect(po.paid_amount).toBe(0);
        expect(supplier.debt).toBe(60);
        expect(poRemaining(60)).toBe(supplier.debt);
    });

    it('partial payments with refund DRAFT: deleting a payment within the un-refunded part is allowed', async () => {
        po.paid_amount = 100; // 2 phiếu 50 + 50, hoàn 40 còn DRAFT -> phần đảo được = 60
        txRows = [payment(1, 50), payment(2, 50), refund('DRAFT', 40)];
        await expect(service.deleteTransaction(1)).resolves.toEqual({ deleted: true });
        expect(po.paid_amount).toBe(50);
        expect(supplier.debt).toBe(50);
        // NCC vẫn hoàn 40 khi duyệt: paid 10, công nợ PO = 60 - 10 = 50 = công nợ NCC.
        po.paid_amount -= 40;
        expect(poRemaining(60)).toBe(supplier.debt);
    });

    it('refund DRAFT on another supplier/PO does not block', async () => {
        po.paid_amount = 100;
        txRows = [payment(1, 100), refund('DRAFT', 40, { supplier_id: 8, reference_code: 'PO-T99', allocations: [{ po_id: 99, amount: 40 }] })];
        await expect(service.deleteTransaction(1)).resolves.toEqual({ deleted: true });
        expect(po.paid_amount).toBe(0);
    });

    it('return cancelled after stock confirm (no finance effect): deletion restores payable fully', async () => {
        po.paid_amount = 100;
        txRows = [payment(1, 100), refund('CANCELLED', 40)];
        await expect(service.deleteTransaction(1)).resolves.toEqual({ deleted: true });
        expect(po.paid_amount).toBe(0);
        expect(supplier.debt).toBe(100);
        expect(poRemaining(100)).toBe(supplier.debt);
    });

    it('pooled PO: a pending refund allocated to a child PO blocks deleting the parent payment', async () => {
        const child = { id: 11, po_code: 'PO-T01-C1', supplier_id: 7, status: 'DELIVERED', paid_amount: 100 };
        po.paid_amount = 100;
        po.type = 'POOLED';
        purchasing.lockPaymentOrders = jest.fn(async () => ({
            byRef: new Map([['id:10', { ...po, child_pos: [child] }]]),
            locked: new Map<number, any>([[10, po], [11, child]]),
        }));
        txRows = [payment(1, 100), refund('DRAFT', 30, { reference_code: 'PO-T01-C1', allocations: [{ po_id: 11, amount: 30 }] })];
        await expect(service.deleteTransaction(1)).rejects.toMatchObject({ status: 400 });
        expect(purchasing.updatePayments).not.toHaveBeenCalled();
    });

    it('settled refund / offset vouchers themselves stay immutable (cannot be deleted to undo the return)', async () => {
        txRows = [refund('COMPLETED', 40)];
        await expect(service.deleteTransaction(90)).rejects.toMatchObject({ status: 400 });
        txRows = [{ id: 91, type: 'INCOME', reference_type: 'PURCHASE_RETURN_DEBT_OFFSET', status: 'COMPLETED', amount: 40, allocations: [] }];
        await expect(service.deleteTransaction(91)).rejects.toMatchObject({ status: 400 });
        expect(repo.delete).not.toHaveBeenCalled();
    });
});
