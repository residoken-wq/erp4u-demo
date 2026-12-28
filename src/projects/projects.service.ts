import { deleteWithConflict, validateDates, validateUsers } from './project-validation';
import { Injectable, BadRequestException, ConflictException, NotFoundException, Inject, forwardRef, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, FindManyOptions, Repository, In, Not, SelectQueryBuilder } from 'typeorm';
import { Project, ProjectStatus, ProjectType } from './entities/project.entity';
import { Milestone } from './entities/milestone.entity';
import { SalesOrder } from '../sales/sales-order.entity';
import { Task, TaskStatus, TaskPriority } from '../tasks/task.entity';
import { Transaction } from '../finance/transaction.entity';
import { PurchaseOrder } from '../purchasing/entities/purchase-order.entity';
import { SystemConfig } from '../system/system-config.entity';
import { DEFAULT_SO_PROJECT_TEMPLATE } from '../system/system.service';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { assertPermission, hasPermission } from '../auth/rbac-assert.helper';

const projectFields = ['title', 'description', 'status', 'start_date', 'end_date', 'manager_id', 'budget'];
const milestoneFields = ['title', 'description', 'start_date', 'due_date', 'status', 'department', 'sort_order', 'owner_id', 'is_active'];

function pickFields(data: any, fields: string[], creating = false) {
    if ((creating || data.title !== undefined) && (typeof data.title !== 'string' || !data.title.trim())) {
        throw new BadRequestException('Tiêu đề không được để trống');
    }
    return Object.fromEntries(fields.filter(key => data[key] !== undefined).map(key => [key, data[key]]));
}

@Injectable()
export class ProjectsService {
    constructor(
        @InjectRepository(Project) private repo: Repository<Project>,
        @InjectRepository(Milestone) private milestoneRepo: Repository<Milestone>,
        @InjectRepository(SalesOrder) private soRepo: Repository<SalesOrder>,
        @InjectRepository(Task) private taskRepo: Repository<Task>,
        @InjectRepository(Transaction) private transRepo: Repository<Transaction>,
        @InjectRepository(PurchaseOrder) private poRepo: Repository<PurchaseOrder>,
        @InjectRepository(SystemConfig) private configRepo: Repository<SystemConfig>,
        @Optional()
        @Inject(forwardRef(() => PermissionCacheService))
        private readonly permCacheService?: PermissionCacheService,
    ) { }

    private async canViewAllProjects(user: any): Promise<boolean> {
        if (!user) return false;
        return hasPermission(user, this.permCacheService, 'PROJECTS', 'update');
    }

    async findAll(user: any, lite = false) {
        const options: FindManyOptions<Project> = lite ? {
            select: { id: true, title: true, status: true },
            order: { created_at: 'DESC' },
        } : {
            relations: ['manager', 'members', 'sales_order', 'sales_order.customer', 'tasks'],
            select: {
                tasks: {
                    id: true, status: true, assignee_id: true, due_date: true,
                    milestone_id: true, estimated_cost: true, actual_cost: true, updated_at: true,
                },
            },
            order: { created_at: 'DESC' },
        };

        if (await this.canViewAllProjects(user)) {
            return this.repo.find(options);
        }

        const userId = Number(user?.id);
        if (!Number.isInteger(userId) || userId < -2147483648 || userId > 2147483647) {
            return [];
        }

        // Keep access predicates separate from the joins that populate the response.
        const query = this.repo.createQueryBuilder('project').setFindOptions(options);
        return this.scopeProjects(query, userId).getMany();
    }

