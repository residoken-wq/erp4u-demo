import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CustomersService } from '../../../customers/customers.service';
import { HrService } from '../../../hr/hr.service';
import { InventoryStock } from '../../../inventory/inventory-stock.entity';
import { InventoryService } from '../../../inventory/inventory.service';
import { ProjectsService } from '../../../projects/projects.service';
import { Product } from '../../../products/product.entity';

describe('Missing records in backend mutations', () => {
    it.each(['remove', 'addHistory'] as const)('returns 404 when customers.%s cannot find the customer', async (method) => {
        const customerRepo = {
            findOne: jest.fn().mockResolvedValue(null),
            remove: jest.fn(),
            save: jest.fn(),
        };
        const service = Object.assign(Object.create(CustomersService.prototype), { customerRepo }) as CustomersService;

        const operation = method === 'remove' ? service.remove(1) : service.addHistory(1, 'Demo history');
        await expect(operation).rejects.toBeInstanceOf(NotFoundException);
        expect(customerRepo.remove).not.toHaveBeenCalled();
        expect(customerRepo.save).not.toHaveBeenCalled();
    });

    it('returns 404 when updating a missing project', async () => {
        const repo = { findOne: jest.fn().mockResolvedValue(null), save: jest.fn() };
        const service = Object.assign(Object.create(ProjectsService.prototype), { repo }) as ProjectsService;

        await expect(service.update(1, { member_ids: [2] })).rejects.toBeInstanceOf(NotFoundException);
        expect(repo.save).not.toHaveBeenCalled();
    });

    it('returns 404 when the milestone lookup after an update finds no row', async () => {
        const milestoneRepo = {
            update: jest.fn().mockResolvedValue({ affected: 0 }),
            findOne: jest.fn().mockResolvedValue(null),
        };
        const service = Object.assign(Object.create(ProjectsService.prototype), { milestoneRepo }) as ProjectsService;

        await expect(service.updateMilestone(1, { title: 'Demo' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an interview without a candidate ID before writing', async () => {
        const candidateRepo = { update: jest.fn() };
        const interviewRepo = { create: jest.fn(), save: jest.fn() };
        const service = Object.assign(Object.create(HrService.prototype), { candidateRepo, interviewRepo }) as HrService;

        await expect(service.createInterview({})).rejects.toBeInstanceOf(BadRequestException);
        expect(candidateRepo.update).not.toHaveBeenCalled();
        expect(interviewRepo.save).not.toHaveBeenCalled();
    });

    it('aborts a stock adjustment when stock creation fails and the record still does not exist', async () => {
        const stockRepo = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockReturnValue({ quantity: 0 }),
            save: jest.fn().mockRejectedValue(new Error('Stock insert failed')),
            find: jest.fn(),
        };
        const productRepo = { findOne: jest.fn().mockResolvedValue({ sku: 'DEMO-01' }), update: jest.fn() };
        const historyRepo = { save: jest.fn() };
        const manager = {
            getRepository: jest.fn((entity) => {
                if (entity === InventoryStock) return stockRepo;
                if (entity === Product) return productRepo;
                return historyRepo;
            }),
        } as unknown as EntityManager;
        const service = Object.create(InventoryService.prototype) as InventoryService;

        await expect(service.adjustStock('IMPORT', 'PRODUCT', 1, 2, 'DEMO', '', 'KHO_TP', 'System', manager))
            .rejects.toBeInstanceOf(ConflictException);
        expect(stockRepo.findOne).toHaveBeenCalledTimes(2);
        expect(stockRepo.save).toHaveBeenCalledTimes(1);
        expect(stockRepo.find).not.toHaveBeenCalled();
        expect(productRepo.update).not.toHaveBeenCalled();
        expect(historyRepo.save).not.toHaveBeenCalled();
    });
});
