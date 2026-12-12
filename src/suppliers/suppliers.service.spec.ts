import { SuppliersService } from './suppliers.service';

describe('SuppliersService.findAll', () => {
    it('keeps entity order, payment normalization, normalized debt IDs and missing aggregate defaults', async () => {
        const entities = [{ id: 3, name: 'Demo 03' }, { id: 2, name: 'Demo 02' }, { id: 1, name: 'Demo 01' }];
        const suppliers = {
            leftJoin: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            groupBy: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            setParameter: jest.fn().mockReturnThis(),
            getRawAndEntities: jest.fn().mockResolvedValue({
                entities,
                raw: [{ s_id: 1, paid_po: '-25', paid_other: null }, { s_id: 3, paid_po: '0', paid_other: '-12' }],
            }),
        };
        const orders = {
            leftJoin: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            groupBy: jest.fn().mockReturnThis(),
            getRawMany: jest.fn().mockResolvedValue([{ supplier_id: '2', debt: '9' }, { supplier_id: 3, debt: '0' }]),
        };
        const service = new SuppliersService(
            { createQueryBuilder: () => suppliers } as any,
            null, null, null, { createQueryBuilder: () => orders } as any,
        );

        expect(await service.findAll()).toEqual([
            { ...entities[0], debt: 0, paid_po: 0, paid_other: 12 },
            { ...entities[1], debt: 9, paid_po: 0, paid_other: 0 },
            { ...entities[2], debt: 0, paid_po: 25, paid_other: 0 },
        ]);
    });
});
