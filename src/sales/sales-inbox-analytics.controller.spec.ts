import { SalesController } from './sales.controller';

describe('Sales inbox and BOD request scope', () => {
    const user = { id: 7, groupId: 12 };
    const service = {
        findAll: jest.fn().mockResolvedValue([]),
        listPostCreateAttentionOrders: jest.fn().mockResolvedValue({ total: 0, items: [] }),
        getAnalyticsDashboard: jest.fn().mockResolvedValue({
            kpi: { conversionRate: null }, accountsReceivable: { total: 250 },
        }),
    };
    const permissions = { hasAny: jest.fn() };
    const controller = new SalesController(service as any, permissions as any);

    it('passes the same actor to both inbox order lists', async () => {
        await controller.findAll({ user });
        await controller.listPostCreateAttention({ user });
        expect(service.findAll).toHaveBeenCalledWith(user);
        expect(service.listPostCreateAttentionOrders).toHaveBeenCalledWith(user);
    });

    it.each([true, false])('keeps the actor separate from the requested owner (finance=%s)', async allowed => {
        permissions.hasAny.mockResolvedValueOnce(allowed);
        const dates = { startDate: '2026-02-01', endDate: '2026-02-28' };
        const result = await controller.getAnalytics({ ...dates, assignedToId: '23' }, { user });
        expect(service.getAnalyticsDashboard).toHaveBeenCalledWith(
            { ...dates, assignedToId: 23, productType: undefined }, user);
        expect(permissions.hasAny).toHaveBeenCalledWith(12, [{ module: 'FINANCE', action: 'view' }]);
        expect(result.kpi).toEqual({ conversionRate: null });
        if (allowed) expect(result).toHaveProperty('accountsReceivable', { total: 250 });
        else expect(result).not.toHaveProperty('accountsReceivable');
    });
});
