import { ProjectsService } from '../../projects/projects.service';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { TasksService } from '../tasks.service';
import { Task } from '../task.entity';
import { TaskTimeLog } from '../task-time-log.entity';
import { NotificationsService } from '../../notifications/notifications.service';
import { PermissionCacheService } from '../../auth/permission-cache.service';

describe('TasksService (TEST-COV24 edge & error branches)', () => {
  let service: TasksService;
  const projects = {
    hasTaskDocuments: jest.fn().mockResolvedValue(false),
    assertProjectAccess: jest.fn(),
    milestoneProjectId: jest.fn(),
  };
  let mockTaskRepo: any;
  let mockTimeLogRepo: any;
  let mockNotifications: any;
  let mockPermCache: any;

  beforeEach(async () => {
    mockTaskRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 101, ...d })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    };
    mockTimeLogRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 201, ...d })),
    };
    mockNotifications = {
      create: jest.fn().mockResolvedValue({ id: 1 }),
    };
    mockPermCache = {
      getUserPermissions: jest.fn().mockResolvedValue(new Set()),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TasksService,
        { provide: ProjectsService, useValue: projects },
      { provide: getRepositoryToken(Task), useValue: mockTaskRepo },
        { provide: getRepositoryToken(TaskTimeLog), useValue: mockTimeLogRepo },
        { provide: NotificationsService, useValue: mockNotifications },
        { provide: PermissionCacheService, useValue: mockPermCache },
      ],
    }).compile();

    service = module.get<TasksService>(TasksService);
  });

  it('logs reset error when notification fails and resetting is_reminded also rejects', async () => {
    mockTaskRepo.find.mockResolvedValue([
      {
        id: 55,
        title: 'Công việc Demo 01',
        assignee: { id: 9 },
      },
    ]);
    mockTaskRepo.update
      .mockResolvedValueOnce({ affected: 1 })
      .mockRejectedValueOnce(new Error('Reset DB failure'));
    mockNotifications.create.mockRejectedValueOnce(new Error('Notify failure'));

    await expect(service.checkDeadlines()).resolves.toBeUndefined();
    expect(mockTaskRepo.update).toHaveBeenCalledTimes(2);
  });

  it('skips deadline notification when task has no assignee', async () => {
    mockTaskRepo.find.mockResolvedValue([
      {
        id: 56,
        title: 'Công việc Demo 02',
        assignee: null,
      },
    ]);

    await service.checkDeadlines();
    expect(mockTaskRepo.update).not.toHaveBeenCalled();
    expect(mockNotifications.create).not.toHaveBeenCalled();
  });

  it('strips disallowed fields on create and skips notification when self-assigned or no user', async () => {
    await service.create(
      {
        title: 'Khách hàng Test 01 - Kiểm tra',
        assignee_id: 7,
        ignored_extra: 'should-not-pass',
      },
      { id: 7 },
    );
    expect(mockTaskRepo.create).toHaveBeenCalledWith({
      title: 'Khách hàng Test 01 - Kiểm tra',
      assignee_id: 7,
      creator_id: 7,
    });
    expect(mockNotifications.create).not.toHaveBeenCalled();

    await service.create({ title: 'Công việc hệ thống' });
    expect(mockTaskRepo.create).toHaveBeenLastCalledWith({
      title: 'Công việc hệ thống',
    });
  });

  it('uses raw status fallback when updating to an unmapped status and handles missing remove target', async () => {
    mockTaskRepo.findOne
      .mockResolvedValueOnce({
        id: 12,
        title: 'Công việc Demo',
        status: 'TODO',
        creator_id: 3,
        assignee_id: 4,
      })
      .mockResolvedValueOnce({
        id: 12,
        title: 'Công việc Demo',
        status: 'ON_HOLD',
        creator_id: 3,
        assignee_id: 4,
      });

    await service.update(12, { status: 'ON_HOLD', assignee_id: 3 }, { id: 3 });
    expect(mockNotifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('ON_HOLD'),
      }),
    );

    mockTaskRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.remove(999, { id: 3 })).rejects.toThrow(NotFoundException);
  });

  it('supports numeric user id for timer and returns null when stopping without running timer', async () => {
    mockTaskRepo.findOne.mockResolvedValue({
      id: 20,
      creator_id: 8,
      assignee_id: 8,
    });
    mockTimeLogRepo.findOne.mockResolvedValueOnce(null);

    const started = await service.startTimer(20, 8);
    expect(started.user_id).toBe(8);

    mockTimeLogRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.stopTimer(20, 8, 'Ghi chú Demo')).resolves.toBeNull();
  });

  it('allows getTaskLogs without user argument and blocks unauthorized user', async () => {
    mockTaskRepo.findOne.mockResolvedValue({
      id: 30,
      creator_id: 1,
      assignee_id: 2,
    });
    mockTimeLogRepo.find.mockResolvedValue([{ id: 1, task_id: 30 }]);

    await expect(service.getTaskLogs(30)).resolves.toEqual([{ id: 1, task_id: 30 }]);
    await expect(service.getTaskLogs(30, { id: 99 })).rejects.toThrow(ForbiddenException);
  });
});
