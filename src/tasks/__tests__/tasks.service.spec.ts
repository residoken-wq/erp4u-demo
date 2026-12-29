import { TasksController } from '../tasks.controller';
import { PATH_METADATA } from '@nestjs/common/constants';
import { RBAC_KEY } from '../../auth/permissions.decorator';
import { COST_VISIBLE_METADATA, stripCostFields, sanitizeWritePayload } from '../../auth/cost-visibility';
import { ProjectsService } from '../../projects/projects.service';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { TasksService } from '../tasks.service';
import { Task, TaskStatus } from '../task.entity';
import { TaskTimeLog } from '../task-time-log.entity';
import { NotificationsService } from '../../notifications/notifications.service';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { TENANT_REGISTRY } from '../../common/tenancy/tenant-registry.interface';
import { TenantContext } from '../../common/tenancy/tenant-context';

describe('TasksService (Unit Tests / TEST-COV5)', () => {
  let tasks: any[];
  let timeLogs: any[];
  let nextTaskId: number;
  let nextLogId: number;
  const projects = {
    hasTaskDocuments: jest.fn().mockResolvedValue(false),
    assertProjectAccess: jest.fn(),
    accessibleProjectIds: jest.fn(),
    milestoneProjectId: jest.fn(),
  };
  let mockTaskRepo: any;
  let mockTimeLogRepo: any;
  let mockNotifications: any;
  let mockPermCache: any;
  let mockQueryBuilder: any;

  async function createService(options?: { withTenantRegistry?: any; withPermCache?: boolean }) {
    const providers: any[] = [
      TasksService,
      { provide: ProjectsService, useValue: projects },
      { provide: getRepositoryToken(Task), useValue: mockTaskRepo },
      { provide: getRepositoryToken(TaskTimeLog), useValue: mockTimeLogRepo },
      { provide: NotificationsService, useValue: mockNotifications },
    ];
    if (options?.withPermCache !== false) {
      providers.push({ provide: PermissionCacheService, useValue: mockPermCache });
    }
    if (options?.withTenantRegistry) {
      providers.push({ provide: TENANT_REGISTRY, useValue: options.withTenantRegistry });
    }

    const module: TestingModule = await Test.createTestingModule({ providers }).compile();
    return module.get<TasksService>(TasksService);
  }

  beforeEach(() => {
    projects.accessibleProjectIds.mockReset().mockResolvedValue(new Set([5, 7]));
    tasks = [];
    timeLogs = [];
    nextTaskId = 1;
    nextLogId = 1;

    mockQueryBuilder = {
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getExists: jest.fn().mockResolvedValue(false),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => [...tasks]),
    };

    mockTaskRepo = {
      manager: { getRepository: () => ({ countBy: async ({ id }: any) => id.value.length }) },
      createQueryBuilder: jest.fn(() => mockQueryBuilder),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => {
        const saved = { version: 1, ...entity, id: entity.id || nextTaskId++ };
        tasks.push(saved);
        return saved;
      }),
      findOne: jest.fn(async ({ where }: any) => {
        const found = tasks.find((t) => t.id === where?.id);
        return found ? { ...found } : null;
      }),
      find: jest.fn(async () => [...tasks]),
      update: jest.fn(async (criteria: number | { id: number; is_reminded?: boolean; version?: number }, partial: any) => {
        const idx = tasks.findIndex((t) => {
          if (typeof criteria === 'number') return t.id === criteria;
          if (t.id !== criteria.id) return false;
          if (criteria.is_reminded !== undefined && t.is_reminded !== criteria.is_reminded) return false;
          if (criteria.version !== undefined && t.version !== criteria.version) return false;
          return true;
        });
        if (idx >= 0) {
          tasks[idx] = {
            ...tasks[idx],
            ...partial,
            ...(tasks[idx].version !== undefined ? { version: tasks[idx].version + 1 } : {}),
          };
        }
        return { affected: idx >= 0 ? 1 : 0 };
      }),
      delete: jest.fn(async (id: number) => {
        tasks = tasks.filter((t) => t.id !== id);
        return { affected: 1 };
      }),
    };

    mockTimeLogRepo = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => {
        if (!entity.id) {
          const saved = { ...entity, id: nextLogId++ };
          timeLogs.push(saved);
          return saved;
        }
        const idx = timeLogs.findIndex((l) => l.id === entity.id);
        if (idx >= 0) timeLogs[idx] = { ...timeLogs[idx], ...entity };
        return entity;
      }),
      findOne: jest.fn(async ({ where }: any) => {
        const found = timeLogs.find(
          (l) =>
            (where?.task_id === undefined || l.task_id === where.task_id) &&
            l.user_id === where?.user_id &&
            !l.end_time,
        );
        return found ? { ...found } : null;
      }),
      find: jest.fn(async ({ where }: any = {}) => timeLogs.filter((l) => {
        if (where?.task_id !== undefined && l.task_id !== where.task_id) return false;
        if (where?.user_id !== undefined && l.user_id !== where.user_id) return false;
        return true;
      })),
    };

    mockNotifications = {
      create: jest.fn(async (payload: any) => payload),
    };

    mockPermCache = {
      hasAny: jest.fn(async (groupId: number, perms: { module: string; action: string }[]) => {
        if (groupId === 99) return true; // Admin group has all PROJECTS permissions
        if (groupId === 2) return perms.some((p) => p.action === 'view');
        return false;
      }),
    };
  });

  describe('findAll & visibility scoping', () => {
    it('restricts query to creator/assignee when user lacks PROJECTS:update and applies filters', async () => {
      const service = await createService();
      await service.findAll(
        { assignee_id: 12, status_not: TaskStatus.DONE, limit: 20 },
        { id: 5, groupId: 1 },
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('OR project.manager_id = :userId'),
        { userId: 5 },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        '(task.assignee_id = :assignee_id OR task.creator_id = :assignee_id)',
        { assignee_id: 12 },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('task.status != :status_not', {
        status_not: TaskStatus.DONE,
      });
      expect(mockQueryBuilder.take).toHaveBeenCalledWith(20);
    });

    it('keeps view-only users scoped and combines Kanban filters', async () => {
      const service = await createService();
      await service.findAll({ project_id: 5, status: 'TODO', mine: '1', q: ' Demo ' }, { id: 1, groupId: 2 });
      const where = mockQueryBuilder.andWhere;
      expect(where).toHaveBeenCalledWith(expect.stringContaining('project_members'), { userId: 1 });
      expect(where).toHaveBeenCalledWith('task.project_id = :projectId', { projectId: 5 });
      expect(where).toHaveBeenCalledWith('task.status = :status', { status: 'TODO' });
      expect(where).toHaveBeenCalledWith('task.title ILIKE :q', { q: '%Demo%' });
      expect(where).toHaveBeenCalledWith('task.assignee_id = :userId', { userId: 1 });
    });

    it('skips creator/assignee scoping when user has PROJECTS:update', async () => {
      const service = await createService();
      await service.findAll(undefined, { userId: 1, group_id: 99 });

      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining('OR project.manager_id = :userId'),
        expect.anything(),
      );
    });
  });

  describe('create, update & notifications', () => {
    it('sanitizes fields on create, sets creator_id, and notifies assignee only when different from creator', async () => {
      const service = await createService();

      const selfTask = await service.create(
        { title: 'Viec Test 01', assignee_id: 10, creator_id: 999, unauthorized_field: 'x' },
        { id: 10 },
      );
      expect(selfTask.creator_id).toBe(10);
      expect((selfTask as any).unauthorized_field).toBeUndefined();
      expect(mockNotifications.create).not.toHaveBeenCalled();

      const assignedTask = await service.create(
        { title: 'Viec Test 02', assignee_id: 20 },
        { userId: 10 },
      );
      expect(assignedTask.creator_id).toBe(10);
      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 20,
          type: 'INFO',
        }),
      );
    });

    it('throws NotFoundException or ForbiddenException on invalid update targets/actors', async () => {
      const service = await createService();
      await expect(service.update(404, { title: 'X' }, { id: 1 })).rejects.toThrow(NotFoundException);

      tasks.push({ id: 1, title: 'Viec Test', creator_id: 10, assignee_id: 20, status: TaskStatus.TODO });
      await expect(
        service.update(1, { status: TaskStatus.IN_PROGRESS }, { id: 30, groupId: 1 }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('preserves the assignee for undefined and clears it for null', async () => {
      const service = await createService();
      tasks.push({ id: 1, title: 'Demo', creator_id: 10, assignee_id: 20, status: TaskStatus.TODO });
      const actor = { id: 10 };
      const kept = await service.update(1, { title: 'Demo 02', assignee_id: undefined }, actor);
      expect(kept).toMatchObject({ title: 'Demo 02', assignee_id: 20 });
      const cleared = await service.update(1, { assignee_id: null }, actor);
      expect(cleared?.assignee_id).toBeNull();
      expect(mockNotifications.create).not.toHaveBeenCalled();
    });

    it('allows creator, assignee, or PROJECTS:update admin and sends reassignment + status notifications', async () => {
      const service = await createService();
      tasks.push({
        id: 1,
        title: 'Kiem tra mau Test 01',
        creator_id: 10,
        assignee_id: 20,
        status: TaskStatus.TODO,
      });

      // Assignee can finish but cannot reassign
      const updated = await service.update(
        1,
        { status: TaskStatus.DONE, assignee_id: 25, creator_id: 999 },
        { id: 20, groupId: 1 },
      );

      expect(updated?.status).toBe(TaskStatus.DONE);
      expect(updated?.creator_id).toBe(10);
      expect(updated?.assignee_id).toBe(20);
      expect(mockNotifications.create).toHaveBeenCalledTimes(2);
      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({ user_id: 10, type: 'SUCCESS' }),
      );
      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({ user_id: 20, type: 'SUCCESS' }),
      );

      await expect(service.update(1, { status: 'CUSTOM_HOLD' }, { id: 99, groupId: 99 }))
        .rejects.toMatchObject({ status: 400 });
    });
  });

  it('checks project access including inferred projects and validates the final milestone pair', async () => {
    const service = await createService();
    const actor = { id: 10 };
    projects.assertProjectAccess.mockRejectedValueOnce(new NotFoundException());
    await expect(service.create({ title: 'Demo', project_id: 4 }, actor)).rejects.toMatchObject({ status: 403 });
    projects.milestoneProjectId.mockResolvedValue(5);
    await expect(service.create({ title: 'Demo', project_id: 4, milestone_id: 8 }, actor))
      .rejects.toMatchObject({ status: 400 });
    const task = await service.create({ title: 'Demo', milestone_id: 8 }, actor);
    expect(task.project_id).toBe(5);
    expect(projects.assertProjectAccess).toHaveBeenCalledWith(5, actor);
    await expect(service.update(task.id, { project_id: 6 }, actor)).rejects.toMatchObject({ status: 400 });
    projects.hasTaskDocuments.mockResolvedValueOnce(true);
    await expect(service.remove(task.id, actor)).rejects.toMatchObject({ status: 409 });
  });

  it('restricts cost writes, rejects reversed dates and resets reminders only on date changes', async () => {
    const service = await createService();
    mockPermCache.canViewCostPrice = jest.fn().mockResolvedValue(false);
    const actor = { id: 10 };
    const task = await service.create({ title: 'Demo', start_date: '2026-02-02', is_reminded: true,
      estimated_cost: 100, cost_note: 'Demo' }, actor);
    expect(task.is_reminded).toBeUndefined();
    expect(task.estimated_cost).toBeUndefined();
    expect(task.cost_note).toBeUndefined();
    await expect(service.update(task.id, { due_date: '2026-02-01' }, actor)).rejects.toMatchObject({ status: 400 });
    const result = await service.update(task.id, { due_date: '2026-02-03', actual_cost: 5 }, { id: 4, groupId: 99 });
    expect(result).toMatchObject({ is_reminded: false, actual_cost: 5 });
  });

  it('allows the service to decide writes but removes costs and nested budgets from responses', () => {
    const meta = Reflect.getMetadata(COST_VISIBLE_METADATA, TasksController);
    const options = { canViewCost: false, costKeys: meta.keys, redactCostFields: meta.redactCostFields };
    const payload = { estimated_cost: 1, actual_cost: 2, cost_note: 'Demo', project: { id: 5, budget: 3 } };
    sanitizeWritePayload(payload, options);
    expect(payload.actual_cost).toBe(2);
    expect(stripCostFields([payload], options)).toEqual([{ project: { id: 5 } }]);
  });

  it('rechecks project and milestone when changing assignment or milestone', async () => {
    const service = await createService();
    tasks.push({ id: 1, creator_id: 10, project_id: 5, milestone_id: 6 });
    projects.milestoneProjectId.mockResolvedValue(5);
    for (const fields of [{ assignee_id: 10 }, { milestone_id: 7 }]) {
      projects.assertProjectAccess.mockRejectedValueOnce(new NotFoundException());
      await expect(service.update(1, fields, { id: 10 })).rejects.toMatchObject({ status: 403 });
    }
    projects.milestoneProjectId.mockResolvedValueOnce(9);
    await expect(service.update(1, { assignee_id: 10 }, { id: 10 })).rejects.toMatchObject({ status: 400 });
    expect(mockTaskRepo.update).not.toHaveBeenCalled();
  });

  it('rejects forbidden-only edits and validates dates, priority and assignees', async () => {
    const service = await createService();
    tasks.push({ id: 1, creator_id: 10, assignee_id: 20 });
    await expect(service.update(1, { due_date: '2026-01-01' }, { id: 20 })).rejects.toMatchObject({ status: 403 });
    await expect(service.update(1, { title: 'Demo', description: 'OK' }, { id: 20 }))
      .resolves.toMatchObject({ description: 'OK' });
    expect(tasks[0].title).toBeUndefined();
    mockTaskRepo.manager.getRepository = () => ({ countBy: async () => 0 });
    for (const patch of [{ priority: 'X' }, { due_date: 'bad' }, { assignee_id: 1.5 }, { assignee_id: 8 }]) {
      await expect(service.update(1, patch, { id: 10 })).rejects.toMatchObject({ status: 400 });
    }
  });

  it('limits delete permission to accessible projects and handles FK races', async () => {
    const service = await createService();
    tasks.push({ id: 1, creator_id: 10, project_id: 5 }, { id: 2, creator_id: 10 });
    mockPermCache.hasAny.mockImplementation((_, [perm]) => perm.action === 'delete');
    const actor = { id: 20, groupId: 3 };
    projects.assertProjectAccess.mockClear();
    await service.remove(2, actor);
    expect(projects.assertProjectAccess).not.toHaveBeenCalled();
    projects.assertProjectAccess.mockRejectedValueOnce(new NotFoundException());
    await expect(service.remove(1, actor)).rejects.toMatchObject({ status: 404 });
    expect(mockTaskRepo.delete).toHaveBeenCalledTimes(1); // chỉ task cá nhân 2
    mockTaskRepo.delete.mockRejectedValueOnce({ code: '23503' });
    await expect(service.remove(1, actor)).rejects.toMatchObject({ status: 409 });
  });

  it('does not let update-only users delete tasks they did not create', async () => {
    const service = await createService();
    tasks.push({ id: 1, creator_id: 10, project_id: 5 }, { id: 2, creator_id: 10 });
    mockPermCache.hasAny.mockImplementation((_, [perm]) => perm.action === 'update');
    const actor = { id: 20, groupId: 3 };
    await expect(service.remove(1, actor)).rejects.toMatchObject({ status: 403 });
    await expect(service.remove(2, actor)).rejects.toMatchObject({ status: 403 });
    expect(mockTaskRepo.delete).not.toHaveBeenCalled();
  });

  it.each([2, 99])('redacts mismatched and orphaned milestones for group %i', async (groupId) => {
    const service = await createService();
    const milestone = { id: 6, title: 'M', project_id: 5, description: 'Demo' };
    tasks.push(...[7, null, 5].map((project_id, id) => ({ id: id + 1, project_id, milestone })));
    const [other, orphan, matching] = await service.findAll({}, { id: 20, groupId });
    expect(other.milestone).toEqual({ id: 6, title: 'M' });
    expect(orphan.milestone).toEqual({ id: 6, title: 'M' });
    expect(matching.milestone).toEqual(milestone);
  });

  it.each([1, 50])('checks %i distinct projects in one batch and preserves mixed visibility', async count => {
    const service = await createService();
    const actor = { id: 20, groupId: 3 };
    const ids = Array.from({ length: count }, (_, i) => i + 1);
    for (const id of [...ids, 1]) {
      tasks.push({ project_id: id, project: { id, title: 'Demo', status: 'ACTIVE', budget: 1 } });
    }
    projects.accessibleProjectIds.mockResolvedValueOnce(new Set([1]));
    const rows = await service.findAll({}, actor);
    expect(projects.accessibleProjectIds).toHaveBeenCalledTimes(1);
    expect(projects.accessibleProjectIds).toHaveBeenCalledWith(ids, actor);
    expect(rows.map(row => row.project.budget)).toEqual([...ids, 1].map(id => id === 1 ? 1 : undefined));
  });

  it('redacts nested project/milestone for users without project access and checks the source project', async () => {
    const service = await createService();
    const row = () => ({ id: 1, creator_id: 20, project_id: 5, milestone_id: 6,
      project: { id: 5, title: 'P', description: 'secret-desc', status: 'ACTIVE' },
      milestone: { id: 6, project_id: 5, title: 'M', description: 'secret-desc' } });
    tasks.push(row());
    projects.accessibleProjectIds.mockResolvedValueOnce(new Set());
    const [out] = await service.findAll({}, { id: 20, groupId: 3 });
    expect(out.project).toEqual({ id: 5, title: 'P', status: 'ACTIVE' });
    expect(out.milestone).toEqual({ id: 6, title: 'M' });
    tasks[0] = row();
    const [full] = await service.findAll({}, { id: 20, groupId: 3 });
    expect((full.project as any).description).toBe('secret-desc');
    // gỡ liên kết dự án nguồn khi không còn quyền
    tasks[0] = row();
    projects.assertProjectAccess.mockRejectedValueOnce(new NotFoundException());
    await expect(service.update(1, { project_id: null, milestone_id: null }, { id: 20, groupId: 3 }))
      .rejects.toMatchObject({ status: 403 });
    expect(mockTaskRepo.update).not.toHaveBeenCalled();
  });

  it('skips reminders on closed projects', async () => {
    const service = await createService();
    for (const status of ['CANCELLED', 'ARCHIVED', 'COMPLETED']) {
      tasks.push({ id: tasks.length + 1, project: { status }, assignee: { id: 4 }, is_reminded: false });
    }
    await service.checkDeadlines();
    expect(mockTaskRepo.update).not.toHaveBeenCalled();
    expect(mockNotifications.create).not.toHaveBeenCalled();
  });

  describe('remove', () => {
    it('enforces creator or PROJECTS:delete permission and blocks assignee from deleting', async () => {
      const service = await createService();
      await expect(service.remove(404, { id: 1 })).rejects.toThrow(NotFoundException);

      tasks.push({ id: 1, title: 'Task A', creator_id: 10, assignee_id: 20 });
      await expect(service.remove(1, { id: 20, groupId: 1 })).rejects.toThrow(ForbiddenException);

      await service.remove(1, { id: 10, groupId: 1 });
      expect(tasks).toHaveLength(0);

      tasks.push({ id: 2, title: 'Task B', creator_id: 10, assignee_id: 20 });
      await service.remove(2, { id: 99, groupId: 99 });
      expect(tasks).toHaveLength(0);
    });
  });

  describe('startTimer, stopTimer, getTaskLogs', () => {
    it('validates NotFound and Forbidden across timer and log methods', async () => {
      const service = await createService();
      await expect(service.startTimer(999, 10)).rejects.toThrow(NotFoundException);
      await expect(service.stopTimer(999, 10)).rejects.toThrow(NotFoundException);
      await expect(service.getTaskLogs(999, 10)).rejects.toThrow(NotFoundException);

      tasks.push({ id: 1, title: 'Timer Task', creator_id: 10, assignee_id: 20 });
      await expect(service.startTimer(1, { id: 30, groupId: 1 })).rejects.toThrow(ForbiddenException);
      await expect(service.stopTimer(1, { id: 30, groupId: 1 })).rejects.toThrow(ForbiddenException);
      await expect(service.getTaskLogs(1, { id: 30, groupId: 2 })).rejects.toThrow(ForbiddenException);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(expect.stringContaining('project_members'), { userId: 30 });
      expect(mockTimeLogRepo.find).not.toHaveBeenCalled();
    });

    it('starts idempotently, stops running timer with duration, and lists logs', async () => {
      const service = await createService();
      tasks.push({ id: 1, title: 'Timer Task', creator_id: 10, assignee_id: 20 });

      expect(await service.stopTimer(1, 20)).toBeNull();

      const started = await service.startTimer(1, 20);
      expect(started.user_id).toBe(20);

      // Starting again returns existing running log without creating duplicate
      const startedAgain = await service.startTimer(1, { id: 20 });
      expect(startedAgain.id).toBe(started.id);
      expect(timeLogs).toHaveLength(1);

      // Set start_time 120s in past to assert duration calculation
      timeLogs[0].start_time = new Date(Date.now() - 120_000);
      const stopped = await service.stopTimer(1, 20, 'Hoan thanh test');
      expect(stopped?.duration_seconds).toBeGreaterThanOrEqual(119);
      expect(stopped?.description).toBe('Hoan thanh test');

      mockQueryBuilder.getExists.mockResolvedValue(true);
      const logs = await service.getTaskLogs(1, { id: 10, groupId: 1 });
      expect(logs).toHaveLength(1);
    });

    it('denies an assignee of another task in the same project without PROJECTS:view', async () => {
      const service = await createService();
      tasks.push({ id: 1, assignee_id: 30, project_id: 55 }, { id: 2, assignee_id: 20, project_id: 55 });
      projects.assertProjectAccess.mockClear().mockResolvedValue(undefined);
      await expect(service.getTaskLogs(2, { id: 30, groupId: 3 })).rejects.toThrow(ForbiddenException);
      expect(projects.assertProjectAccess).not.toHaveBeenCalled();
      expect(mockTimeLogRepo.find).not.toHaveBeenCalled();
    });

    it('propagates unexpected project access errors', async () => {
      const service = await createService();
      tasks.push({ id: 2, project_id: 55 });
      const error = new Error('Database unavailable');
      projects.assertProjectAccess.mockRejectedValueOnce(error);
      await expect(service.getTaskLogs(2, { id: 77, groupId: 2 })).rejects.toBe(error);
    });

    it('allows project creator with PROJECTS:view and project access, denies outsiders and preserves 404', async () => {
      const service = await createService();
      projects.assertProjectAccess.mockClear();
      tasks.push({ id: 2, title: 'Project Task', creator_id: 10, assignee_id: 20, project_id: 55 });
      const timer = { user_id: 20, start_time: new Date(), end_time: null };
      const profile = { id: 20, full_name: 'Demo 20', username: 'demo20' };
      timeLogs.push({ id: 1, task_id: 2, ...timer, user: { ...profile, email: 'demo20@example.com' } });

      // Outside scopeRead (mockQueryBuilder.getExists = false), but has project access (e.g. project creator)
      const projectCreator = { id: 77, groupId: 2 };
      projects.assertProjectAccess.mockResolvedValueOnce(undefined);
      const logs = await service.getTaskLogs(2, projectCreator);
      expect(projects.assertProjectAccess).toHaveBeenCalledWith(55, projectCreator);
      expect(mockPermCache.hasAny).toHaveBeenCalledWith(2, [{ module: 'PROJECTS', action: 'view' }]);
      expect(logs).toEqual([{ id: 1, ...timer, duration_seconds: undefined, description: undefined, user: profile }]);
      expect(logs[0].user).not.toHaveProperty('email');

      // Outsider denied by assertProjectAccess (throws NotFoundException) -> 403 ForbiddenException
      mockTimeLogRepo.find.mockClear();
      const outsider = { id: 88, groupId: 2 };
      projects.assertProjectAccess.mockRejectedValueOnce(new NotFoundException('Project not found or access denied'));
      await expect(service.getTaskLogs(2, outsider)).rejects.toThrow(ForbiddenException);
      expect(projects.assertProjectAccess).toHaveBeenCalledWith(55, outsider);
      expect(mockTimeLogRepo.find).not.toHaveBeenCalled();

      // Missing task -> 404 NotFoundException
      await expect(service.getTaskLogs(999, projectCreator)).rejects.toThrow(NotFoundException);
    });
  });

  describe('getRunningTimers (service & controller)', () => {
    it('returns only active logs for the current user and excludes finished or other users logs', async () => {
      const service = await createService();
      const t1 = new Date('2026-12-26T08:00:00.000Z');
      const t2 = new Date('2026-12-26T09:00:00.000Z');
      timeLogs.push(
        { id: 1, task_id: 10, user_id: 20, start_time: t1, end_time: null, description: 'active mine' },
        { id: 2, task_id: 11, user_id: 20, start_time: t2, end_time: new Date('2026-12-26T09:30:00.000Z') },
        { id: 3, task_id: 12, user_id: 21, start_time: t2, end_time: null },
      );

      const running = await service.getRunningTimers({ id: 20 });

      expect(mockTimeLogRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { user_id: 20, end_time: expect.anything() },
          select: { task_id: true, start_time: true },
        }),
      );
      expect(running).toEqual([{ task_id: 10, start_time: t1 }]);
      expect(running[0]).not.toHaveProperty('user_id');
      expect(running[0]).not.toHaveProperty('description');

      mockTimeLogRepo.find.mockClear();
      expect(await service.getRunningTimers({ id: 0 })).toEqual([]);
      expect(await service.getRunningTimers(undefined)).toEqual([]);
      expect(mockTimeLogRepo.find).not.toHaveBeenCalled();
    });

    it('exposes GET /tasks/timers/running with AUTH tier before :id routes and delegates req.user', async () => {
      const service = await createService();
      const spy = jest.spyOn(service, 'getRunningTimers').mockResolvedValue([{ task_id: 10, start_time: new Date('2026-12-26T08:00:00.000Z') }]);
      const controller = new TasksController(service);

      const result = await controller.getRunningTimers({ user: { id: 20 } });
      expect(spy).toHaveBeenCalledWith({ id: 20 });
      expect(result).toHaveLength(1);

      const rbac = Reflect.getMetadata(RBAC_KEY, TasksController.prototype.getRunningTimers);
      expect(rbac).toEqual({ tier: 'AUTH' });
      const routePath = Reflect.getMetadata(PATH_METADATA, TasksController.prototype.getRunningTimers);
      expect(routePath).toBe('timers/running');

      const methodNames = Object.getOwnPropertyNames(TasksController.prototype);
      expect(methodNames.indexOf('getRunningTimers')).toBeLessThan(methodNames.indexOf('update'));
      expect(methodNames.indexOf('getRunningTimers')).toBeLessThan(methodNames.indexOf('getLogs'));
    });

    it('getMyRunningTimer returns only active timer of current user (or null) in one query', async () => {
      const service = await createService();
      const t1 = new Date('2026-12-26T08:00:00.000Z');
      const t2 = new Date('2026-12-26T09:00:00.000Z');
      timeLogs.push(
        { id: 1, task_id: 10, user_id: 21, start_time: t2, end_time: null, description: 'other user' },
        { id: 2, task_id: 11, user_id: 20, start_time: t2, end_time: new Date('2026-12-26T09:30:00.000Z') },
        { id: 3, task_id: 12, user_id: 20, start_time: t1, end_time: null, description: 'active mine' },
      );

      const mine = await service.getMyRunningTimer({ id: 20 });
      expect(mockTimeLogRepo.findOne).toHaveBeenCalledTimes(1);
      expect(mockTimeLogRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { user_id: 20, end_time: expect.anything() },
          select: { id: true, task_id: true, user_id: true, start_time: true },
        }),
      );
      expect(mine).toEqual({ id: 3, task_id: 12, start_time: t1 });
      expect(mine).not.toHaveProperty('user_id');
      expect(mine).not.toHaveProperty('description');

      expect(await service.getMyRunningTimer({ id: 99 })).toBeNull();

      mockTimeLogRepo.findOne.mockClear();
      expect(await service.getMyRunningTimer({ id: 0 })).toBeNull();
      expect(await service.getMyRunningTimer(undefined)).toBeNull();
      expect(mockTimeLogRepo.findOne).not.toHaveBeenCalled();
    });

    it('exposes GET /tasks/my-running-timer with AUTH tier before :id routes and delegates req.user', async () => {
      const service = await createService();
      const spy = jest.spyOn(service, 'getMyRunningTimer').mockResolvedValue({
        id: 3,
        task_id: 12,
        start_time: new Date('2026-12-26T08:00:00.000Z'),
      });
      const controller = new TasksController(service);

      const result = await controller.getMyRunningTimer({ user: { id: 20 } });
      expect(spy).toHaveBeenCalledWith({ id: 20 });
      expect(result).toMatchObject({ id: 3, task_id: 12 });

      const rbac = Reflect.getMetadata(RBAC_KEY, TasksController.prototype.getMyRunningTimer);
      expect(rbac).toEqual({ tier: 'AUTH' });
      const routePath = Reflect.getMetadata(PATH_METADATA, TasksController.prototype.getMyRunningTimer);
      expect(routePath).toBe('my-running-timer');

      const methodNames = Object.getOwnPropertyNames(TasksController.prototype);
      const idx = methodNames.indexOf('getMyRunningTimer');
      expect(idx).toBeGreaterThan(-1);
      expect(idx).toBeLessThan(methodNames.indexOf('update'));
      expect(idx).toBeLessThan(methodNames.indexOf('remove'));
      expect(idx).toBeLessThan(methodNames.indexOf('startTimer'));
      expect(idx).toBeLessThan(methodNames.indexOf('stopTimer'));
      expect(idx).toBeLessThan(methodNames.indexOf('getLogs'));
    });
  });

  describe('optimistic locking (version)', () => {
    it('updates and increments version when body version matches DB version', async () => {
      const service = await createService();
      tasks.push({ id: 1, title: 'Viec Demo 01', creator_id: 10, assignee_id: 20, status: TaskStatus.TODO, version: 1 });

      const updated = await service.update(1, { title: 'Viec Demo 01 - Da sua', version: 1 }, { id: 10 });

      expect(mockTaskRepo.update).toHaveBeenCalledWith(
        { id: 1, version: 1 },
        { title: 'Viec Demo 01 - Da sua' },
      );
      expect(updated?.version).toBe(2);
      expect(updated?.title).toBe('Viec Demo 01 - Da sua');
    });

    it('throws ConflictException (409) when version mismatches DB version', async () => {
      const service = await createService();
      tasks.push({ id: 1, title: 'Viec Demo 01', creator_id: 10, assignee_id: 20, status: TaskStatus.TODO, version: 2 });

      await expect(
        service.update(1, { title: 'Ghi de cu', version: 1 }, { id: 10 }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.update(1, { title: 'Ghi de cu', version: 1 }, { id: 10 }),
      ).rejects.toMatchObject({
        status: 409,
        message: 'Việc này vừa được người khác sửa. Tải lại để xem bản mới nhất.',
      });
      expect(mockTaskRepo.update).not.toHaveBeenCalled();
    });

    it('throws ConflictException (409) when concurrent update changes version before UPDATE', async () => {
      const service = await createService();
      tasks.push({ id: 1, title: 'Viec Demo 01', creator_id: 10, assignee_id: 20, status: TaskStatus.TODO, version: 1 });
      mockTaskRepo.update.mockResolvedValueOnce({ affected: 0 });

      await expect(
        service.update(1, { status: TaskStatus.IN_PROGRESS, version: 1 }, { id: 20, groupId: 1 }),
      ).rejects.toMatchObject({
        status: 409,
        message: 'Việc này vừa được người khác sửa. Tải lại để xem bản mới nhất.',
      });
    });

    it('keeps legacy behavior when version is omitted and validates invalid version input', async () => {
      const service = await createService();
      tasks.push({ id: 1, title: 'Viec Demo 01', creator_id: 10, assignee_id: 20, status: TaskStatus.TODO, version: 3 });

      const updated = await service.update(1, { title: 'Sua khong gui version' }, { id: 10 });
      expect(mockTaskRepo.update).toHaveBeenCalledWith(1, { title: 'Sua khong gui version' });
      expect(updated?.version).toBe(4);

      await expect(service.update(1, { title: 'X', version: 'abc' }, { id: 10 })).rejects.toThrow(BadRequestException);
      await expect(service.update(1, { title: 'X', version: 1.5 }, { id: 10 })).rejects.toThrow(BadRequestException);
    });

  });

  describe('checkDeadlines cron', () => {
    it('notifies assigned due tasks using default tenant when no registry is provided', async () => {
      const service = await createService();
      tasks.push(
        { id: 1, title: 'Deadline Task', assignee: { id: 20 }, is_reminded: false },
        { id: 2, title: 'Unassigned Task', assignee: null, is_reminded: false },
      );

      await service.checkDeadlines();

      expect(mockNotifications.create).toHaveBeenCalledTimes(1);
      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 20,
          type: 'WARNING',
        }),
      );
      expect(mockTaskRepo.update).toHaveBeenCalledTimes(1);
      expect(mockTaskRepo.update).toHaveBeenCalledWith({ id: 1, is_reminded: false }, { is_reminded: true });
    });

    it('creates one notification when concurrent runs find the same task', async () => {
      const service = await createService();
      tasks.push({ id: 1, title: 'Deadline Task', assignee: { id: 20 }, is_reminded: false });
      mockTaskRepo.update.mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 0 });

      await Promise.all([service.checkDeadlines(), service.checkDeadlines()]);

      expect(mockTaskRepo.update).toHaveBeenCalledTimes(2);
      expect(mockNotifications.create).toHaveBeenCalledTimes(1);
    });

    it('resets the failed task and continues reminding other tasks', async () => {
      const service = await createService();
      tasks.push(
        { id: 1, title: 'Deadline Task', assignee: { id: 20 }, is_reminded: false },
        { id: 2, title: 'Next Task', assignee: { id: 20 }, is_reminded: false },
      );
      mockNotifications.create.mockRejectedValueOnce(new Error('Notification failed'));

      await service.checkDeadlines();

      expect(mockTaskRepo.update).toHaveBeenNthCalledWith(2, 1, { is_reminded: false });
      expect(tasks[0].is_reminded).toBe(false);
      expect(tasks[1].is_reminded).toBe(true);
      expect(mockNotifications.create).toHaveBeenCalledTimes(2);
    });

    it('skips a previously reminded task even if a stale query returns it', async () => {
      const service = await createService();
      const task = { id: 1, title: 'Deadline Task', assignee: { id: 20 }, is_reminded: true };
      tasks.push(task);
      mockTaskRepo.find.mockResolvedValueOnce([{ ...task, is_reminded: false }]);

      await service.checkDeadlines();

      expect(mockTaskRepo.update).toHaveBeenCalledWith({ id: 1, is_reminded: false }, { is_reminded: true });
      expect(mockNotifications.create).not.toHaveBeenCalled();
    });

    it('iterates tenants from TenantRegistry and isolates errors per tenant', async () => {
      const seenTenants: string[] = [];
      const mockRegistry = {
        list: jest.fn(async () => [
          { tenantId: 'tenant_a', schema: 'tenant_a' },
          { tenantId: 'tenant_b', schema: 'tenant_b' },
        ]),
      };
      mockTaskRepo.find
        .mockImplementationOnce(async () => {
          seenTenants.push(TenantContext.current().tenantId);
          throw new Error('DB error in tenant_a');
        })
        .mockImplementationOnce(async () => {
          seenTenants.push(TenantContext.current().tenantId);
          return [{ id: 5, title: 'Task Tenant B', assignee: { id: 50 }, is_reminded: false }];
        });
      mockTaskRepo.update.mockResolvedValueOnce({ affected: 1 });

      const service = await createService({ withTenantRegistry: mockRegistry });
      await expect(service.checkDeadlines()).resolves.toBeUndefined();

      expect(seenTenants).toEqual(['tenant_a', 'tenant_b']);
      expect(mockNotifications.create).toHaveBeenCalledTimes(1);
      expect(mockTaskRepo.update).toHaveBeenCalledWith({ id: 5, is_reminded: false }, { is_reminded: true });
    });
  });
});
