import { deleteWithConflict, validateDates, validateUsers } from '../projects/project-validation';
import { ProjectsService } from '../projects/projects.service';
import {
    Injectable,
    Logger,
    Optional,
    Inject,
    NotFoundException,
    ForbiddenException,
    BadRequestException,
    ConflictException,
    forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder, LessThan, IsNull, Not } from 'typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Task, TaskPriority, TaskStatus } from './task.entity';
import { TaskTimeLog } from './task-time-log.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../common/tenancy/tenant-registry.interface';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { hasPermission } from '../auth/rbac-assert.helper';

export const ALLOWED_TASK_FIELDS = [
    'title',
    'description',
    'status',
    'priority',
    'start_date',
    'due_date',
    'reference_code',
    'reference_type',
    'project_id',
    'milestone_id',
    'estimated_hours',
    'estimated_cost',
    'actual_cost',
    'cost_note',
    'department',
    'assignee_id',
];

export const TASK_VERSION_CONFLICT_MESSAGE =
    'Việc này vừa được người khác sửa. Tải lại để xem bản mới nhất.';

@Injectable()
export class TasksService {
    private readonly logger = new Logger(TasksService.name);

    constructor(
        @InjectRepository(Task) private taskRepo: Repository<Task>,
        private readonly notificationsService: NotificationsService,
        @InjectRepository(TaskTimeLog) private timeLogRepo: Repository<TaskTimeLog>,
        private readonly projects: ProjectsService,
        @Optional()
        @Inject(TENANT_REGISTRY)
        private readonly tenantRegistry?: TenantRegistry,
        @Optional()
        @Inject(forwardRef(() => PermissionCacheService))
        private readonly permCacheService?: PermissionCacheService,
    ) { }

    private async canUpdateAllTasks(user: any): Promise<boolean> {
        return hasPermission(user, this.permCacheService, 'PROJECTS', 'update');
    }

    private async scopeRead(query: SelectQueryBuilder<Task>, user: any) {
        if (await this.canUpdateAllTasks(user)) return;
        const userId = Number(user?.id ?? user?.userId);
        if (!Number.isInteger(userId) || userId <= 0 || userId > 2147483647) {
            query.andWhere('1=0');
            return;
        }
        query.andWhere(`(task.creator_id = :userId OR task.assignee_id = :userId
            OR project.manager_id = :userId OR EXISTS (
                SELECT 1 FROM project_members pm
                WHERE pm."projectsId" = task.project_id AND pm."usersId" = :userId
            ))`, { userId });
    }

    async findAll(
        filters?: {
            assignee_id?: number; status_not?: string; limit?: number;
            project_id?: number; status?: string; q?: string; mine?: string | number;
        },
        user?: any,
    ) {
        const query = this.taskRepo.createQueryBuilder('task')
            .leftJoinAndSelect('task.assignee', 'assignee')
            .leftJoinAndSelect('task.creator', 'creator')
            .leftJoinAndSelect('task.project', 'project')
            .leftJoinAndSelect('task.milestone', 'milestone')
            .orderBy('task.created_at', 'DESC');

        await this.scopeRead(query, user);
        const userId = Number(user?.id ?? user?.userId ?? 0);

        if (filters?.project_id !== undefined) {
            query.andWhere('task.project_id = :projectId', { projectId: this.linkId(filters.project_id) });
        }
        if (filters?.status) query.andWhere('task.status = :status', { status: filters.status });
        if (filters?.q?.trim()) query.andWhere('task.title ILIKE :q', { q: '%' + filters.q.trim() + '%' });
        if (String(filters?.mine) === '1') {
            query.andWhere('task.assignee_id = :userId', { userId });
        }

        if (filters?.assignee_id) {
            query.andWhere('(task.assignee_id = :assignee_id OR task.creator_id = :assignee_id)', { assignee_id: filters.assignee_id });
        }
        if (filters?.status_not) {
            query.andWhere('task.status != :status_not', { status_not: filters.status_not });
        }
        if (filters?.limit) {
            query.take(filters.limit);
        }

        return this.redactLinks(await query.getMany(), user);
    }