    private scopeProjects<T extends Project | Task>(query: SelectQueryBuilder<T>, userId: number, alias = 'project') {
        const membership = query.subQuery().select('1').from(Project, 'member_project')
            .innerJoin('member_project.members', 'member')
            .where(`member_project.id = ${alias}.id AND member.id = :userId`);
        const assignment = query.subQuery().select('1').from(Task, 'assigned_task')
            .where(`assigned_task.project_id = ${alias}.id AND assigned_task.assignee_id = :userId`);
        const salesOwnership = query.subQuery().select('1').from(SalesOrder, 'owned_order')
            .where(`owned_order.id = ${alias}.sales_order_id AND owned_order.assigned_to_id = :userId`);

        return query.andWhere(
            `(${alias}.created_by_id = :userId OR ${alias}.manager_id = :userId
                OR EXISTS ${membership.getQuery()} OR EXISTS ${assignment.getQuery()}
                OR EXISTS ${salesOwnership.getQuery()})`,
            { userId },
        );
    }

    async accessibleProjectIds(ids: number[], user: any): Promise<Set<number>> {
        if (!ids.length) return new Set();
        const query = this.repo.createQueryBuilder('project')
            .select('project.id')
            .where('project.id = ANY(:ids)', { ids });
        if (!await this.canViewAllProjects(user)) {
            const uid = Number(user?.id ?? user?.userId);
            if (!Number.isInteger(uid) || uid <= 0 || uid > 2147483647) return new Set();
            this.scopeProjects(query, uid);
        }
        return new Set((await query.getMany()).map(project => project.id));
    }

    async findOne(id: number, user?: any, manager?: EntityManager) {
        const projects = manager?.getRepository(Project) ?? this.repo;
        if (user) await this.assertProjectAccess(id, user, manager);
        const project = await projects.findOne({
            where: { id },
            relations: ['manager', 'milestones', 'milestones.owner', 'milestones.tasks', 'milestones.tasks.assignee',
                'members', 'tasks', 'tasks.assignee',
                'sales_order', 'sales_order.customer', 'sales_order.items']
        });
        if (!project) throw new NotFoundException('Project not found');

        // Sort milestones by sort_order
        if (project.milestones) {
            project.milestones.sort((a, b) => a.sort_order - b.sort_order);
        }

        return project;
    }

    async assertProjectAccess(id: number, user: any, manager?: EntityManager) {
        const repo = manager?.getRepository(Project) ?? this.repo;
        if (await this.canViewAllProjects(user)) {
            if (await repo.findOne({ where: { id }, select: { id: true } })) return;
            throw new NotFoundException('Project not found');
        }
        const project = await repo.findOne({
            where: { id },
            relations: ['members', 'tasks', 'sales_order'],
            select: {
                id: true, created_by_id: true, manager_id: true,
                members: { id: true }, tasks: { id: true, assignee_id: true },
                sales_order: { id: true, assigned_to_id: true },
            },
        });
        const uid = Number(user?.id ?? user?.userId);
        if (project && Number.isInteger(uid) && uid > 0 && (
            project.created_by_id === uid || project.manager_id === uid ||
            project.members?.some(m => m.id === uid) || project.tasks?.some(t => t.assignee_id === uid) ||
            project.sales_order?.assigned_to_id === uid
        )) return;
        throw new NotFoundException('Project not found or access denied');
    }

    async milestoneProjectId(id: number) {
        const ms = await this.milestoneRepo.findOne({ where: { id } });
        if (!ms) throw new BadRequestException('Mốc không tồn tại');
        return ms.project_id;
    }

    async hasTaskDocuments(task_id: number) {
        return await this.transRepo.existsBy({ task_id }) || this.poRepo.existsBy({ task_id });
    }

    private async projectData(data: any, user: any, creating = false) {
        const fields = pickFields(data, projectFields, creating);
        validateDates(fields);
        if ('status' in fields && !Object.values(ProjectStatus).includes(fields.status)) {
            throw new BadRequestException('Trạng thái dự án không hợp lệ');
        }
        if ('budget' in fields && !await this.canViewAllProjects(user)
            && !await this.permCacheService?.canViewCostPrice(user, ['PROJECTS', 'FINANCE'])) {
            delete fields.budget;
        }
        if (fields.manager_id != null) {
            [fields.manager_id] = await validateUsers(this.repo.manager, [fields.manager_id]);
        }
        return fields;
    }

