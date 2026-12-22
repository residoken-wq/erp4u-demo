import { SalesOwnerScopeService } from '../system/sales-owner-scope.service';
import { SalesService } from './sales.service';

describe('SalesService accounts receivable aging', () => {
    it('keeps the same debt for each order when scope or the employee filter narrows the results', async () => {
        const orders = [
            { id: 1, order_code: 'DEMO-1', total_amount: 1000, assigned_to_id: 12 },
            { id: 2, order_code: 'DEMO-2', total_amount: 900, assigned_to_id: 23 },
        ].map(order => ({ ...order, order_date: '2020-01-01', payment_status: 'PARTIAL' }));
        const getValue = jest.fn().mockResolvedValue('true');
        const ownerScope = new SalesOwnerScopeService(
            { getValue } as any,
            { hasAny: async (group, permissions) => group === 1 || permissions[0].module === 'FINANCE' } as any,
        );
        const createQueryBuilder = jest.fn(() => {
            let employee: number | undefined;
            return {
                leftJoinAndSelect: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                orderBy: jest.fn().mockReturnThis(),
                andWhere: jest.fn(function (sql, params) {
                    if (sql === 'o.assigned_to_id = :uid') employee = params.uid;
                    return this;
                }),
                getMany: async () => orders.filter(order => employee === undefined || order.assigned_to_id === employee),
            };
        });
        const getOrderReturnFinancialSummaryMap = jest.fn(async (ids: number[]) => new Map(
            ids.filter(id => id === 1).map(id => [id, {
                returned_amount: 300, refunded_amount: 100, credited_amount: 50,
                refund_transaction_ids: [], // settlement hoàn tiền chưa gắn phiếu chi (đúng shape SalesReturnService)
            }]),
        ));
        const service: SalesService = Object.assign(Object.create(SalesService.prototype), {
            ownerScope,
            orderRepo: { createQueryBuilder },
            customerRepo: { find: async () => [] },
            transRepo: { find: async () => [{ type: 'INCOME', reference_code: 'DEMO-1', amount: 200 }] },
            salesReturnService: { getOrderReturnFinancialSummaryMap },
        });
        for (const method of [
            'calculateKPIs', 'calculateFunnelData', 'calculateVelocityData', 'calculateScorecardData',
            'calculateForecastData', 'calculateTopProductsData', 'calculateLostReasonData',
            'calculateMonthlyTrendData', 'calculateTopCustomersData', 'calculateHighValueLeadsData',
            'calculateTopCategoriesData', 'calculateRegionData',
        ]) {
            jest.spyOn(service as any, method).mockResolvedValue([]);
        }

        const manager = { id: 1, groupId: 1 };
        const employee = { id: 12, groupId: 2 };
        const all = (await service.getAnalyticsDashboard({}, manager)).accountsReceivable;
        const own = (await service.getAnalyticsDashboard({ assignedToId: 12 }, manager)).accountsReceivable;
        expect(all.details.map(order => order.orderCode)).toEqual(['DEMO-1', 'DEMO-2']);
        expect(all.details[0]).toMatchObject({ paidAmount: 50, remainingAmount: 650 });
        expect(own.details).toEqual([all.details[0]]);
        expect(own.summary['>90']).toEqual({ count: 1, total: 650 });
        expect((await service.getAnalyticsDashboard({}, employee)).accountsReceivable).toEqual(own);
        expect((await service.getAnalyticsDashboard({ assignedToId: 23 }, employee)).accountsReceivable.details).toEqual([]);

        getOrderReturnFinancialSummaryMap.mockClear();
        getValue.mockResolvedValue('false');
        const disabled = (await service.getAnalyticsDashboard({ assignedToId: 12 }, manager)).accountsReceivable;
        expect(disabled.details.map(order => order.orderCode)).toEqual(['DEMO-1', 'DEMO-2']);
        expect(disabled.details[0]).toEqual(all.details[0]);
        expect(getOrderReturnFinancialSummaryMap).toHaveBeenCalledWith([1, 2]);
    });
});
