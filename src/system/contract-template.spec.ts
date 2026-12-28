import { NotFoundException } from '@nestjs/common';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';

describe('contract templates', () => {
    const qb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        setParameter: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn(),
    };
    const repo = { createQueryBuilder: jest.fn(() => qb), find: jest.fn(), findOne: jest.fn() };
    const service = Object.assign(Object.create(SystemService.prototype), { templateRepo: repo });
    const controller = new SystemController(service);

    beforeEach(() => jest.clearAllMocks());

    it.each([undefined, '0'])('preserves the full list for lite=%s', async lite => {
        const rows = [{ id: 1, name: 'Demo', content: '<p>Demo</p>' }];
        repo.find.mockResolvedValue(rows);
        expect(await controller.getTemplates(lite)).toEqual(rows);
        expect(repo.find).toHaveBeenCalledWith({ order: { updated_at: 'DESC' } });
    });

    it('projects only picker fields and flags for lite=1', async () => {
        const rows = [{ id: 1, name: 'Demo', has_items_table: true, has_text_content: false }];
        qb.getRawMany.mockResolvedValue(rows);
        expect(await controller.getTemplates('1')).toEqual(rows);
        expect(qb.select).toHaveBeenCalledWith('t.id', 'id');
        expect(qb.addSelect.mock.calls.map(call => call[1])).toEqual(['name', 'has_items_table', 'has_text_content']);
        expect(qb.orderBy).toHaveBeenCalledWith('t.updated_at', 'DESC');
        expect(repo.find).not.toHaveBeenCalled();
    });

    it('loads only the requested template', async () => {
        const row = { id: 7, content: '<p>Demo</p>' };
        repo.findOne.mockResolvedValue(row);
        expect(await controller.getTemplate(7)).toEqual(row);
        expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 7 }, select: { id: true, content: true } });
    });

    it('reports missing templates', async () => {
        repo.findOne.mockResolvedValue(null);
        await expect(controller.getTemplate(8)).rejects.toThrow(NotFoundException);
    });
});
