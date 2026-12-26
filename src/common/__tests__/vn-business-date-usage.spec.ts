import { BadRequestException } from '@nestjs/common';
import { FinanceService } from '../../finance/finance.service';
import { HrService } from '../../hr/hr.service';
import { SalesService } from '../../sales/sales.service';

describe('Vietnam business dates at month rollover', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date('2026-03-31T17:30:00Z'));
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('checks the POS payment period on the open shift day', async () => {
        const manager = {
            getRepository: jest.fn()
                .mockReturnValueOnce({ findOne: async () => null })
                .mockReturnValueOnce({ findOne: async () => ({
                    id: 1, cashier_id: 1, status: 'OPEN', business_date: '2026-04-01',
                }) }),
        };
        const closed = new BadRequestException('Period closed');
        const assertPeriodOpenForDate = jest.fn().mockRejectedValue(closed);
        const sales: SalesService = Object.assign(Object.create(SalesService.prototype), {
            posIdempotencyCache: new Map(),
            orderRepo: { manager },
            productsService: { findOne: async () => ({ id: 1, base_price: 100 }) },
            systemService: { getValue: async () => null },
            financeService: { assertPeriodOpenForDate },
            logger: { error: jest.fn() },
        });

        await expect(sales.posCheckout({
            client_request_id: 'demo-checkout',
            items: [{ product_id: 1, quantity: 1 }],
            payments: [{ method: 'CASH', amount: 100 }],
            expected_total_amount: 100,
        }, { id: 1 })).rejects.toBe(closed);
        expect(assertPeriodOpenForDate).toHaveBeenCalledWith('2026-04-01', manager, expect.any(Object));
    });

    it('posts supplier debt adjustments on the Vietnam date', async () => {
        const manager = {
            getRepository: jest.fn()
                .mockReturnValueOnce({ findOne: async () => ({ debt: 0 }), save: jest.fn() })
                .mockReturnValueOnce({ findOne: async () => null }),
        };
        const createTransaction = jest.fn();
        const finance: FinanceService = Object.assign(Object.create(FinanceService.prototype), {
            transRepo: { manager: { transaction: (run: Function) => run(manager) } },
            createTransaction,
        });
        await finance.postSupplierBalanceEntry(1, {
            amount: 100, document: 'Demo', request_key: 'demo',
        }, { id: 1 });
        expect(createTransaction).toHaveBeenCalledWith(expect.objectContaining({
            date: '2026-04-01', reference_type: 'SUPPLIER_DEBT_ADJUSTMENT',
        }), manager);
    });

    it.each([
        [undefined, '2026-04-01'],
        ['2026-04-01T00:30:00+07:00', '2026-04-01'],
        ['2026-03-31', '2026-03-31'],
    ] as const)('locks and pays payroll on the same day for input %s', async (paid_date, date) => {
        const manager = {
            getRepository: () => ({
                findOne: async () => ({ id: 1, is_approved: true, net_salary: 100 }),
                save: jest.fn(),
            }),
        };
        const financeService = {
            lockTransactionPeriod: jest.fn(),
            findActiveTransactionByReference: jest.fn(),
            createTransaction: jest.fn(),
        };
        const hr: HrService = Object.assign(Object.create(HrService.prototype), {
            payslipRepo: { manager: { transaction: (run: Function) => run(manager) } },
            financeService,
        });
        await hr.payPayslip(1, { paid_date });
        expect(financeService.lockTransactionPeriod).toHaveBeenCalledWith(date, manager);
        expect(financeService.createTransaction).toHaveBeenCalledWith(expect.objectContaining({ date }), manager);
    });
});

describe('vatDraftBusinessDate', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { vatDraftBusinessDate } = require('../../sales/sales-return.service');

    it('đổi DD/MM/YYYY của hoá đơn VAT sang YYYY-MM-DD', () => {
        expect(vatDraftBusinessDate('31/03/2026')).toBe('2026-03-31');
        expect(vatDraftBusinessDate('1/4/2026')).toBe('2026-04-01');
    });

    it('quy thời điểm có múi giờ về ngày VN, dạng lạ giữ cách cũ, không ném lỗi', () => {
        expect(vatDraftBusinessDate('2026-03-31')).toBe('2026-03-31');
        expect(vatDraftBusinessDate('2026-03-31T17:30:00Z')).toBe('2026-04-01');
        expect(vatDraftBusinessDate('2026-03-31T10:00')).toBe('2026-03-31');
    });
});