    /** Người xem không có quyền truy cập dự án chỉ thấy {id, title(, status)} của dự án/mốc lồng. */
    private async redactLinks<T extends Task | null | undefined>(rows: T[], user: any): Promise<T[]> {
        const canUpdateAll = await this.canUpdateAllTasks(user);
        const ids = new Set<number>();
        if (!canUpdateAll) {
            for (const task of rows) {
                if (task?.project_id != null && (task.project || task.milestone)) ids.add(task.project_id);
            }
        }
        // As with individual access checks, hide details if the lookup fails.
        const allowed = ids.size
            ? await this.projects.accessibleProjectIds([...ids], user).catch(() => new Set<number>())
            : new Set<number>();
        for (const task of rows) {
            if (!task) continue;
            const pid = task.project_id;
            if (!task.project && !task.milestone) continue;
            const canSeeProject = pid != null && (canUpdateAll || allowed.has(pid));
            const t = task as any;
            if (t.project && !canSeeProject) t.project = { id: t.project.id, title: t.project.title, status: t.project.status };
            if (t.milestone && (!canSeeProject || t.milestone.project_id !== pid)) {
                t.milestone = { id: t.milestone.id, title: t.milestone.title };
            }
        }
        return rows;
    }

    private linkId(value: unknown) {
        const id = Number(value);
        if (!['number', 'string'].includes(typeof value) || !Number.isInteger(id) || id <= 0 || id > 2147483647) {
            throw new BadRequestException('Mã dự án hoặc mốc không hợp lệ');
        }
        return id;
    }

    private async taskFields(data: any, user: any, old?: Task, restricted = false) {
        const fields = restricted ? ['status', 'description'] : ALLOWED_TASK_FIELDS;
        const patch = Object.fromEntries(fields.filter(key => data[key] !== undefined).map(key => [key, data[key]]));
        if ('status' in patch && !Object.values(TaskStatus).includes(patch.status)) {
            throw new BadRequestException('Trạng thái công việc không hợp lệ');
        }
        if (restricted) {
            if (!Object.keys(patch).length) throw new ForbiddenException('Người được giao chỉ được sửa trạng thái hoặc mô tả');
            return patch;
        }
        if ('priority' in patch && !Object.values(TaskPriority).includes(patch.priority)) {
            throw new BadRequestException('Độ ưu tiên không hợp lệ');
        }
        validateDates(patch);
        if (patch.assignee_id != null) [patch.assignee_id] = await validateUsers(this.taskRepo.manager, [patch.assignee_id]);
        if ((!old || 'title' in patch) && (typeof patch.title !== 'string' || !patch.title.trim())) {
            throw new BadRequestException('Tiêu đề không được để trống');
        }

        const costs = ['estimated_cost', 'actual_cost', 'cost_note'];
        if (costs.some(key => key in patch) && !await this.canUpdateAllTasks(user)
            && !await this.permCacheService?.canViewCostPrice(user, ['PROJECTS', 'FINANCE'])) {
            for (const key of costs) delete patch[key];
        }

        const start = 'start_date' in patch ? patch.start_date : old?.start_date;
        const due = 'due_date' in patch ? patch.due_date : old?.due_date;
        if (start != null && due != null && new Date(due) < new Date(start)) {
            throw new BadRequestException('Hạn hoàn thành phải từ ngày bắt đầu trở đi');
        }
        if (old && 'due_date' in patch && (due == null ? null : +new Date(due)) !==
            (old.due_date == null ? null : +new Date(old.due_date))) {
            patch.is_reminded = false;
        }

        if (patch.project_id != null) patch.project_id = this.linkId(patch.project_id);
        if (patch.milestone_id != null) patch.milestone_id = this.linkId(patch.milestone_id);
        const milestone = 'milestone_id' in patch ? patch.milestone_id : old?.milestone_id;
        let project = 'project_id' in patch ? patch.project_id : old?.project_id;
        const changed = project !== old?.project_id || milestone !== old?.milestone_id
            || ('assignee_id' in patch && patch.assignee_id !== old?.assignee_id);
        if (milestone != null && changed) {
            const parent = await this.projects.milestoneProjectId(milestone);
            if (project != null && project !== parent) throw new BadRequestException('Mốc không thuộc dự án');
            if (project == null) project = patch.project_id = parent;
        }
        const sources = [old?.project_id].filter(id => id != null && changed && id !== project) as number[];
        for (const source of sources) {
            try {
                await this.projects.assertProjectAccess(source, user);
            } catch (error) {
                if (error instanceof NotFoundException) throw new ForbiddenException('Không có quyền truy cập dự án');
                throw error;
            }
        }
        if (project != null && changed) {
            try {
                await this.projects.assertProjectAccess(project, user);
            } catch (error) {
                if (error instanceof NotFoundException) throw new ForbiddenException('Không có quyền truy cập dự án');
                throw error;
            }
        }
        return patch;
    }

