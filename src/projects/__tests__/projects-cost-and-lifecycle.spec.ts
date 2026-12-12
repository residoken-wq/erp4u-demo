import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ProjectsService } from '../projects.service';
import { Project, ProjectStatus, ProjectType } from '../entities/project.entity';
import { Milestone } from '../entities/milestone.entity';
import { SalesOrder } from '../../sales/sales-order.entity';
import { Task, TaskStatus } from '../../tasks/task.entity';
import { Transaction } from '../../finance/transaction.entity';
import { PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { SystemConfig } from '../../system/system-config.entity';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { DEFAULT_SO_PROJECT_TEMPLATE } from '../../system/system.service';

describe('ProjectsService Cost Summary & Lifecycle (Unit Tests / TEST-COV6)', () => {
  let module: TestingModule;
  let service: ProjectsService;
  let mockProjectRepo: any;
  let mockMilestoneRepo: any;
  let mockSoRepo: any;
  let mockTaskRepo: any;
  let mockTransRepo: any;
  let mockPoRepo: any;
  let mockConfigRepo: any;
  let nextId: number;

  beforeEach(async () => {
    nextId = 1;

    mockProjectRepo = {
      findOne: jest.fn(),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (data) => ({ id: data.id || nextId++, ...data })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    mockMilestoneRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (data) => ({ id: data.id || nextId++, ...data })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    mockSoRepo = {
      findOne: jest.fn(),
    };

    mockTaskRepo = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (data) => ({ id: data.id || nextId++, ...data })),
    };

    mockTransRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    mockPoRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    mockConfigRepo = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    module = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: getRepositoryToken(Project), useValue: mockProjectRepo },
        { provide: getRepositoryToken(Milestone), useValue: mockMilestoneRepo },
        { provide: getRepositoryToken(SalesOrder), useValue: mockSoRepo },
        { provide: getRepositoryToken(Task), useValue: mockTaskRepo },
        { provide: getRepositoryToken(Transaction), useValue: mockTransRepo },
        { provide: getRepositoryToken(PurchaseOrder), useValue: mockPoRepo },
        { provide: getRepositoryToken(SystemConfig), useValue: mockConfigRepo },
        { provide: PermissionCacheService, useValue: { hasAny: jest.fn().mockReturnValue(true) } },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
  });

  afterEach(async () => {
    await module.close();
  });

  describe('create, update, remove', () => {
    it('creates project with created_by_id and member_ids', async () => {
      const res = await service.create(
        { title: 'Dự án Test 01', budget: 50000000, member_ids: [2, 3] },
        { id: 10 },
      );

      expect(mockProjectRepo.create).toHaveBeenCalledWith({
        title: 'Dự án Test 01',
        budget: 50000000,
        created_by_id: 10,
      });
      expect(res.members).toEqual([{ id: 2 }, { id: 3 }]);
      expect(res.id).toBeDefined();
    });

    it('creates project without user and without member_ids', async () => {
      const res = await service.create({ title: 'Dự án Test 02', member_ids: [] });

      expect(mockProjectRepo.create).toHaveBeenCalledWith({ title: 'Dự án Test 02' });
      expect(res.members).toBeUndefined();
    });

    it('updates project fields and members then returns findOne result', async () => {
      const existing = { id: 5, title: 'Cũ', members: [] };
      const reloaded = { id: 5, title: 'Mới', members: [{ id: 8 }], milestones: [] };
      mockProjectRepo.findOne.mockResolvedValueOnce(existing).mockResolvedValueOnce(reloaded);

      const res = await service.update(5, { title: 'Mới', member_ids: [8] });

      expect(mockProjectRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 5, title: 'Mới', members: [{ id: 8 }] }),
      );
      expect(res).toEqual(reloaded);
    });

    it('throws NotFoundException when updating missing project', async () => {
      mockProjectRepo.findOne.mockResolvedValue(null);

      await expect(service.update(404, { title: 'Missing' })).rejects.toThrow(
        new NotFoundException('Project not found'),
      );
    });

    it('removes project by id', async () => {
      await expect(service.remove(7)).resolves.toEqual({ affected: 1 });
      expect(mockProjectRepo.delete).toHaveBeenCalledWith(7);
    });
  });

  describe('createSOProject & cancelSOProject', () => {
    it('returns existing SO project without recreating milestones', async () => {
      const existing = { id: 99, sales_order_id: 12 };
      mockProjectRepo.findOne.mockResolvedValue(existing);

      const res = await service.createSOProject(12);

      expect(res).toEqual(existing);
      expect(mockSoRepo.findOne).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when Sales Order does not exist', async () => {
      mockProjectRepo.findOne.mockResolvedValue(null);
      mockSoRepo.findOne.mockResolvedValue(null);

      await expect(service.createSOProject(404)).rejects.toThrow(
        new NotFoundException('Sales Order not found'),
      );
    });

    it('creates SO project from SystemConfig template and calculates fallback subtotal when total_amount is 0', async () => {
      mockProjectRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 1, milestones: [{ id: 2, sort_order: 1 }] });
      mockSoRepo.findOne.mockResolvedValue({
        id: 20,
        order_code: 'SO-2026-001',
        assigned_to_id: 5,
        total_amount: 0,
        customer: { name: 'Khách hàng Test 01' },
        items: [
          { quantity: 10, unit_price: 150000 },
          { quantity: 2, unit_price: 250000 },
        ],
      });
      const customTemplate = [
        { title: 'Giai đoạn 1', department: 'DESIGN', sort_order: 1, tasks: ['Thiết kế rập'] },
      ];
      mockConfigRepo.findOne.mockResolvedValue({
        key: 'SO_PROJECT_TEMPLATE',
        value: JSON.stringify(customTemplate),
      });

      const res = await service.createSOProject(20);

      expect(mockProjectRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '[SO-2026-001] Khách hàng Test 01',
          project_type: ProjectType.SO_PROJECT,
          sales_order_id: 20,
          status: ProjectStatus.ACTIVE,
          manager_id: 5,
          budget: 2000000,
        }),
      );
      expect(mockMilestoneRepo.save).toHaveBeenCalledTimes(1);
      expect(mockTaskRepo.save).toHaveBeenCalledTimes(1);
      expect(res.id).toBe(1);
    });

    it('falls back to DEFAULT_SO_PROJECT_TEMPLATE when SystemConfig value is invalid JSON', async () => {
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockProjectRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 1, milestones: [] });
      mockSoRepo.findOne.mockResolvedValue({
        id: 21,
        order_code: 'SO-2026-002',
        total_amount: 5000000,
        customer: null,
        items: [],
      });
      mockConfigRepo.findOne.mockResolvedValue({
        key: 'SO_PROJECT_TEMPLATE',
        value: '{invalid-json',
      });

      await service.createSOProject(21);

      expect(mockMilestoneRepo.save).toHaveBeenCalledTimes(DEFAULT_SO_PROJECT_TEMPLATE.length);
      errSpy.mockRestore();
    });

    it('cancels SO project when found and ignores when missing', async () => {
      const project = { id: 30, sales_order_id: 22, status: ProjectStatus.ACTIVE };
      mockProjectRepo.findOne.mockResolvedValueOnce(project).mockResolvedValueOnce(null);

      await service.cancelSOProject(22);
      expect(project.status).toBe(ProjectStatus.CANCELLED);
      expect(mockProjectRepo.save).toHaveBeenCalledWith(project);

      mockProjectRepo.save.mockClear();
      await service.cancelSOProject(999);
      expect(mockProjectRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('getCostSummary', () => {
    it('throws NotFoundException when project is not found', async () => {
      mockProjectRepo.findOne.mockResolvedValue(null);

      await expect(service.getCostSummary(404)).rejects.toThrow(
        new NotFoundException('Project not found'),
      );
    });

    it('aggregates task, PO, and root EXPENSE transactions, ignores INCOME, and calculates SO profit', async () => {
      mockProjectRepo.findOne.mockResolvedValue({
        id: 10,
        project_type: ProjectType.SO_PROJECT,
        budget: 10000000,
        sales_order: { total_amount: 12000000 },
      });

      const tasks = [
        { id: 101, milestone_id: 1, status: TaskStatus.DONE, estimated_cost: 1000000, actual_cost: 200000 },
        { id: 102, milestone_id: 1, status: TaskStatus.TODO, estimated_cost: 500000, actual_cost: 0 },
        { id: 103, milestone_id: null, status: TaskStatus.DONE, estimated_cost: 300000, actual_cost: 100000 },
      ];
      mockTaskRepo.find.mockResolvedValue(tasks);

      mockTransRepo.find
        // 1st call: project direct transactions
        .mockResolvedValueOnce([
          { id: 1, project_id: 10, task_id: 101, type: 'EXPENSE', amount: 300000, status: 'COMPLETED' },
          { id: 2, project_id: 10, task_id: 101, type: 'INCOME', amount: 999999, status: 'COMPLETED' },
          { id: 3, project_id: 10, task_id: null, type: 'EXPENSE', amount: 400000, status: 'COMPLETED' },
        ])
        // 2nd call: PO transactions
        .mockResolvedValueOnce([
          { id: 4, reference_code: 'PO-01', type: 'EXPENSE', amount: 500000, status: 'COMPLETED' },
          { id: 5, reference_code: 'PO-02', type: 'EXPENSE', amount: 250000, status: 'COMPLETED' },
          { id: 6, reference_code: 'PO-02', type: 'INCOME', amount: 111111, status: 'COMPLETED' },
        ]);

      mockPoRepo.find.mockResolvedValue([
        { id: 1, po_code: 'PO-01', task_id: 102 },
        { id: 2, po_code: 'PO-02', task_id: null },
      ]);

      mockMilestoneRepo.find.mockResolvedValue([
        { id: 1, title: 'Sản xuất', department: 'PROD', is_active: true, sort_order: 1 },
      ]);

      const summary = await service.getCostSummary(10);

      expect(summary.budget).toBe(10000000);
      expect(summary.so_revenue).toBe(12000000);
      expect(summary.total_estimated_cost).toBe(1800000);
      // Task 101: 200k + 300k = 500k; Task 102: 0 + 500k = 500k; Task 103: 100k; Root trans: 400k; Root PO: 250k => 1,750,000
      expect(summary.total_actual_cost).toBe(1750000);
      expect(summary.profit).toBe(10250000);
      expect(summary.by_milestone).toEqual([
        {
          milestone_id: 1,
          milestone_title: 'Sản xuất',
          department: 'PROD',
          is_active: true,
          task_count: 2,
          done_count: 1,
          estimated_cost: 1500000,
          actual_cost: 1000000,
        },
      ]);
      expect(summary.unassigned_cost).toEqual({
        estimated: 300000,
        actual: 750000,
      });
      expect(summary.total_tasks).toBe(3);
      expect(summary.done_tasks).toBe(2);
    });

    it('handles project without sales_order (profit=null) and zero tasks/POs', async () => {
      mockProjectRepo.findOne.mockResolvedValue({
        id: 11,
        project_type: ProjectType.GENERAL,
        budget: 0,
        sales_order: null,
      });
      mockTaskRepo.find.mockResolvedValue([]);
      mockTransRepo.find.mockResolvedValue([]);
      mockPoRepo.find.mockResolvedValue([]);
      mockMilestoneRepo.find.mockResolvedValue([]);

      const summary = await service.getCostSummary(11);

      expect(summary).toEqual({
        project_id: 11,
        project_type: ProjectType.GENERAL,
        budget: 0,
        so_revenue: 0,
        total_estimated_cost: 0,
        total_actual_cost: 0,
        profit: null,
        by_milestone: [],
        unassigned_cost: { estimated: 0, actual: 0 },
        total_tasks: 0,
        done_tasks: 0,
      });
      // No PO codes => second transRepo.find should not run
      expect(mockTransRepo.find).toHaveBeenCalledTimes(1);
    });
  });

  describe('milestones', () => {
    it('adds, updates, and removes milestones', async () => {
      mockProjectRepo.findOne.mockResolvedValue({ id: 10, milestones: [{ id: 1, sort_order: 1 }] });
      mockMilestoneRepo.findOne.mockResolvedValueOnce({ id: 2, project_id: 10 });

      const added = await service.addMilestone(10, { title: 'M1', sort_order: 1 });
      expect(mockMilestoneRepo.save).toHaveBeenCalled();
      expect(added.id).toBe(10);

      const updated = await service.updateMilestone(2, { title: 'M1 Updated' });
      expect(mockMilestoneRepo.update).toHaveBeenCalledWith(2, { title: 'M1 Updated' });
      expect(updated.id).toBe(10);

      mockMilestoneRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.updateMilestone(999, { title: 'Missing' })).rejects.toThrow(
        new NotFoundException('Milestone not found'),
      );

      mockMilestoneRepo.findOne.mockResolvedValueOnce({ id: 2, project_id: 10 }).mockResolvedValueOnce(null);
      await expect(service.removeMilestone(2)).resolves.toEqual({ success: true });
      expect(mockMilestoneRepo.delete).toHaveBeenCalledWith(2);

      await expect(service.removeMilestone(999)).resolves.toEqual({ success: true });
    });
  });
});