    private async setMembers(project: Project, ids: unknown) {
        if (ids === undefined) return;
        if (!Array.isArray(ids)) throw new BadRequestException('Thành viên không hợp lệ');
        const members = await validateUsers(this.repo.manager, ids);
        project.members = members.map(id => ({ id })) as Project['members'];
    }

    async create(data: any, user?: any) {
        const fields = await this.projectData(data, user, true);
        if (data.project_type === ProjectType.GENERAL) fields.project_type = ProjectType.GENERAL;
        if (user?.id) fields.created_by_id = Number(user.id);
        const project = this.repo.create(fields);
        await this.setMembers(project, data.member_ids);
        return this.repo.save(project);
    }

    async update(id: number, data: any, user?: any) {
        await this.assertProjectAccess(id, user);
        const project = await this.repo.findOne({ where: { id } });
        if (!project) throw new NotFoundException('Project not found');
        await this.setMembers(project, data.member_ids);
        Object.assign(project, await this.projectData(data, user));
        await this.repo.save(project);
        return this.findOne(id);
    }

    async remove(id: number, user: any) {
        await assertPermission(user, this.permCacheService, 'PROJECTS', 'delete');
        if (!await this.canViewAllProjects(user)) await this.assertProjectAccess(id, user);
        const where = { project_id: id };
        if (await this.taskRepo.existsBy(where) || await this.transRepo.existsBy(where) || await this.poRepo.existsBy(where)) {
            throw new ConflictException('Dự án đã có công việc hoặc chứng từ — hãy chuyển sang Lưu trữ hoặc Huỷ');
        }
        return deleteWithConflict(this.repo.delete(id));
    }

    // ============================
    // SO PROJECT: Auto-create
    // ============================
    async createFromSO(salesOrderId: number, user: any) {
        const { project } = await this.ensureSOProject(salesOrderId);
        return this.findOne(project.id, user);
    }

    async createSOProject(salesOrderId: number, manager?: EntityManager) {
        const { project, created } = await this.ensureSOProject(salesOrderId, manager);
        if (!created) return project;
        return this.findOne(project.id, undefined, manager);
    }

    private async ensureSOProject(salesOrderId: number, manager?: EntityManager) {
        const projects = manager?.getRepository(Project) ?? this.repo;
        const orders = manager?.getRepository(SalesOrder) ?? this.soRepo;
        const configs = manager?.getRepository(SystemConfig) ?? this.configRepo;
        const milestones = manager?.getRepository(Milestone) ?? this.milestoneRepo;
        const tasks = manager?.getRepository(Task) ?? this.taskRepo;

        // Check if project already exists for this SO
        const existing = await projects.findOne({ where: { sales_order_id: salesOrderId } });
        if (existing) return { project: existing, created: false };

        const so = await orders.findOne({
            where: { id: salesOrderId },
            relations: ['customer', 'items']
        });
        if (!so) throw new NotFoundException('Sales Order not found');

        // Calculate total from SO
        let subtotal = 0;
        so.items?.forEach(item => {
            subtotal += Number(item.quantity || 0) * Number(item.unit_price || 0);
        });

        const project = projects.create({
            title: `[${so.order_code}] ${so.customer?.name || 'Đơn hàng'}`,
            description: `Dự án đơn hàng ${so.order_code} - Khách hàng: ${so.customer?.name || ''}`,
            project_type: ProjectType.SO_PROJECT,
            sales_order_id: salesOrderId,
            status: ProjectStatus.ACTIVE,
            manager_id: so.assigned_to_id || null,
            budget: Number(so.total_amount) || subtotal,
            start_date: new Date(),
        });

        const savedProject = await projects.save(project);

        // Fetch template from SystemConfig
        const config = await configs.findOne({ where: { key: 'SO_PROJECT_TEMPLATE' } });
        let templateMilestones = DEFAULT_SO_PROJECT_TEMPLATE;
        if (config && config.value) {
            try {
                templateMilestones = JSON.parse(config.value);
            } catch (e) {
                console.error('Failed to parse SO_PROJECT_TEMPLATE', e);
            }
        }

        // Create milestones + default tasks from template
        for (const tmpl of templateMilestones) {
            const ms = milestones.create({
                project_id: savedProject.id,
                title: tmpl.title,
                department: tmpl.department,
                sort_order: tmpl.sort_order,
                status: 'PLANNING',
                is_active: true,
            });
            const savedMs = await milestones.save(ms);

            // Create default tasks for this milestone
            for (const taskTitle of tmpl.tasks) {
                await tasks.save(tasks.create({
                    title: taskTitle,
                    project_id: savedProject.id,
                    milestone_id: savedMs.id,
                    department: tmpl.department,
                    status: TaskStatus.TODO,
                    priority: TaskPriority.MEDIUM,
                    reference_code: so.order_code,
                    reference_type: 'SALES',
                }));
            }
        }

        return { project: savedProject, created: true };
    }

