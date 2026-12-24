import { BadRequestException } from '@nestjs/common';
import { In } from 'typeorm';
import { PlanningService } from '../planning.service';
import { PfoStatus } from '../pfo.entity';
import { POStatus } from '../../purchasing/entities/purchase-order.entity';
import { GoodsIssue, GoodsIssueStatus } from '../../inventory/entities/goods-issue.entity';

describe('Planning PFO State Guards (STATE-FIX-D2)', () => {
  let service: PlanningService;
  let mockPlanRepo: any;
  let mockPoRepo: any;
  let mockGiRepo: any;

  beforeEach(() => {
    mockGiRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockPoRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockPlanRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (p) => p),
      manager: {
        getRepository: jest.fn((entity: any) => {
          if (entity === GoodsIssue || entity === 'GoodsIssue') return mockGiRepo;
          return {};
        }),
      },
    };

    service = new PlanningService(
      mockPlanRepo,
      {} as any,
      {} as any,
      {} as any,
      mockPoRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  describe('Req 3: Enum validation on updatePfoStatus', () => {
    it.each(['COMPLETED', 'CANCELLED', 'UNKNOWN_STATUS', ''])(
      'rejects invalid PFO status "%s" with 400 BadRequestException',
      async (badStatus) => {
        await expect(service.updatePfoStatus(1, badStatus)).rejects.toThrow(BadRequestException);
        expect(mockPlanRepo.findOne).not.toHaveBeenCalled();
        expect(mockPlanRepo.save).not.toHaveBeenCalled();
      },
    );

    it('accepts CLOSED (valid PfoStatus enum) when no draft GoodsIssues exist', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 1, code: 'PFO-01', status: PfoStatus.RECONCILIATION });

      const res = await service.updatePfoStatus(1, PfoStatus.CLOSED);
      expect(res.status).toBe(PfoStatus.CLOSED);
      expect(mockPlanRepo.save).toHaveBeenCalled();
    });

    it('blocks CLOSED and CANCELLED with 400 Vietnamese message when an IN_PROGRESS ProductionOrder exists', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 2, code: 'PFO-02', status: PfoStatus.IN_PRODUCTION });
      (mockPlanRepo as any).manager = {
        getRepository: jest.fn((entity: any) => {
          const name = typeof entity === 'string' ? entity : entity?.name;
          if (name === 'ProductionOrder') {
            return { find: jest.fn().mockResolvedValue([{ id: 9, code: 'LSX-09', status: 'IN_PROGRESS' }]) };
          }
          if (name === 'WorkOrder') {
            return { find: jest.fn().mockResolvedValue([]) };
          }
          return null;
        }),
      };

      await expect(service.updatePfoStatus(2, PfoStatus.CLOSED)).rejects.toThrow(
        /Không thể đóng Lệnh SX \(PFO\)/,
      );
      await expect(service.updatePfoStatus(2, 'CANCELLED')).rejects.toThrow(
        /không hợp lệ/,
      );
      expect(mockPlanRepo.save).not.toHaveBeenCalled();
    });

    it('allows CLOSED when the only open WorkOrders belong to a CANCELLED ProductionOrder', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 3, code: 'PFO-03', status: PfoStatus.RECONCILIATION });
      (mockPlanRepo as any).manager = {
        getRepository: jest.fn((entity: any) => {
          const name = typeof entity === 'string' ? entity : entity?.name;
          if (name === 'ProductionOrder') {
            return { find: jest.fn().mockResolvedValue([{ id: 11, code: 'LSX-11', status: 'CANCELLED' }]) };
          }
          if (name === 'WorkOrder') {
            return { find: jest.fn().mockResolvedValue([{ id: 21, code: 'WO-21', status: 'PENDING', production_order_id: 11 }]) };
          }
          if (entity === GoodsIssue || name === 'GoodsIssue') return mockGiRepo;
          return null;
        }),
      };

      const res = await service.updatePfoStatus(3, PfoStatus.CLOSED);
      expect(res.status).toBe(PfoStatus.CLOSED);
    });

    it('still blocks CLOSED for an open WorkOrder attached directly to the PFO', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 4, code: 'PFO-04', status: PfoStatus.RECONCILIATION });
      (mockPlanRepo as any).manager = {
        getRepository: jest.fn((entity: any) => {
          const name = typeof entity === 'string' ? entity : entity?.name;
          if (name === 'ProductionOrder') {
            return { find: jest.fn().mockResolvedValue([{ id: 12, code: 'LSX-12', status: 'CANCELLED' }]) };
          }
          if (name === 'WorkOrder') {
            return { find: jest.fn().mockResolvedValue([{ id: 22, code: 'WO-22', status: 'PENDING', pfo_id: 4, production_order_id: null }]) };
          }
          if (entity === GoodsIssue || name === 'GoodsIssue') return mockGiRepo;
          return null;
        }),
      };

      await expect(service.updatePfoStatus(4, PfoStatus.CLOSED)).rejects.toThrow(/WO-22/);
      expect(mockPlanRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('R4: Block post-production PFO transitions when draft GoodsIssues exist', () => {
    it.each([
      PfoStatus.READY_TO_SHIP,
      PfoStatus.RECEIVING,
      PfoStatus.RECONCILIATION,
      PfoStatus.CLOSED,
    ])('blocks moving PFO to %s when draft GoodsIssue is linked directly to PFO', async (targetStatus) => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 5, code: 'PFO-05', status: PfoStatus.IN_PRODUCTION });
      mockGiRepo.find.mockResolvedValue([{ id: 101, code: 'PXK-DRAFT-1', status: GoodsIssueStatus.DRAFT, pfo_id: 5 }]);

      await expect(service.updatePfoStatus(5, targetStatus)).rejects.toThrow(/PXK-DRAFT-1/);
      expect(mockPlanRepo.save).not.toHaveBeenCalled();
    });

    it('blocks moving PFO to CLOSED when draft GoodsIssue is linked via PO of the PFO', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 6, code: 'PFO-06', status: PfoStatus.RECEIVING });
      mockPoRepo.find.mockResolvedValue([{ id: 60, pfo_id: 6, parent_po_id: null }]);
      mockGiRepo.find.mockResolvedValue([{ id: 102, code: 'PXK-PO-60', status: GoodsIssueStatus.DRAFT, po_id: 60 }]);

      await expect(service.updatePfoStatus(6, PfoStatus.CLOSED)).rejects.toThrow(/PXK-PO-60/);
      expect(mockGiRepo.find).toHaveBeenCalledWith({
        where: [
          { pfo_id: 6, status: GoodsIssueStatus.DRAFT },
          { po_id: In([60]), status: GoodsIssueStatus.DRAFT },
        ],
      });
      expect(mockPlanRepo.save).not.toHaveBeenCalled();
    });

    it('allows moving PFO to IN_PRODUCTION even if draft GoodsIssue exists', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 7, code: 'PFO-07', status: PfoStatus.MATERIAL_PREP });
      mockGiRepo.find.mockResolvedValue([{ id: 103, code: 'PXK-DRAFT-7', status: GoodsIssueStatus.DRAFT }]);

      const res = await service.updatePfoStatus(7, PfoStatus.IN_PRODUCTION);
      expect(res.status).toBe(PfoStatus.IN_PRODUCTION);
    });
  });

  describe('Req 4 & R4: checkAndUpdatePfoStatus never regresses PFO and respects CANCELLED POs & draft PXKs', () => {
    it.each([
      PfoStatus.READY_TO_SHIP,
      PfoStatus.RECEIVING,
      PfoStatus.RECONCILIATION,
      PfoStatus.CLOSED,
    ])('never pulls PFO backwards from %s when PO becomes DELIVERED/COMPLETED', async (currentStatus) => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 10, status: currentStatus });
      mockPoRepo.find.mockResolvedValue([{ id: 1, pfo_id: 10, status: POStatus.DELIVERED }]);

      await service.checkAndUpdatePfoStatus(10);

      expect(mockPlanRepo.save).not.toHaveBeenCalled();
    });

    it('advances PFO from IN_PRODUCTION to READY_TO_SHIP when active POs are DELIVERED/COMPLETED (ignoring CANCELLED PO)', async () => {
      const plan = { id: 11, status: PfoStatus.IN_PRODUCTION };
      mockPlanRepo.findOne.mockResolvedValue(plan);
      mockPoRepo.find.mockResolvedValue([
        { id: 1, pfo_id: 11, status: POStatus.DELIVERED },
        { id: 2, pfo_id: 11, status: POStatus.CANCELLED },
      ]);
      mockGiRepo.find.mockResolvedValue([]);

      await service.checkAndUpdatePfoStatus(11);

      expect(plan.status).toBe(PfoStatus.READY_TO_SHIP);
      expect(mockPlanRepo.save).toHaveBeenCalledWith(plan);
    });

    it('does NOT advance PFO to READY_TO_SHIP if all POs are CANCELLED', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 12, status: PfoStatus.IN_PRODUCTION });
      mockPoRepo.find.mockResolvedValue([{ id: 1, pfo_id: 12, status: POStatus.CANCELLED }]);

      await service.checkAndUpdatePfoStatus(12);

      expect(mockPlanRepo.save).not.toHaveBeenCalled();
    });

    it('does NOT auto-advance PFO to READY_TO_SHIP when a draft GoodsIssue is still attached', async () => {
      const plan = { id: 13, status: PfoStatus.IN_PRODUCTION };
      mockPlanRepo.findOne.mockResolvedValue(plan);
      mockPoRepo.find.mockResolvedValue([{ id: 1, pfo_id: 13, status: POStatus.DELIVERED }]);
      mockGiRepo.find.mockResolvedValue([{ id: 200, code: 'PXK-DRAFT', status: GoodsIssueStatus.DRAFT }]);

      await service.checkAndUpdatePfoStatus(13);

      expect(plan.status).toBe(PfoStatus.IN_PRODUCTION);
      expect(mockPlanRepo.save).not.toHaveBeenCalled();
    });
  });
});
