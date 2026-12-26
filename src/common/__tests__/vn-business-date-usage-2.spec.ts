import { BadRequestException, NotFoundException } from '@nestjs/common';
import { InventoryService } from '../../inventory/inventory.service';
import { SalesReturnService } from '../../sales/sales-return.service';
import { SalesService } from '../../sales/sales.service';

describe('Vietnam business dates at month rollover (additional flows)', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date('2026-03-31T17:30:00Z'));
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('passes 2026-04-01 to resolveAccountingDate when confirming stock export at 00:30 VN', async () => {
        const manager = {
            getRepository: jest.fn()
                .mockReturnValueOnce({ findOne: async () => ({ id: 1, order_id: 10 }) })
                .mockReturnValueOnce({ findOne: async () => null })
                .mockReturnValueOnce({}),
        };
        const resolveAccountingDate = jest.fn().mockResolvedValue({ date: '2026-04-01' });
        const inventory: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
            deliveryRepo: { manager: { transaction: (run: Function) => run(manager) } },
            financeService: { resolveAccountingDate },
        });

        await expect(inventory.confirmStockExport(1)).rejects.toThrow(BadRequestException);
        expect(resolveAccountingDate).toHaveBeenCalledWith('2026-04-01', manager);
    });

    it('locks period on 2026-04-01 (default cogsReversalDate) when receiving a sales return at 00:30 VN', async () => {
        const manager = {
            getRepository: jest.fn().mockReturnValue({
                findOne: async () => ({ id: 1, sales_order_id: 10 }),
            }),
        };
        const closed = new BadRequestException('Period closed');
        const lockTransactionPeriod = jest.fn().mockRejectedValue(closed);
        const salesReturn: SalesReturnService = Object.assign(Object.create(SalesReturnService.prototype), {
            dataSource: { transaction: (run: Function) => run(manager) },
            inventoryService: {},
            financeService: { lockTransactionPeriod },
        });

        await expect(salesReturn.receiveReturn(1, {} as any)).rejects.toBe(closed);
        expect(lockTransactionPeriod).toHaveBeenCalledWith('2026-04-01', manager);
    });

    it('locks period on 2026-04-01 (default refundDate) when settling a sales return refund at 00:30 VN', async () => {
        const manager = {
            getRepository: jest.fn().mockReturnValue({
                findOne: async () => ({ id: 1, sales_order_id: 10 }),
            }),
        };
        const closed = new BadRequestException('Period closed');
        const lockTransactionPeriod = jest.fn().mockRejectedValue(closed);
        const salesReturn: SalesReturnService = Object.assign(Object.create(SalesReturnService.prototype), {
            dataSource: { transaction: (run: Function) => run(manager) },
            financeService: { lockTransactionPeriod },
        });

        await expect(salesReturn.settleReturn(1, { settlement_type: 'REFUND', amount: 100 } as any)).rejects.toBe(closed);
        expect(lockTransactionPeriod).toHaveBeenCalledWith('2026-04-01', manager);
    });

    it('treats promotion ending 2026-03-31 as expired and starting 2026-04-01 as active at 00:30 VN', async () => {
        const expiredPromo = {
            id: 1,
            is_active: true,
            start_date: '2026-03-01',
            end_date: '2026-03-31',
            applicable_customer_ids: [],
            applicable_product_ids: [],
        };
        const activePromo = {
            id: 2,
            is_active: true,
            start_date: '2026-04-01',
            end_date: '2026-04-30',
            applicable_customer_ids: [],
            applicable_product_ids: [],
        };
        const findOne = jest.fn()
            .mockResolvedValueOnce(expiredPromo)
            .mockResolvedValueOnce(activePromo);
        const sales: SalesService = Object.assign(Object.create(SalesService.prototype), {
            promotionRepo: { findOne },
        });

        await expect(sales.getPromotionWithProducts(1, 1)).rejects.toThrow(NotFoundException);
        await expect(sales.getPromotionWithProducts(2, 1)).resolves.toEqual({
            promotion: activePromo,
            products: [],
        });
    });
});