    // Cancel project when SO is cancelled
    async cancelSOProject(salesOrderId: number, manager?: EntityManager) {
        const projects = manager?.getRepository(Project) ?? this.repo;
        const project = await projects.findOne({ where: { sales_order_id: salesOrderId } });
        if (project) {
            project.status = ProjectStatus.CANCELLED;
            await projects.save(project);
            await (manager?.getRepository(Task) ?? this.taskRepo).update(
                { project_id: project.id, status: Not(TaskStatus.DONE) }, { is_reminded: true },
            );
        }
    }

    // ============================
    // COST SUMMARY
    // ============================
    async getCostSummary(projectId: number, user: any) {
        await this.assertProjectAccess(projectId, user);
        const project = await this.repo.findOne({
            where: { id: projectId },
            relations: ['milestones', 'sales_order']
        });
        if (!project) throw new NotFoundException('Project not found');

        // Get all tasks for project
        const tasks = await this.taskRepo.find({ where: { project_id: projectId }, relations: ['assignee'] });

        // Get Transactions directly mapped to project
        const transactions = await this.transRepo.find({
            where: { project_id: projectId, status: 'COMPLETED' }
        });

        // Get POs mapped to project
        const pos = await this.poRepo.find({
            where: { project_id: projectId }
        });

        // Get Transactions linked to POs
        const poCodes = pos.map(p => p.po_code).filter(c => !!c);
        let poTransactions: Transaction[] = [];
        if (poCodes.length > 0) {
            poTransactions = await this.transRepo.find({
                where: { reference_code: In(poCodes), status: 'COMPLETED' } // PO payments
            });
        }

        // Apply dynamic actual_cost for tasks based on Transactions & POs
        for (const t of tasks) {
            let taskTransCost = 0;
            // 1. Direct transactions mapped to this task (only EXPENSE counts as cost, or we just sum amount if it's EXPENSE)
            const directTrans = transactions.filter(tr => tr.task_id === t.id && tr.type === 'EXPENSE');
            taskTransCost += directTrans.reduce((s, tr) => s + Number(tr.amount || 0), 0);

            // 2. Transactions mapped to a PO that is mapped to this task
            const taskPOs = pos.filter(p => p.task_id === t.id);
            const taskPOCodes = taskPOs.map(p => p.po_code);
            const poTrans = poTransactions.filter(tr => taskPOCodes.includes(tr.reference_code) && tr.type === 'EXPENSE');
            taskTransCost += poTrans.reduce((s, tr) => s + Number(tr.amount || 0), 0);

            // Update dynamically
            t.actual_cost = Number(t.actual_cost || 0) + taskTransCost;
        }

        // Project Root level explicit costs (Not tied to a specific task)
        const unassignedTrans = transactions.filter(tr => !tr.task_id && tr.type === 'EXPENSE');
        const rootTransCost = unassignedTrans.reduce((s, tr) => s + Number(tr.amount || 0), 0);
        
        const rootPOs = pos.filter(p => !p.task_id);
        const rootPOCodes = rootPOs.map(p => p.po_code);
        const rootPOTrans = poTransactions.filter(tr => rootPOCodes.includes(tr.reference_code) && tr.type === 'EXPENSE');
        const rootPOTransCost = rootPOTrans.reduce((s, tr) => s + Number(tr.amount || 0), 0);
        
        const extraRootActualCost = rootTransCost + rootPOTransCost;

        // Group by milestone
        const milestones = await this.milestoneRepo.find({ where: { project_id: projectId }, order: { sort_order: 'ASC' } });
        const byMilestone = milestones.map(ms => {
            const msTasks = tasks.filter(t => t.milestone_id === ms.id);
            return {
                milestone_id: ms.id,
                milestone_title: ms.title,
                department: ms.department,
                is_active: ms.is_active,
                task_count: msTasks.length,
                done_count: msTasks.filter(t => t.status === 'DONE').length,
                estimated_cost: msTasks.reduce((sum, t) => sum + Number(t.estimated_cost || 0), 0),
                actual_cost: msTasks.reduce((sum, t) => sum + Number(t.actual_cost || 0), 0),
            };
        });

        // Unassigned tasks (no milestone)
        const unassignedTasks = tasks.filter(t => !t.milestone_id);

        const totalEstimated = tasks.reduce((sum, t) => sum + Number(t.estimated_cost || 0), 0);
        const totalActual = tasks.reduce((sum, t) => sum + Number(t.actual_cost || 0), 0) + extraRootActualCost;

        return {
            project_id: projectId,
            project_type: project.project_type,
            budget: Number(project.budget) || 0,
            so_revenue: project.sales_order ? Number(project.sales_order.total_amount) || 0 : 0,
            total_estimated_cost: totalEstimated,
            total_actual_cost: totalActual,
            profit: project.sales_order ? (Number(project.sales_order.total_amount) || 0) - totalActual : null,
            by_milestone: byMilestone,
            unassigned_cost: {
                estimated: unassignedTasks.reduce((sum, t) => sum + Number(t.estimated_cost || 0), 0),
                actual: unassignedTasks.reduce((sum, t) => sum + Number(t.actual_cost || 0), 0) + extraRootActualCost,
            },
            total_tasks: tasks.length,
            done_tasks: tasks.filter(t => t.status === 'DONE').length,
        };
    }