    async create(data: any, user?: any) {
        const userId = Number(user?.id || user?.userId || 0);
        const sanitized = await this.taskFields(data, user);
        if (userId) {
            sanitized.creator_id = userId;
        }

        const newTask = this.taskRepo.create(sanitized);
        const task = await this.taskRepo.save(newTask) as unknown as Task;

        // Notify assignee when assigned
        if (task.assignee_id && task.assignee_id !== task.creator_id) {
            await this.notificationsService.create({
                title: 'Bạn được giao việc mới',
                message: `Công việc "${task.title}" đã được giao cho bạn.`,
                type: 'INFO',
                user_id: task.assignee_id,
                link: `/tasks?task=${task.id}&highlight=task-${task.id}`,
                is_read: false
            });
            this.logger.log(`Notified User ${task.assignee_id} about new Task ${task.id}`);
        }

        return task;
    }

    async update(id: number, data: any, user?: any) {
        let expectedVersion: number | undefined;
        if (data?.version !== undefined && data?.version !== null) {
            const raw = data.version;
            const parsed =
                typeof raw === 'boolean' || (typeof raw === 'string' && !raw.trim())
                    ? NaN
                    : Number(raw);
            if (!Number.isInteger(parsed) || parsed < 0) {
                throw new BadRequestException('Phiên bản công việc không hợp lệ');
            }
            expectedVersion = parsed;
        }

        const oldTask = await this.taskRepo.findOne({ where: { id }, relations: ['assignee', 'creator'] });
        if (!oldTask) {
            throw new NotFoundException('Không tìm thấy công việc');
        }

        const userId = Number(user?.id || user?.userId || 0);
        const canUpdateAll = await this.canUpdateAllTasks(user);
        const isCreator = oldTask.creator_id === userId;
        const isAssignee = oldTask.assignee_id === userId;

        if (!canUpdateAll && !isCreator && !isAssignee) {
            throw new ForbiddenException('Bạn chỉ có thể chỉnh sửa công việc do mình tạo hoặc được giao');
        }

        const sanitized = await this.taskFields(data, user, oldTask, !canUpdateAll && !isCreator);

        const oldStatus = oldTask?.status;
        const oldAssigneeId = oldTask?.assignee_id;

        if (expectedVersion !== undefined) {
            if (oldTask.version !== expectedVersion) {
                throw new ConflictException(TASK_VERSION_CONFLICT_MESSAGE);
            }
            if (Object.keys(sanitized).length) {
                const result = await this.taskRepo.update({ id, version: expectedVersion }, sanitized);
                if (!result?.affected) {
                    throw new ConflictException(TASK_VERSION_CONFLICT_MESSAGE);
                }
            }
        } else if (Object.keys(sanitized).length) {
            await this.taskRepo.update(id, sanitized);
        }
        const updatedTask = await this.taskRepo.findOne({ where: { id }, relations: ['assignee', 'creator', 'project', 'milestone'] });
        if (updatedTask) await this.redactLinks([updatedTask], user);

        // Notify if assignee changed
        if (sanitized.assignee_id && sanitized.assignee_id !== oldAssigneeId && sanitized.assignee_id !== updatedTask?.creator_id) {
            await this.notificationsService.create({
                title: 'Bạn được giao việc mới',
                message: `Công việc "${updatedTask?.title}" đã được giao cho bạn.`,
                type: 'INFO',
                user_id: sanitized.assignee_id,
                link: `/tasks?task=${id}&highlight=task-${id}`,
                is_read: false
            });
            this.logger.log(`Notified User ${sanitized.assignee_id} about reassigned Task ${id}`);
        }

        // Notify on status change
        if (sanitized.status && sanitized.status !== oldStatus) {
            const statusLabels: Record<string, string> = {
                TODO: 'Chờ xử lý',
                IN_PROGRESS: 'Đang thực hiện',
                REVIEW: 'Chờ duyệt',
                DONE: 'Hoàn thành'
            };
            const statusLabel = statusLabels[sanitized.status] || sanitized.status;

            // Notify creator (if different from who changed it)
            if (updatedTask?.creator_id && updatedTask.creator_id !== updatedTask.assignee_id) {
                await this.notificationsService.create({
                    title: 'Cập nhật trạng thái công việc',
                    message: `Công việc "${updatedTask.title}" đã chuyển sang: ${statusLabel}`,
                    type: sanitized.status === 'DONE' ? 'SUCCESS' : 'INFO',
                    user_id: updatedTask.creator_id,
                    link: `/tasks?task=${id}&highlight=task-${id}`,
                    is_read: false
                });
                this.logger.log(`Notified Creator ${updatedTask.creator_id} about Task ${id} status change`);
            }

            // Notify assignee (if different from who changed it and different from creator)
            if (updatedTask?.assignee_id && updatedTask.assignee_id !== updatedTask.creator_id) {
                await this.notificationsService.create({
                    title: 'Cập nhật trạng thái công việc',
                    message: `Công việc "${updatedTask.title}" đã chuyển sang: ${statusLabel}`,
                    type: sanitized.status === 'DONE' ? 'SUCCESS' : 'INFO',
                    user_id: updatedTask.assignee_id,
                    link: `/tasks?task=${id}&highlight=task-${id}`,
                    is_read: false
                });
                this.logger.log(`Notified Assignee ${updatedTask.assignee_id} about Task ${id} status change`);
            }
        }

        return updatedTask;
    }

