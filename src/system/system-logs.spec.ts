import { BadRequestException } from '@nestjs/common';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';

describe('GET /system/logs two response shapes', () => {
    function makeHarness() {
        const find = jest.fn(async () => [{ id: 2 }, { id: 1 }]);
        const findAndCount = jest.fn(async () => [[{ id: 20 }, { id: 19 }], 45]);
        const service = new SystemService(
            undefined as never,
            undefined as never,
            { find, findAndCount } as never,
            undefined as never,
            undefined as never,
            undefined as never,
            undefined as never,
        );
        const controller = new SystemController(service);
        return { controller, find, findAndCount };
    }

    it('returns legacy array when page is omitted (e.g. ?limit=5)', async () => {
        const { controller, find, findAndCount } = makeHarness();

        const res = await controller.getLogs('5');

        expect(Array.isArray(res)).toBe(true);
        expect(find).toHaveBeenCalledWith({
            select: ['id', 'module', 'action', 'description', 'username', 'full_name', 'timestamp'],
            order: { timestamp: 'DESC', id: 'DESC' },
            take: 5,
        });
        expect(findAndCount).not.toHaveBeenCalled();
    });

    it('returns { items, total } with default limit 20 when page is provided', async () => {
        const { controller, find, findAndCount } = makeHarness();

        const res = await controller.getLogs(undefined, '2');

        expect(res).toEqual({ items: [{ id: 20 }, { id: 19 }], total: 45 });
        expect(findAndCount).toHaveBeenCalledWith({
            select: ['id', 'module', 'action', 'description', 'username', 'full_name', 'timestamp'],
            order: { timestamp: 'DESC', id: 'DESC' },
            skip: 20,
            take: 20,
        });
        expect(find).not.toHaveBeenCalled();
    });

    it('respects valid limit up to 100 when page is provided', async () => {
        const { controller, findAndCount } = makeHarness();

        await controller.getLogs('50', '3');

        expect(findAndCount).toHaveBeenCalledWith(
            expect.objectContaining({
                skip: 100,
                take: 50,
                order: { timestamp: 'DESC', id: 'DESC' },
            }),
        );
    });

    it('throws 400 for invalid page or limit when page is provided', () => {
        const { controller } = makeHarness();

        for (const badPage of ['0', '-1', '1.5', 'abc', '']) {
            expect(() => controller.getLogs('20', badPage)).toThrow(BadRequestException);
        }
        for (const badLimit of ['0', '-5', '101', '1.5', 'abc', '']) {
            expect(() => controller.getLogs(badLimit, '1')).toThrow(BadRequestException);
        }
    });
});
