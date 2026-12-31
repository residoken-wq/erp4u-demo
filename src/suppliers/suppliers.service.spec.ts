import { SuppliersController } from './suppliers.controller';
import { SuppliersService } from './suppliers.service';

describe('SuppliersService.create', () => {
    const repo = { create: jest.fn(data => data), save: jest.fn() };
    const service = new SuppliersService(repo as any, null, null, null, null);

    it.each([undefined, null, '', '  '])('rejects missing or blank fields (%p)', async value => {
        await expect(service.create({ code: value, name: 'Demo' })).rejects.toMatchObject({
            status: 400, message: 'Vui lòng nhập mã nhà cung cấp',
        });
        await expect(service.create({ code: 'NCC01', name: value })).rejects.toMatchObject({
            status: 400, message: 'Vui lòng nhập tên nhà cung cấp',
        });
        expect(repo.save).not.toHaveBeenCalled();
    });

    it('reports duplicate codes and propagates unrelated errors', async () => {
        const data = { code: 'NCC01', name: 'Demo' };
        repo.save.mockRejectedValueOnce({ driverError: { code: '23505', detail: 'Key (code)=(NCC01) already exists.' } });
        await expect(service.create(data)).rejects.toMatchObject({ status: 409, message: 'Mã nhà cung cấp đã tồn tại' });
        const error = { code: '23505', detail: 'Key (id)=(1) already exists.' };
        repo.save.mockRejectedValueOnce(error);
        await expect(service.create(data)).rejects.toBe(error);
    });
});

describe('SuppliersService.findAll', () => {
    const portal_issued_at = new Date('2026-01-01T00:00:00Z');
    const portal_expires_at = new Date('2026-06-30T00:00:00Z');
    function setup() {
        const qb = {
            select: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            leftJoin: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([{ id: 1, type: 'MIX', portal_issued_at }]),
        };
        const orders = { getSupplierPurchaseBalances: jest.fn() };
        const service = new SuppliersService({ createQueryBuilder: () => qb } as any, null, null, null, orders);
        return { controller: new SuppliersController(service), qb, orders };
    }

    it('filters active manufacturers in SQL and skips payments and balances for lite=1', async () => {
        const { controller, qb, orders } = setup();
        expect(await controller.findAll(undefined, 'PROCESSING,MIX', '1')).toEqual([{ id: 1, type: 'MIX', portal_issued_at, portal_expires_at }]);
        expect(qb.where).toHaveBeenCalledWith('s.is_active = :active', { active: true });
        expect(qb.andWhere).toHaveBeenCalledWith('s.type IN (:...types)', { types: ['PROCESSING', 'MIX'] });
        expect(qb.leftJoin).not.toHaveBeenCalled();
        expect(orders.getSupplierPurchaseBalances).not.toHaveBeenCalled();
    });

    it('keeps the type filter when including inactive suppliers', async () => {
        const { controller, qb } = setup();
        await controller.findAll('true', 'SERVICE', '1');
        expect(qb.where).not.toHaveBeenCalled();
        expect(qb.andWhere).toHaveBeenCalledWith('s.type IN (:...types)', { types: ['SERVICE'] });
    });

    it('accepts repeated types query params and returns legal name/tax code for edit forms', async () => {
        const { controller, qb } = setup();
        await controller.findAll(undefined, ['PROCESSING', 'MIX'], '1');
        expect(qb.andWhere).toHaveBeenCalledWith('s.type IN (:...types)', { types: ['PROCESSING', 'MIX'] });
        expect(qb.select).toHaveBeenCalledWith(expect.arrayContaining(['s.legal_name', 's.tax_code']));
    });

    it.each(['INVALID', 'MIX,INVALID', 'MIX,', ''])('rejects types=%s with 400', async types => {
        const { controller, qb } = setup();
        await expect(controller.findAll(undefined, types)).rejects.toMatchObject({ status: 400 });
        expect(qb.leftJoin).not.toHaveBeenCalled();
    });

    it('keeps entity order, payment normalization, normalized debt IDs and missing aggregate defaults', async () => {
        const entities = [{ id: 3, name: 'Demo 03' }, { id: 2, name: 'Demo 02' }, { id: 1, name: 'Demo 01' }]
            .map(row => ({ ...row, portal_issued_at }));
        const suppliers = {
            leftJoin: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            groupBy: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            setParameter: jest.fn().mockReturnThis(),
            getRawAndEntities: jest.fn().mockResolvedValue({
                entities,
                raw: [{ s_id: 1, paid_po: '-25', paid_other: null }, { s_id: 3, paid_po: '0', paid_other: '-12' }],
            }),
        };
        const orders = {
            getSupplierPurchaseBalances: jest.fn().mockResolvedValue([
                { supplier_id: '2', remaining: 9 },
                { supplier_id: 3, remaining: 300 },
                { supplier_id: 3, remaining: 5.5 },
            ]),
        };
        const service = new SuppliersService(
            { createQueryBuilder: () => suppliers, findOne: async ({ where }) => ({ id: where.id, debt: 999 }) } as any,
            null, null, null, orders,
        );

        expect((await service.findOne(3)).debt).toBe(305.5);
        expect((await service.findOne(2)).debt).toBe(9);
        expect((await service.findOne(1)).debt).toBe(0);
        expect(await new SuppliersController(service).findAll()).toEqual([
            { ...entities[0], portal_expires_at, debt: 305.5, paid_po: 0, paid_other: 12 },
            { ...entities[1], portal_expires_at, debt: 9, paid_po: 0, paid_other: 0 },
            { ...entities[2], portal_expires_at, debt: 0, paid_po: 25, paid_other: 0 },
        ]);
        // Both paid_po and paid_other must exclude pending and cancelled vouchers.
        expect(suppliers.leftJoin).toHaveBeenCalledWith(
            's.transactions', 't', expect.stringContaining('t.status = :paymentStatus'),
            expect.objectContaining({ type: 'EXPENSE', paymentStatus: 'COMPLETED' }),
        );
    });
});