    // Milestones
    private async milestoneData(data: any, creating = false, previousStatus?: string) {
        const patch = pickFields(data, milestoneFields, creating);
        validateDates(patch);
        if (patch.owner_id != null) [patch.owner_id] = await validateUsers(this.repo.manager, [patch.owner_id]);
        if ('status' in patch && patch.status !== previousStatus && !['PLANNING', 'ACTIVE', 'COMPLETED', 'ON_HOLD', 'CANCELLED'].includes(patch.status)) {
            throw new BadRequestException('Trạng thái mốc không hợp lệ');
        }
        return patch;
    }

    async addMilestone(projectId: number, data: any, user: any) {
        await this.assertProjectAccess(projectId, user);
        const ms = this.milestoneRepo.create({ ...await this.milestoneData(data, true), project_id: projectId });
        await this.milestoneRepo.save(ms);
        return this.findOne(projectId);
    }

    async updateMilestone(id: number, data: any, user?: any) {
        const ms = await this.milestoneRepo.findOne({ where: { id } });
        if (!ms) throw new NotFoundException('Milestone not found');
        await this.assertProjectAccess(ms.project_id, user);
        const patch = await this.milestoneData(data, false, ms.status);
        if (Object.keys(patch).length) await this.milestoneRepo.update(id, patch);
        return this.findOne(ms.project_id);
    }

    async removeMilestone(id: number, user: any) {
        const ms = await this.milestoneRepo.findOne({ where: { id } });
        if (ms) {
            await this.assertProjectAccess(ms.project_id, user);
            const count = await this.taskRepo.countBy({ milestone_id: id });
            if (count) throw new ConflictException(`Mốc còn ${count} công việc — chuyển hoặc xoá công việc trước`);
            await deleteWithConflict(this.milestoneRepo.delete(id));
        }
        return { success: true };
    }
}
