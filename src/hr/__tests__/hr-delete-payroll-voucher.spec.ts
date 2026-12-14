import { FinanceService } from '../../finance/finance.service';
import { Transaction } from '../../finance/transaction.entity';
import { Payslip } from '../entities/payslip.entity';

describe('Finance deletion of a payroll voucher', () => {
    function setup(status: Transaction['status'] = 'COMPLETED', anotherVoucher = false) {
        const voucher = {
            id: 100, type: 'EXPENSE', reference_type: 'PAYSLIP', reference_code: 'PAYSLIP-1',
            date: '2026-06-30', status,
        };
        const vouchers = {
            findOne: jest.fn(async ({ where }) => where.id ? voucher : anotherVoucher ? { ...voucher, id: 101 } : null),
            delete: jest.fn().mockResolvedValue({ affected: 1 }),
        };
        const payslips = {
            findOne: jest.fn().mockResolvedValue({ id: 1, is_paid: true, paid_date: new Date(2026, 5, 30) }),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };
        const manager = {
            getRepository: jest.fn(entity => {
                if (entity === Payslip || entity === 'Payslip') return payslips;
                if (entity === Transaction) return vouchers;
                return { findOne: jest.fn().mockResolvedValue(null) };
            }),
        };
        const transaction = jest.fn(async callback => callback(manager));
        const source = { manager: { transaction } };
        const purchasing = { getPOByCode: jest.fn().mockResolvedValue(null) };
        const service = new FinanceService(source as any, null, null, null, purchasing as any, null, null);
        return { service, voucher, vouchers, payslips, transaction };
    }

    it('clears the paid flag and date inside the voucher deletion transaction', async () => {
        const { service, vouchers, payslips, transaction } = setup();
        await expect(service.deleteTransaction(100)).resolves.toEqual({ deleted: true });
        expect(transaction).toHaveBeenCalledTimes(1);
        expect(payslips.findOne).toHaveBeenCalledWith({ where: { id: 1 }, lock: { mode: 'pessimistic_write' } });
        expect(vouchers.delete).toHaveBeenCalledWith(100);
        expect(payslips.update).toHaveBeenCalledWith(1, { is_paid: false, paid_date: null });
        expect(vouchers.delete.mock.invocationCallOrder[0]).toBeLessThan(payslips.update.mock.invocationCallOrder[0]);
    });

    it('keeps the payslip paid when another active voucher remains', async () => {
        const { service, payslips } = setup('COMPLETED', true);
        await service.deleteTransaction(100);
        expect(payslips.update).not.toHaveBeenCalled();
    });

    it('clears a stale paid flag when deleting a cancelled voucher with no active replacement', async () => {
        const { service, vouchers, payslips } = setup('CANCELLED');
        await service.deleteTransaction(100);
        expect(vouchers.delete).toHaveBeenCalledWith(100);
        expect(payslips.update).toHaveBeenCalledWith(1, { is_paid: false, paid_date: null });
    });

    it('does not update the payslip when voucher deletion fails', async () => {
        const { service, vouchers, payslips } = setup();
        vouchers.delete.mockRejectedValue(new Error('Không thể xoá phiếu chi thử nghiệm'));
        await expect(service.deleteTransaction(100)).rejects.toThrow('Không thể xoá phiếu chi thử nghiệm');
        expect(payslips.update).not.toHaveBeenCalled();
    });
});
