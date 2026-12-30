import { NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { GanttService } from '../gantt.service';
import { PfoStatus } from '../pfo.entity';

describe('GanttService', () => {
  let service: GanttService;
  let mockPlanRepo: any;
  let mockPoRepo: any;
  let mockWoRepo: any;
  let mockStepRepo: any;

  beforeEach(() => {
    mockPlanRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOneBy: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (p) => p),
    };
    mockPoRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockWoRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockStepRepo = {};

    service = new GanttService(mockPlanRepo, mockPoRepo, mockWoRepo, mockStepRepo);
  });

  describe('getGanttData', () => {
    it('returns empty array without querying POs when no active plans exist', async () => {
      mockPlanRepo.find.mockResolvedValue([]);

      const result = await service.getGanttData();

      expect(result).toEqual([]);
      expect(mockPlanRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: In([PfoStatus.DRAFT, PfoStatus.IN_PRODUCTION]) },
          order: { id: 'DESC' },
        }),
      );
      expect(mockPoRepo.find).not.toHaveBeenCalled();
    });

    it('queries singular relation sales_order without duplicate PfoStatus.DRAFT', async () => {
      await service.getGanttData();
      expect(mockPlanRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: In([PfoStatus.DRAFT, PfoStatus.IN_PRODUCTION]) },
          relations: expect.arrayContaining(['sales_order']),
        }),
      );
    });

    it('passes exact nested sales_order relations to planRepo.find', async () => {
      await service.getGanttData();
      expect(mockPlanRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          relations: [
            'sales_order',
            'sales_order.items',
            'sales_order.items.product',
            'sales_order.items.product.routings',
            'sales_order.items.product.routings.process',
          ],
        }),
      );
    });

    it('counts draft lines ordered via parent and partial deliveries only once', async () => {
      mockPlanRepo.find.mockResolvedValue([{ id: 1, mrp_data: [1,2,3,4].map(material_id => ({ material_id, net_requirement: 1 })) }]);
      mockPoRepo.find.mockResolvedValue(['DRAFT', 'PARTIAL_DELIVERED', 'CANCELLED', 'DRAFT'].map((status, i) => ({
        status, type: 'MATERIAL', pfo_id: 1, parent_po: { status: i === 3 ? 'DRAFT' : 'ORDERED' },
        items: [{ material_id: i + 1 }],
      })));
      expect((await service.getGanttData())[0].npl_status).toEqual({ total: 4, purchased: 2, status: 'PARTIAL' });
      expect(mockPoRepo.find.mock.calls[0][0].relations).toContain('parent_po');
    });

    it('computes FULL, PARTIAL, and NONE npl_status based on ordered MATERIAL POs', async () => {
      mockPlanRepo.find.mockResolvedValue([
        {
          id: 1,
          code: 'PFO-01',
          name: 'Kế hoạch Test 01',
          status: PfoStatus.IN_PRODUCTION,
          mrp_data: [
            { material_id: 10, net_requirement: 50 },
            { material_id: 11, net_requirement: 20 },
            { material_id: 12, net_requirement: 0 },
          ],
        },
        {
          id: 2,
          code: 'PFO-02',
          name: 'Kế hoạch Test 02',
          status: PfoStatus.DRAFT,
          mrp_data: [
            { material_id: 20, net_requirement: 10 },
            { material_id: 21, net_requirement: 5 },
          ],
        },
        {
          id: 3,
          code: 'PFO-03',
          name: 'Kế hoạch Test 03',
          status: PfoStatus.DRAFT,
          mrp_data: 'invalid-non-array',
        },
      ]);

      mockPoRepo.find.mockResolvedValue([
        { id: 101, pfo_id: 1, type: 'MATERIAL', status: 'ORDERED', items: [{ material_id: 10 }] },
        { id: 102, pfo_id: 1, type: 'MATERIAL', status: 'DELIVERED', items: [{ material_id: 11 }] },
        { id: 201, pfo_id: 2, type: 'MATERIAL', status: 'CONFIRMED', items: [{ material_id: 20 }] },
        { id: 202, pfo_id: 2, type: 'MATERIAL', status: 'DRAFT', items: [{ material_id: 21 }] },
        { id: 203, pfo_id: 2, type: 'OUTSOURCING', status: 'ORDERED', items: [{ material_id: 21 }] },
      ]);

      const result = await service.getGanttData();

      expect(result[0].npl_status).toEqual({ total: 2, purchased: 2, status: 'FULL' });
      expect(result[1].npl_status).toEqual({ total: 2, purchased: 1, status: 'PARTIAL' });
      expect(result[2].npl_status).toEqual({ total: 0, purchased: 0, status: 'NONE' });
    });

    it('generates OVERDUE and URGENT delivery warnings and ignores deliveries > 7 days away', async () => {
      const dayMs = 24 * 60 * 60 * 1000;
      const now = Date.now();
      const pastDate = new Date(now - 2 * dayMs).toISOString();
      const soonDate = new Date(now + 3 * dayMs).toISOString();
      const laterDate = new Date(now + 20 * dayMs).toISOString();

      mockPlanRepo.find.mockResolvedValue([
        {
          id: 10,
          code: 'PFO-10',
          status: PfoStatus.IN_PRODUCTION,
          sales_order: { order_code: 'SO-OVERDUE', delivery_date: pastDate, items: [] },
        },
        {
          id: 11,
          code: 'PFO-11',
          status: PfoStatus.IN_PRODUCTION,
          sales_order: { order_code: 'SO-URGENT', delivery_date: soonDate, items: [] },
        },
        {
          id: 12,
          code: 'PFO-12',
          status: PfoStatus.IN_PRODUCTION,
          sales_order: { order_code: 'SO-LATER', delivery_date: laterDate, items: [] },
        },
      ]);

      const result = await service.getGanttData();

      expect(result[0].delivery_warnings).toHaveLength(1);
      expect(result[0].delivery_warnings[0]).toMatchObject({
        order_code: 'SO-OVERDUE',
        level: 'OVERDUE',
      });
      expect(result[1].delivery_warnings).toHaveLength(1);
      expect(result[1].delivery_warnings[0]).toMatchObject({
        order_code: 'SO-URGENT',
        level: 'URGENT',
      });
      expect(result[2].delivery_warnings).toEqual([]);
    });

    it('lúc 02:00 giờ Việt Nam vẫn tính số ngày còn lại theo ngày Việt Nam', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-01-04T19:00:00Z')); // 02:00 05/01 VN
      try {
        mockPlanRepo.find.mockResolvedValue(['2026-01-05', '2026-01-12', '2026-01-13'].map((delivery_date, i) => ({
          id: i, code: `PFO-${i}`, status: PfoStatus.IN_PRODUCTION,
          sales_order: { order_code: `SO-${i}`, delivery_date, items: [] },
        })));
        const [today, week, later] = await service.getGanttData();
        expect(today.delivery_warnings[0]).toMatchObject({ days_left: 0, level: 'OVERDUE' });
        expect(week.delivery_warnings[0]).toMatchObject({ days_left: 7, level: 'URGENT' });
        expect(later.delivery_warnings).toEqual([]);
      } finally {
        jest.useRealTimers();
      }
    });

    it('builds deduplicated product steps, applies gantt_config order/dates, and enriches live WO progress', async () => {
      mockPlanRepo.find.mockResolvedValue([
        {
          id: 50,
          code: 'PFO-50',
          name: 'Plan 50',
          status: PfoStatus.IN_PRODUCTION,
          gantt_config: {
            'SP-TEST-01': {
              step_order: [2, 1],
              steps: [
                { step_name: 'May', start_date: '2026-12-01', end_date: '2026-12-03' },
              ],
            },
          },
          sales_order: {
            order_code: 'SO-50',
            items: [
              { sku: 'IGNORED', product: null },
              {
                sku: 'SP-TEST-01',
                product: {
                  sku: 'SP-TEST-01',
                  name: 'Sản phẩm Test 01',
                  routings: [
                    { step_order: 1, step_name: 'Cắt', process: { code: 'CAT', name: 'Cắt' } },
                    { step_order: 2, process: { code: 'MAY', name: 'May' }, supplier: { name: 'NCC Test 01' } },
                  ],
                },
              },
              {
                sku: 'SP-TEST-01',
                product: { sku: 'SP-TEST-01', name: 'Duplicate SKU', routings: [] },
              },
              {
                product: {
                  sku: 'SP-TEST-02',
                  name: '',
                  routings: [{ step_order: 0 }],
                },
              },
            ],
          },
        },
      ]);

      mockWoRepo.find.mockResolvedValue([
        {
          pfo_id: 50,
          product_sku: 'SP-TEST-01',
          status: 'IN_PROGRESS',
          steps: [
            { step_name: 'Cắt', status: 'COMPLETED', actual_start: '2026-12-01', actual_end: '2026-12-02', supplier_id: null, note: 'Xong' },
            { step_name: 'May', status: 'IN_PROGRESS', actual_start: '2026-12-03', actual_end: null, supplier_id: 9, note: 'Đang may' },
          ],
        },
      ]);

      const result = await service.getGanttData();

      expect(result).toHaveLength(1);
      const products = result[0].products;
      expect(products).toHaveLength(2);

      const p1 = products[0];
      expect(p1.sku).toBe('SP-TEST-01');
      expect(p1.progress).toBe(75);
      expect(p1.wo_status).toBe('IN_PROGRESS');
      expect(p1.steps.map((s: any) => s.step_name)).toEqual(['May', 'Cắt']);
      expect(p1.steps[0]).toMatchObject({
        step_name: 'May',
        step_order: 1,
        process_code: 'MAY',
        supplier_name: 'NCC Test 01',
        start_date: '2026-12-01',
        end_date: '2026-12-03',
        live_status: 'IN_PROGRESS',
        supplier_id: 9,
      });

      const p2 = products[1];
      expect(p2.sku).toBe('SP-TEST-02');
      expect(p2.product_name).toBe('SP-TEST-02');
      expect(p2.progress).toBe(0);
      expect(p2.wo_status).toBeNull();
      expect(p2.steps[0].step_name).toBe('N/A');
    });

    it('gracefully returns products when work order lookup fails', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockPlanRepo.find.mockResolvedValue([
        {
          id: 60,
          code: 'PFO-60',
          status: PfoStatus.DRAFT,
          sales_order: {
            items: [{ sku: 'SP-ERR', product: { sku: 'SP-ERR', name: 'SP Lỗi', routings: [] } }],
          },
        },
      ]);
      mockWoRepo.find.mockRejectedValue(new Error('DB connection lost'));

      const result = await service.getGanttData();

      expect(result[0].products).toEqual([
        { sku: 'SP-ERR', product_name: 'SP Lỗi', steps: [] },
      ]);
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  describe('saveGanttConfig', () => {
    it('throws NotFoundException when plan does not exist', async () => {
      mockPlanRepo.findOneBy.mockResolvedValue(null);

      await expect(service.saveGanttConfig(999, { 'SP-01': {} })).rejects.toThrow(NotFoundException);
      expect(mockPlanRepo.save).not.toHaveBeenCalled();
    });

    it('updates gantt_config on existing plan and saves it', async () => {
      const plan = { id: 7, code: 'PFO-07', gantt_config: null };
      mockPlanRepo.findOneBy.mockResolvedValue(plan);
      const config = { 'SP-TEST-01': { step_order: [1, 2] } };

      const result = await service.saveGanttConfig(7, config);

      expect(plan.gantt_config).toEqual(config);
      expect(mockPlanRepo.save).toHaveBeenCalledWith(plan);
      expect(result).toEqual({ message: 'Đã lưu cấu hình Gantt' });
    });
  });
});
