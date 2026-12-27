import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SalesController } from '../sales.controller';
import { SalesOrderStatus } from '../sales-order.entity';
import { SalesService } from '../sales.service';

describe('Sales checklist integrity', () => {
    const orderId = 10;
    const itemId = 20;
    const checklistId = 30;
    const orderRepo = { findOne: jest.fn() };
    const checklistRepo = { findOne: jest.fn(), create: jest.fn(), save: jest.fn() };
    const checklistItemRepo = {
        findOne: jest.fn(),
        create: jest.fn(),
        save: jest.fn(),
        delete: jest.fn(),
        createQueryBuilder: jest.fn(),
    };
    const service: SalesService = Object.assign(Object.create(SalesService.prototype), {
        orderRepo, checklistRepo, checklistItemRepo,
    });
    const controller = new SalesController(service);

    beforeEach(() => {
        jest.resetAllMocks();
        orderRepo.findOne.mockResolvedValue({ id: orderId });
    });

    it('records the authenticated username and clears it when reopened', async () => {
        const item = { id: itemId, is_completed: false };
        checklistItemRepo.findOne.mockResolvedValue(item);
        checklistItemRepo.save.mockImplementation(async saved => saved);
        const req = { user: { username: 'demo-01' }, body: { username: 'demo-02' } };

        await expect(controller.toggleChecklistItem(orderId, itemId, req)).resolves.toMatchObject({
            is_completed: true, completed_at: expect.any(Date), completed_by: 'demo-01',
        });
        expect(checklistItemRepo.save).toHaveBeenCalledWith(expect.objectContaining({ completed_by: 'demo-01' }));
        await expect(controller.toggleChecklistItem(orderId, itemId, req)).resolves.toMatchObject({
            is_completed: false, completed_at: null, completed_by: null,
        });
    });

    it.each([
        (id: number) => controller.toggleChecklistItem(id, itemId, { user: { username: 'demo-01' } }),
        (id: number) => controller.updateChecklistNote(id, itemId, { note: 'Demo note' }),
        (id: number) => controller.deleteChecklistItem(id, itemId),
    ])('returns 404 when the item belongs to another order (case %#)', async mutate => {
        const item = { id: itemId, checklist_id: checklistId, task_code: 'CUSTOM_20' };
        checklistItemRepo.findOne.mockImplementation(async ({ where }) =>
            where.id === itemId && where.checklist?.order_id === orderId ? item : null,
        );

        await expect(mutate(orderId + 1)).rejects.toBeInstanceOf(NotFoundException);
        expect(checklistItemRepo.findOne).toHaveBeenCalledWith({
            where: { id: itemId, checklist: { order_id: orderId + 1 } },
        });
        expect(checklistItemRepo.save).not.toHaveBeenCalled();
        expect(checklistItemRepo.delete).not.toHaveBeenCalled();
    });

    it.each([null, '', 'POST_SALE', 1])('rejects invalid init and sync status %p', async status => {
        await expect(controller.initChecklist(orderId, status)).rejects.toBeInstanceOf(BadRequestException);
        await expect(controller.syncChecklist(orderId, status)).rejects.toBeInstanceOf(BadRequestException);
        expect(checklistRepo.findOne).not.toHaveBeenCalled();
    });

    it('uses the quotation default for init and requires status for sync', async () => {
        const checklist = { id: checklistId, order_id: orderId, items: [] };
        checklistRepo.findOne.mockResolvedValue(checklist);
        const addItems = jest.spyOn(service as any, 'addChecklistItemsForStage').mockResolvedValue(undefined);
        try {
            await expect(controller.initChecklist(orderId, undefined)).resolves.toMatchObject(checklist);
            await expect(controller.syncChecklist(orderId, SalesOrderStatus.DELIVERED)).resolves.toMatchObject(checklist);
            await expect(controller.syncChecklist(orderId, undefined)).rejects.toBeInstanceOf(BadRequestException);
            expect(addItems.mock.calls).toEqual([
                [checklistId, SalesOrderStatus.QUOTATION],
                [checklistId, SalesOrderStatus.DELIVERED],
            ]);
        } finally {
            addItems.mockRestore();
        }
    });

    it('returns 404 for add, init and sync when the order is missing', async () => {
        orderRepo.findOne.mockResolvedValue(null);
        await expect(controller.addChecklistItem(orderId, { task_name: 'Demo task' })).rejects.toBeInstanceOf(NotFoundException);
        await expect(controller.initChecklist(orderId, undefined)).rejects.toBeInstanceOf(NotFoundException);
        await expect(controller.syncChecklist(orderId, SalesOrderStatus.QUOTATION)).rejects.toBeInstanceOf(NotFoundException);
        expect(checklistRepo.findOne).not.toHaveBeenCalled();
    });

    it.each([
        { task_name: '   ' },
        { task_name: 'a'.repeat(256) },
        { task_name: 42 },
        { task_name: 'Demo task', due_date: '2026-02-30' },
        { task_name: 'Demo task', due_date: '2026-02' },
        { task_name: 'Demo task', due_date: 42 },
    ])('rejects invalid custom item input', async body => {
        await expect(controller.addChecklistItem(orderId, body)).rejects.toBeInstanceOf(BadRequestException);
        expect(checklistItemRepo.save).not.toHaveBeenCalled();
    });

    it('saves a valid custom task with its calendar date', async () => {
        checklistRepo.findOne.mockResolvedValue({ id: checklistId });
        const query = {
            select: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValue({ max: 4 }),
        };
        checklistItemRepo.createQueryBuilder.mockReturnValue(query);
        checklistItemRepo.create.mockImplementation(item => item);
        checklistItemRepo.save.mockImplementation(async item => item);

        await expect(controller.addChecklistItem(orderId, {
            task_name: ' Demo task ',
            due_date: '2028-02-29T23:00:00-05:00',
        })).resolves.toMatchObject({
            checklist_id: checklistId, task_name: 'Demo task', due_date: '2028-02-29', sort_order: 5,
        });
    });

    it('shares SO_PENDING checklist tasks for SO_CONFIRMED without duplicating existing task codes', async () => {
        const checklist = { id: checklistId, order_id: orderId, items: [] };
        checklistRepo.findOne.mockResolvedValue(checklist);
        (checklistItemRepo as any).find = jest.fn()
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
                { task_code: 'SO_SAMPLE' },
                { task_code: 'SO_DEPOSIT' },
                { task_code: 'SO_PLAN' },
            ]);
        checklistItemRepo.create.mockImplementation(item => item);
        checklistItemRepo.save.mockImplementation(async items => items);

        await controller.syncChecklist(orderId, SalesOrderStatus.SO_CONFIRMED);
        expect(checklistItemRepo.save).toHaveBeenCalledTimes(1);
        expect(checklistItemRepo.save.mock.calls[0][0].map((i: any) => i.task_code)).toEqual([
            'SO_SAMPLE',
            'SO_DEPOSIT',
            'SO_PLAN',
        ]);

        await controller.syncChecklist(orderId, SalesOrderStatus.SO_CONFIRMED);
        expect(checklistItemRepo.save).toHaveBeenCalledTimes(1);
    });
});