    async remove(id: number, user?: any) {
        const oldTask = await this.taskRepo.findOne({ where: { id } });
        if (!oldTask) {
            throw new NotFoundException('Không tìm thấy công việc');
        }

        const userId = Number(user?.id || user?.userId || 0);
        if (oldTask.creator_id !== userId) {
            if (!await hasPermission(user, this.permCacheService, 'PROJECTS', 'delete')) {
                throw new ForbiddenException('Không có quyền xoá công việc này');
            }
            if (oldTask.project_id) await this.projects.assertProjectAccess(oldTask.project_id, user);
        }

        if (await this.projects.hasTaskDocuments(id)) {
            throw new ConflictException('Công việc đã có chứng từ — hãy chuyển hoặc xoá chứng từ trước');
        }
        return deleteWithConflict(this.taskRepo.delete(id));
    }

    // --- TASK TIMER ---
    async startTimer(taskId: number, user: any) {
        const task = await this.taskRepo.findOne({ where: { id: taskId } });
        if (!task) {
            throw new NotFoundException('Không tìm thấy công việc');
        }

        const userId = Number(user?.id || user?.userId || (typeof user === 'number' ? user : 0));
        const canUpdateAll = await this.canUpdateAllTasks(user);
        const isCreator = task.creator_id === userId;
        const isAssignee = task.assignee_id === userId;

        if (!canUpdateAll && !isCreator && !isAssignee) {
            throw new ForbiddenException('Bạn chỉ có thể bấm giờ cho công việc do mình tạo hoặc được giao');
        }

        // Check if there's already a running timer for this user on this task
        const running = await this.timeLogRepo.findOne({
            where: { task_id: taskId, user_id: userId, end_time: IsNull() }
        });

        if (running) return running; // Already running

        const log = this.timeLogRepo.create({
            task_id: taskId,
            user_id: userId,
            start_time: new Date()
        });
        return this.timeLogRepo.save(log);
    }

    async stopTimer(taskId: number, user: any, description?: string) {
        const task = await this.taskRepo.findOne({ where: { id: taskId } });
        if (!task) {
            throw new NotFoundException('Không tìm thấy công việc');
        }

        const userId = Number(user?.id || user?.userId || (typeof user === 'number' ? user : 0));
        const canUpdateAll = await this.canUpdateAllTasks(user);
        const isCreator = task.creator_id === userId;
        const isAssignee = task.assignee_id === userId;

        if (!canUpdateAll && !isCreator && !isAssignee) {
            throw new ForbiddenException('Bạn chỉ có thể dừng bấm giờ cho công việc do mình tạo hoặc được giao');
        }

        const running = await this.timeLogRepo.findOne({
            where: { task_id: taskId, user_id: userId, end_time: IsNull() }
        });

        if (!running) return null; // No running timer

        const now = new Date();
        running.end_time = now;
        running.duration_seconds = Math.floor((now.getTime() - running.start_time.getTime()) / 1000);
        if (description) running.description = description;

        return this.timeLogRepo.save(running);
    }

    async getRunningTimers(user: any) {
        const rawId = typeof user === 'number' ? user : (user?.id ?? user?.userId);
        const userId = Number(rawId);
        if (!Number.isInteger(userId) || userId <= 0 || userId > 2147483647) {
            return [];
        }
        const logs = await this.timeLogRepo.find({
            where: { user_id: userId, end_time: IsNull() },
            select: { task_id: true, start_time: true },
            order: { start_time: 'DESC' },
        });
        return logs
            .filter((l: any) => l.end_time == null && (l.user_id == null || Number(l.user_id) === userId))
            .map(({ task_id, start_time }) => ({ task_id, start_time }));
    }

