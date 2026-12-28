import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { SalesOwnerScopeGuard } from '../../system/sales-owner-scope.guard';
import { COST_VISIBLE_METADATA, stripCostFields } from '../../auth/cost-visibility';
import { ProjectsController } from '../projects.controller';
import { LookupsService } from '../../lookups/lookups.service';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ProjectsService } from '../projects.service';
import { Project } from '../entities/project.entity';
import { Milestone } from '../entities/milestone.entity';
import { SalesOrder } from '../../sales/sales-order.entity';
import { Task } from '../../tasks/task.entity';
import { Transaction } from '../../finance/transaction.entity';
import { PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { SystemConfig } from '../../system/system-config.entity';
import { PermissionCacheService } from '../../auth/permission-cache.service';

describe('ProjectsService (Unit Tests / P12b1-r4)', () => {
  let module: TestingModule;
  let service: ProjectsService;
  let mockProjectRepo: any;
  let mockMilestoneRepo: any;
  let mockSoRepo: any;
  let mockTaskRepo: any;
  let mockTransRepo: any;
  let mockPoRepo: any;
  let mockConfigRepo: any;
  let mockPermCacheService: any;
  let listQuery: any;
  let visibilityQueries: any[];

  const listOptions = {
    relations: ['manager', 'members', 'sales_order', 'sales_order.customer', 'tasks'],
    select: { tasks: { id: true, status: true, assignee_id: true, due_date: true,
      milestone_id: true, estimated_cost: true, actual_cost: true, updated_at: true } },
    order: { created_at: 'DESC' },
  };

  const mockProjects = [
    {
      id: 101,
      title: 'Project 101 by User 10',
      created_by_id: 10,
      manager_id: 60,
      members: [],
      tasks: [],
      sales_order: null,
    },
    {
      id: 102,
      title: 'Project 102 by User 20',
      created_by_id: 20,
      manager_id: 20,
      members: [{ id: 30 }],
      tasks: [{ assignee_id: 40 }],
      sales_order: { assigned_to_id: 50 },
    },
  ];

  beforeEach(async () => {
    visibilityQueries = ['membership', 'assignment', 'salesOwnership'].map(name => ({
      select: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getQuery: jest.fn().mockReturnValue(`(${name})`),
    }));
    let userId: number;
    let queryIndex = 0;
    listQuery = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      setFindOptions: jest.fn().mockReturnThis(),
      subQuery: jest.fn(() => visibilityQueries[queryIndex++ % visibilityQueries.length]),
      andWhere: jest.fn(function (_predicate, parameters) {
        userId = parameters.userId;
        return this;
      }),
      getMany: jest.fn(async () => mockProjects.filter(project =>
        project.created_by_id === userId || project.manager_id === userId
        || project.members.some(member => member.id === userId)
        || project.tasks.some(task => task.assignee_id === userId)
        || project.sales_order?.assigned_to_id === userId,
      )),
    };
    mockProjectRepo = {
      find: jest.fn().mockResolvedValue([...mockProjects]),
      createQueryBuilder: jest.fn().mockReturnValue(listQuery),
      findOne: jest.fn().mockImplementation(({ where: { id } }: any) => {
        const found = mockProjects.find((p) => p.id === id);
        return Promise.resolve(found ? { ...found } : null);
      }),
    };

    mockMilestoneRepo = { find: jest.fn().mockResolvedValue([]) };
    mockSoRepo = { findOne: jest.fn().mockResolvedValue(null) };
    mockTaskRepo = { find: jest.fn().mockResolvedValue([]) };
    mockTransRepo = { find: jest.fn().mockResolvedValue([]) };
    mockPoRepo = { find: jest.fn().mockResolvedValue([]) };
    mockConfigRepo = { findOne: jest.fn().mockResolvedValue(null) };

    mockPermCacheService = {
      hasAny: jest.fn().mockImplementation((groupId: number, perms: any[]) => {
        // Only group 2 has PROJECTS:update
        if (groupId === 2 && perms.some((p) => p.module === 'PROJECTS' && p.action === 'update')) {
          return true;
        }
        return false;
      }),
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
        { provide: PermissionCacheService, useValue: mockPermCacheService },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
  });

  afterEach(async () => {
    await module.close();
  });

  describe('findAll', () => {
    it.each([10, 60, 30, 40, 50, 90])('keeps the same lite and batch scope for user %i', async id => {
      const user = { id, groupId: 9 };
      const full = await service.findAll(user);
      const lite = await service.findAll(user, true);
      expect(lite.map(p => p.id)).toEqual(full.map(p => p.id));
      expect(listQuery.setFindOptions).toHaveBeenLastCalledWith({
        select: { id: true, title: true, status: true }, order: { created_at: 'DESC' },
      });
      const ids = [101, 102, 103];
      const expected = new Set<number>();
      for (const pid of ids) {
        await service.assertProjectAccess(pid, user).then(() => expected.add(pid), () => undefined);
      }
      listQuery.getMany.mockClear();
      expect(await service.accessibleProjectIds(ids, { userId: id })).toEqual(expected);
      expect(listQuery.where).toHaveBeenCalledWith('project.id = ANY(:ids)', { ids });
      expect(listQuery.getMany).toHaveBeenCalledTimes(1);
    });

    it('uses only picker columns even with unrestricted project access', async () => {
      await service.findAll({ id: 99, groupId: 2 }, true);
      expect(mockProjectRepo.find).toHaveBeenCalledWith({
        select: { id: true, title: true, status: true }, order: { created_at: 'DESC' },
      });
    });

    it('admin without PROJECTS:update sees only owned or assigned projects', async () => {
      const adminUser = { id: 10, username: 'admin', groupId: 1 };
      const res = await service.findAll(adminUser);
      expect(res.map((p) => p.id)).toEqual([101]);
    });

    it('user with PROJECTS:update sees all projects', async () => {
      const managerUser = { id: 99, username: 'project_lead', groupId: 2 };
      const res = await service.findAll(managerUser);
      expect(res.length).toBe(2);
      expect(res.map((p) => p.id)).toEqual([101, 102]);
      expect(mockProjectRepo.find).toHaveBeenCalledWith(listOptions);
      expect(mockProjectRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('user in groupId 1 but NOT admin and WITHOUT PROJECTS:update only sees own/assigned projects', async () => {
      const nonAdminGroup1 = { id: 10, username: 'group1_staff', groupId: 1 };
      const res = await service.findAll(nonAdminGroup1);
      // User 10 created project 101, but not 102
      expect(res.length).toBe(1);
      expect(res[0].id).toBe(101);
    });

    it('user sees projects where they are member, task assignee, or SO owner', async () => {
      // Member (id 30)
      const resMember = await service.findAll({ id: 30, username: 'member_user', groupId: 9 });
      expect(resMember.map((p) => p.id)).toEqual([102]);

      // Task assignee (id 40)
      const resTask = await service.findAll({ id: 40, username: 'task_user', groupId: 9 });
      expect(resTask.map((p) => p.id)).toEqual([102]);

      // SO owner (id 50)
      const resSO = await service.findAll({ id: 50, username: 'so_user', groupId: 9 });
      expect(resSO.map((p) => p.id)).toEqual([102]);
    });

    it('unrelated user sees empty list', async () => {
      const stranger = { id: 999, username: 'stranger', groupId: 1 };
      const res = await service.findAll(stranger);
      expect(res).toEqual([]);
    });

    it('passes visibility predicates to SQL and loads projected task columns for matching projects', async () => {
      expect(await service.findAll({ id: '60', groupId: 9 })).toEqual([mockProjects[0]]);
      expect(mockProjectRepo.find).not.toHaveBeenCalled();
      expect(listQuery.setFindOptions).toHaveBeenCalledWith(listOptions);
      expect(visibilityQueries[0].innerJoin).toHaveBeenCalledWith('member_project.members', 'member');
      expect(visibilityQueries[0].where).toHaveBeenCalledWith('member_project.id = project.id AND member.id = :userId');
      expect(visibilityQueries[1].where).toHaveBeenCalledWith('assigned_task.project_id = project.id AND assigned_task.assignee_id = :userId');
      expect(visibilityQueries[2].where).toHaveBeenCalledWith('owned_order.id = project.sales_order_id AND owned_order.assigned_to_id = :userId');
      const [predicate, parameters] = listQuery.andWhere.mock.calls[0];
      expect(predicate.replace(/\s+/g, ' ')).toBe(
        '(project.created_by_id = :userId OR project.manager_id = :userId OR EXISTS (membership) OR EXISTS (assignment) OR EXISTS (salesOwnership))',
      );
      expect(parameters).toEqual({ userId: 60 });
    });

    it('keeps the cross-module project lookup minimal and unscoped (P12b1 D3)', async () => {
      for (const method of ['select', 'leftJoin', 'addSelect', 'where', 'orderBy', 'take']) {
        listQuery[method] = jest.fn().mockReturnThis();
      }
      listQuery.getMany.mockResolvedValue([{ id: 101, title: 'Demo', status: 'ACTIVE', budget: 5 }]);
      const lookup = Object.assign(Object.create(LookupsService.prototype), { projectRepo: mockProjectRepo });
      const rows = await lookup.getProjects(undefined, 10);
      expect(listQuery.andWhere).not.toHaveBeenCalled();
      expect(listQuery.leftJoin).not.toHaveBeenCalled();
      expect(rows).toEqual([{ id: 101, code: 'PRJ101', name: 'Demo', title: 'Demo', status: 'ACTIVE' }]);
    });

    it('returns an empty list for a missing user', async () => {
      expect(await service.findAll(undefined)).toEqual([]);
      expect(mockProjectRepo.find).not.toHaveBeenCalled();
      expect(mockProjectRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  it('guards the SO route by order owner and rechecks access even for existing projects', async () => {
    const handler = ProjectsController.prototype.createFromSO;
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(SalesOwnerScopeGuard);
    const query = {
      select: jest.fn().mockReturnThis(), from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getRawOne: jest.fn(),
    };
    const guard = new SalesOwnerScopeGuard(new Reflector(),
      { predicate: async () => ({ sql: '1=0' }) } as any, { createQueryBuilder: () => query } as any);
    const user = { id: 10 };
    await expect(guard.canActivate({
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => ({ user, params: { soId: '8' } }) }),
    } as any)).rejects.toThrow(NotFoundException);
    expect(query.from).toHaveBeenCalledWith('sales_orders', 'owner');
    expect(query.where).toHaveBeenCalledWith('owner.id = :value', { value: 8 });
    mockProjectRepo.findOne.mockResolvedValueOnce({ id: 102 });
    await expect(service.createFromSO(8, user)).rejects.toThrow(NotFoundException);
  });

  it('filters nested cost data on both project and summary responses', () => {
    for (const target of [ProjectsController, ProjectsController.prototype.getCostSummary]) {
      const meta = Reflect.getMetadata(COST_VISIBLE_METADATA, target);
      const task = { id: 1, estimated_cost: 9, actual_cost: 8, cost_note: 'Demo' };
      const result = stripCostFields([{ budget: 10, tasks: [{ ...task }], milestones: [{ tasks: [task] }] }],
        { canViewCost: false, costKeys: meta.keys, redactCostFields: meta.redactCostFields });
      expect(result).toEqual([{ tasks: [{ id: 1 }], milestones: [{ tasks: [{ id: 1 }] }] }]);
    }
  });

  it('requires delete and access independently', async () => {
    await expect(service.remove(101, { id: 10, groupId: 1 })).rejects.toMatchObject({ status: 403 });
    mockPermCacheService.hasAny.mockImplementation((_, [perm]) => perm.action === 'delete');
    await expect(service.remove(102, { id: 10, groupId: 1 })).rejects.toMatchObject({ status: 404 });
  });

  describe('findOne', () => {
    it('admin with PROJECTS:update can access any project', async () => {
      const adminUser = { id: 1, username: 'admin', groupId: 2 };
      const res = await service.findOne(102, adminUser);
      expect(res.id).toBe(102);
    });

    it('user with PROJECTS:update can access any project', async () => {
      const managerUser = { id: 99, username: 'project_lead', groupId: 2 };
      const res = await service.findOne(102, managerUser);
      expect(res.id).toBe(102);
    });

    it('user in groupId 1 but NOT admin and WITHOUT PROJECTS:update gets 404 on others project', async () => {
      const nonAdminGroup1 = { id: 10, username: 'group1_staff', groupId: 1 };
      // User 10 did not create or belong to project 102
      await expect(service.findOne(102, nonAdminGroup1)).rejects.toThrow(NotFoundException);
      expect(mockProjectRepo.findOne).toHaveBeenCalledTimes(1);
      expect(mockProjectRepo.findOne.mock.calls[0][0].relations).not.toContain('milestones.tasks');
    });

    it('creator can access own project', async () => {
      const creator = { id: 10, username: 'group1_staff', groupId: 1 };
      const res = await service.findOne(101, creator);
      expect(res.id).toBe(101);
    });
  });
});
