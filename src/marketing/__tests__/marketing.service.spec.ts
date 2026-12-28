import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { MarketingController } from '../marketing.controller';
import { In, Not } from 'typeorm';
import { MarketingService } from '../marketing.service';
import { MarketingCampaign, CampaignStatus, CampaignType } from '../entities/marketing-campaign.entity';
import { CustomerSegment, SegmentType } from '../entities/customer-segment.entity';
import { AutomationWorkflow, TriggerType, WorkflowStatus } from '../entities/automation-workflow.entity';
import { Customer } from '../../customers/customer.entity';
import { SalesOrder } from '../../sales/sales-order.entity';

describe('MarketingService (Unit Tests / TEST-COV5)', () => {
  let service: MarketingService;
  let campaigns: any[];
  let segments: any[];
  let workflows: any[];
  let customers: any[];
  let nextId: number;
  let mockCampaignRepo: any;
  let mockSegmentRepo: any;
  let mockWorkflowRepo: any;
  let mockCustomerRepo: any;
  let mockSalesOrderRepo: any;
  let mockCustomerQb: any;

  function makeRepo(getList: () => any[], setList: (next: any[]) => void) {
    return {
      find: jest.fn(async () => [...getList()]),
      findOne: jest.fn(async ({ where }: any) => {
        const found = getList().find((item) => item.id === where?.id);
        return found ? { ...found } : null;
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => {
        const list = getList();
        const saved = { ...entity, id: entity.id || nextId++ };
        setList([...list, saved]);
        return saved;
      }),
      update: jest.fn(async (id: number, partial: any) => {
        const list = getList();
        const idx = list.findIndex((item) => item.id === id);
        if (idx >= 0) {
          list[idx] = { ...list[idx], ...partial };
        }
        return { affected: idx >= 0 ? 1 : 0 };
      }),
      delete: jest.fn(async (id: number) => {
        setList(getList().filter((item) => item.id !== id));
        return { affected: 1 };
      }),
      count: jest.fn(async (opts?: any) => {
        const list = getList();
        if (opts?.where?.status !== undefined) {
          return list.filter((item) => item.status === opts.where.status).length;
        }
        return list.length;
      }),
    };
  }

  beforeEach(async () => {
    campaigns = [];
    segments = [];
    workflows = [];
    customers = [];
    nextId = 1;

    mockCampaignRepo = makeRepo(
      () => campaigns,
      (next) => {
        campaigns = next;
      },
    );
    mockSegmentRepo = makeRepo(
      () => segments,
      (next) => {
        segments = next;
      },
    );
    mockWorkflowRepo = makeRepo(
      () => workflows,
      (next) => {
        workflows = next;
      },
    );

    mockCustomerQb = {
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => [...customers]),
    };

    mockCustomerRepo = {
      createQueryBuilder: jest.fn(() => mockCustomerQb),
      find: jest.fn(async () => [...customers]),
    };

    mockSalesOrderRepo = {};

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MarketingService,
        { provide: getRepositoryToken(MarketingCampaign), useValue: mockCampaignRepo },
        { provide: getRepositoryToken(CustomerSegment), useValue: mockSegmentRepo },
        { provide: getRepositoryToken(AutomationWorkflow), useValue: mockWorkflowRepo },
        { provide: getRepositoryToken(Customer), useValue: mockCustomerRepo },
        { provide: getRepositoryToken(SalesOrder), useValue: mockSalesOrderRepo },
      ],
    }).compile();

    service = module.get<MarketingService>(MarketingService);
  });

  it('keeps running and scheduled campaigns, then fills the cap with recent history', async () => {
    const controller = new MarketingController(service);
    const open = [CampaignStatus.RUNNING, CampaignStatus.SCHEDULED];
    const live = open.map((status, id) => ({ id, status, created_at: new Date(0) }));
    mockCampaignRepo.find.mockResolvedValueOnce(live);
    const recent = Array.from({ length: 498 }, (_, i) => ({ id: i + 2, created_at: new Date(i + 1) }));
    mockCampaignRepo.findAndCount = jest.fn().mockResolvedValue([recent, 600]);
    const page = await controller.getAllCampaigns('1');
    expect(mockCampaignRepo.find).toHaveBeenCalledWith({ where: { status: In(open) }, relations: ['created_by'] });
    expect(mockCampaignRepo.findAndCount).toHaveBeenCalledWith({
      where: { status: Not(In(open)) }, relations: ['created_by'], take: 498,
      order: { created_at: 'DESC', id: 'DESC' },
    });
    expect(page).toEqual({ items: [...recent.reverse(), live[1], live[0]], limit: 500, total: 602, truncated: true });
    await expect(controller.getAllCampaigns()).resolves.toEqual([]);
    expect(mockCampaignRepo.find).toHaveBeenLastCalledWith({ relations: ['created_by'], order: { created_at: 'DESC' } });
  });

  it('caps segments only for the list, keeping the legacy selector response', async () => {
    const controller = new MarketingController(service);
    const items = Array.from({ length: 500 }, (_, id) => ({ id }));
    mockSegmentRepo.findAndCount = jest.fn().mockResolvedValue([items, 501]);
    await expect(controller.getAllSegments('1')).resolves.toEqual({ items, limit: 500, total: 501, truncated: true });
    expect(mockSegmentRepo.findAndCount).toHaveBeenCalledWith({ order: { created_at: 'DESC', id: 'DESC' }, take: 500 });
    await expect(controller.getAllSegments()).resolves.toEqual(segments);
    expect(mockSegmentRepo.find).toHaveBeenCalledWith({ order: { created_at: 'DESC' } });
  });

  describe('Campaigns CRUD & status transitions', () => {
    it('creates, finds, updates, and deletes campaigns and throws NotFoundException when missing', async () => {
      await expect(service.findCampaignById(404)).rejects.toThrow(NotFoundException);

      const created = await service.createCampaign({
        name: 'Chien dich Test 01',
        type: CampaignType.EMAIL,
        status: CampaignStatus.DRAFT,
      });
      expect(await service.findAllCampaigns()).toHaveLength(1);
      expect((await service.findCampaignById(created.id)).name).toBe('Chien dich Test 01');

      const updated = await service.updateCampaign(created.id, { name: 'Chien dich Test 01 - Updated' });
      expect(updated.name).toBe('Chien dich Test 01 - Updated');

      await service.deleteCampaign(created.id);
      expect(campaigns).toHaveLength(0);
    });

    it('sets started_at on RUNNING, completed_at on COMPLETED, and skips timestamps on other statuses', async () => {
      const c = await service.createCampaign({
        name: 'Chien dich Status Test',
        type: CampaignType.SMS,
        status: CampaignStatus.DRAFT,
      });

      const paused = await service.updateCampaignStatus(c.id, CampaignStatus.PAUSED);
      expect(paused.status).toBe(CampaignStatus.PAUSED);
      expect(paused.started_at).toBeUndefined();
      expect(paused.completed_at).toBeUndefined();

      const running = await service.updateCampaignStatus(c.id, CampaignStatus.RUNNING);
      expect(running.status).toBe(CampaignStatus.RUNNING);
      expect(running.started_at).toBeInstanceOf(Date);

      const completed = await service.updateCampaignStatus(c.id, CampaignStatus.COMPLETED);
      expect(completed.status).toBe(CampaignStatus.COMPLETED);
      expect(completed.completed_at).toBeInstanceOf(Date);

      await expect(service.updateCampaignStatus(999, CampaignStatus.RUNNING)).rejects.toThrow(NotFoundException);
    });
  });

  describe('Segments CRUD & calculation', () => {
    it('creates STATIC segment without recalculating and returns stored customer_ids (or empty)', async () => {
      await expect(service.findSegmentById(404)).rejects.toThrow(NotFoundException);

      const segStatic = await service.createSegment({
        name: 'Nhom tinh Test 01',
        type: SegmentType.STATIC,
        customer_ids: [10, 20],
        criteria: {},
      });
      expect(mockCustomerRepo.createQueryBuilder).not.toHaveBeenCalled();
      expect(await service.calculateSegmentCustomers(segStatic.id)).toEqual([10, 20]);

      customers = [{ id: 10, name: 'Khach hang Test 01' }, { id: 20, name: 'Khach hang Test 02' }];
      const staticCustomers = await service.getSegmentCustomers(segStatic.id);
      expect(mockCustomerRepo.find).toHaveBeenCalledWith({ where: { id: In([10, 20]) } });
      expect(staticCustomers).toHaveLength(2);

      // Static segment with null customer_ids returns []
      const emptyStatic = await service.createSegment({
        name: 'Nhom tinh rong',
        type: SegmentType.STATIC,
        customer_ids: null as any,
        criteria: {},
      });
      expect(await service.calculateSegmentCustomers(emptyStatic.id)).toEqual([]);
      expect(await service.findAllSegments()).toHaveLength(2);
      await service.updateSegment(emptyStatic.id, { name: 'Nhom tinh rong 2' });
      expect((await service.findSegmentById(emptyStatic.id)).name).toBe('Nhom tinh rong 2');
      await service.deleteSegment(emptyStatic.id);
    });

    it('calculates DYNAMIC segment with RFM/attribute filters and handles empty match', async () => {
      customers = [{ id: 101 }, { id: 102 }];
      const dynSeg = await service.createSegment({
        name: 'Nhom dong VIP Test',
        type: SegmentType.DYNAMIC,
        criteria: {
          rfm: { recency_days: { max: 30 } },
          attributes: { type: ['VIP'], lead_status: ['CONVERTED'] },
        },
      });

      expect(mockCustomerQb.andWhere).toHaveBeenCalledWith(
        "c.created_at > NOW() - INTERVAL '30 days'",
      );
      expect(mockCustomerQb.andWhere).toHaveBeenCalledWith('c.type IN (:...types)', {
        types: ['VIP'],
      });
      expect(mockCustomerQb.andWhere).toHaveBeenCalledWith('c.lead_status IN (:...statuses)', {
        statuses: ['CONVERTED'],
      });
      expect(dynSeg.customer_count).toBe(2);
      expect(dynSeg.last_calculated_at).toBeInstanceOf(Date);

      const fetched = await service.getSegmentCustomers(dynSeg.id);
      expect(mockCustomerRepo.find).toHaveBeenCalledWith({ where: { id: In([101, 102]) } });
      expect(fetched).toHaveLength(2);

      // Empty dynamic segment does not call customerRepo.find
      mockCustomerRepo.find.mockClear();
      customers = [];
      const emptyResult = await service.getSegmentCustomers(dynSeg.id);
      expect(emptyResult).toEqual([]);
      expect(mockCustomerRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('Workflows & getDashboardStats', () => {
    it('manages workflows CRUD and status transitions', async () => {
      await expect(service.findWorkflowById(404)).rejects.toThrow(NotFoundException);

      const wf = await service.createWorkflow({
        name: 'Workflow Test 01',
        trigger_type: TriggerType.NEW_CUSTOMER,
        status: WorkflowStatus.DRAFT,
      });
      expect(await service.findAllWorkflows()).toHaveLength(1);

      const renamed = await service.updateWorkflow(wf.id, { name: 'Workflow Test 01B' });
      expect(renamed.name).toBe('Workflow Test 01B');

      const activated = await service.updateWorkflowStatus(wf.id, WorkflowStatus.ACTIVE);
      expect(activated.status).toBe(WorkflowStatus.ACTIVE);

      await service.deleteWorkflow(wf.id);
      expect(workflows).toHaveLength(0);
    });

    it('returns zeroed and populated dashboard stats', async () => {
      expect(await service.getDashboardStats()).toEqual({
        total_campaigns: 0,
        active_campaigns: 0,
        total_segments: 0,
        total_workflows: 0,
        active_workflows: 0,
      });

      await service.createCampaign({ name: 'C1', type: CampaignType.EMAIL, status: CampaignStatus.RUNNING });
      await service.createCampaign({ name: 'C2', type: CampaignType.SMS, status: CampaignStatus.DRAFT });
      await service.createSegment({ name: 'S1', type: SegmentType.STATIC, criteria: {} });
      await service.createWorkflow({ name: 'W1', trigger_type: TriggerType.MANUAL, status: WorkflowStatus.ACTIVE });
      await service.createWorkflow({ name: 'W2', trigger_type: TriggerType.MANUAL, status: WorkflowStatus.PAUSED });

      expect(await service.getDashboardStats()).toEqual({
        total_campaigns: 2,
        active_campaigns: 1,
        total_segments: 1,
        total_workflows: 2,
        active_workflows: 1,
      });
    });
  });
});