    async getMyRunningTimer(user: any) {
        const rawId = typeof user === 'number' ? user : (user?.id ?? user?.userId);
        const userId = Number(rawId);
        if (!Number.isInteger(userId) || userId <= 0 || userId > 2147483647) {
            return null;
        }
        const log = await this.timeLogRepo.findOne({
            where: { user_id: userId, end_time: IsNull() },
            select: { id: true, task_id: true, user_id: true, start_time: true },
            order: { start_time: 'DESC' },
        });
        if (!log || log.end_time != null || (log.user_id != null && Number(log.user_id) !== userId)) {
            return null;
        }
        return { id: log.id, task_id: log.task_id, start_time: log.start_time };
    }

    async getTaskLogs(taskId: number, user?: any) {
        const query = this.taskRepo.createQueryBuilder('task')
            .leftJoin('task.project', 'project')
            .where('task.id = :taskId', { taskId });
        await this.scopeRead(query, user);
        if (!await query.getExists()) {
            const task = await this.taskRepo.findOne({ where: { id: taskId }, select: ['id', 'project_id'] });
            if (!task) throw new NotFoundException('Không tìm thấy công việc');
            const hasProjectAccess = task.project_id != null
                && await hasPermission(user, this.permCacheService, 'PROJECTS', 'view')
                && await this.projects.assertProjectAccess(task.project_id, user)
                .then(() => true, (err) => {
                    if (err instanceof NotFoundException || err instanceof ForbiddenException) return false;
                    throw err;
                });
            if (!hasProjectAccess) {
                throw new ForbiddenException('Bạn chỉ có thể xem nhật ký của công việc trong phạm vi của mình');
            }
        }

        const logs = await this.timeLogRepo.find({
            where: { task_id: taskId },
            select: {
                id: true, user_id: true, start_time: true, end_time: true,
                duration_seconds: true, description: true,
                user: { id: true, full_name: true, username: true },
            },
            relations: ['user'],
            order: { start_time: 'DESC' }
        });
        return logs.map(({ id, user_id, start_time, end_time, duration_seconds, description, user }) => ({
            id, user_id, start_time, end_time, duration_seconds, description,
            user: user && { id: user.id, full_name: user.full_name, username: user.username },
        }));
    }

    // --- CRON JOB: REMINDER TỰ ĐỘNG ---
    // Chạy mỗi phút để kiểm tra deadline
    @Cron(CronExpression.EVERY_MINUTE)
    async checkDeadlines() {
        const tenants = this.tenantRegistry
            ? await this.tenantRegistry.list()
            : [DEFAULT_TENANT_CONTEXT];

        for (const tenant of tenants) {
            await TenantContext.run(tenant, async () => {
                try {
                    // Tìm các task chưa xong, chưa nhắc, và deadline sắp đến (hoặc đã qua)
                    // Logic: Deadline < (Hiện tại + 30 phút)
                    const now = new Date();
                    const remindTime = new Date(now.getTime() + 30 * 60000); // 30 phút tới

                    const tasks = await this.taskRepo.find({
                        where: {
                            status: Not(TaskStatus.DONE),
                            is_reminded: false,
                            due_date: LessThan(remindTime)
                        },
                        relations: ['assignee', 'project']
                    });

                    for (const task of tasks) {
                        if (task.project && ['CANCELLED', 'ARCHIVED', 'COMPLETED'].includes(task.project.status)) continue;
                        if (task.assignee) {
                            const claim = await this.taskRepo.update(
                                { id: task.id, is_reminded: false },
                                { is_reminded: true },
                            );
                            if (!claim.affected) continue;

                            try {
                                await this.notificationsService.create({
                                    title: 'Nhắc nhở công việc',
                                    message: `Công việc "${task.title}" sắp đến hạn hoặc đã quá hạn!`,
                                    type: 'WARNING',
                                    user_id: task.assignee.id,
                                    link: `/tasks?task=${task.id}&highlight=task-${task.id}`,
                                    is_read: false
                                });
                            } catch (err: any) {
                                this.logger.error(`[tenant=${tenant.tenantId}] Reminder for Task ${task.id} failed: ${err?.message}`);
                                try {
                                    await this.taskRepo.update(task.id, { is_reminded: false });
                                } catch (resetErr: any) {
                                    this.logger.error(`[tenant=${tenant.tenantId}] Resetting reminder for Task ${task.id} failed: ${resetErr?.message}`);
                                }
                                continue;
                            }
                            this.logger.log(`[tenant=${tenant.tenantId}] Reminded User ${task.assignee.id} about Task ${task.id}`);
                        }
                    }
                } catch (err: any) {
                    this.logger.error(`[tenant=${tenant.tenantId}] checkDeadlines failed: ${err?.message}`);
                }
            });
        }
    }
}
