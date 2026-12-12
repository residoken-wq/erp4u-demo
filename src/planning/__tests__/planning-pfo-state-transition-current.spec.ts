import { BadRequestException } from '@nestjs/common';
import { PlanningService } from '../planning.service';
import { PfoSourcingService } from '../pfo-sourcing.service';
import { PfoExecutionService } from '../pfo-execution.service';
import { PfoStatus } from '../pfo.entity';
import { QcResult, QcStage } from '../pfo-qc-record.entity';
import { GoodsIssue } from '../../inventory/entities/goods-issue.entity';

describe('Planning PFO — Hành vi chuyển trạng thái từ nguồn bất kỳ hiện tại (TEST-COV14)', () => {
  describe('PlanningService.updatePfoStatus', () => {
    let service: PlanningService;
    let mockPlanRepo: any;
    let mockPoRepo: any;
    let mockGiRepo: any;

    beforeEach(() => {
      mockGiRepo = { find: jest.fn().mockResolvedValue([]) };
      mockPoRepo = { find: jest.fn().mockResolvedValue([]) };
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

    it('PFO chuyển sang hoàn thành (CLOSED) từ nháp (DRAFT) khi không có PXK nháp', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 1, code: 'PFO-TEST-01', status: PfoStatus.DRAFT });

      const res = await service.updatePfoStatus(1, PfoStatus.CLOSED);

      expect(res.status).toBe(PfoStatus.CLOSED);
      expect(mockPlanRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: PfoStatus.CLOSED }));
    });

    it('PFO mở lại từ CLOSED về DRAFT qua updatePfoStatus', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 1, code: 'PFO-TEST-01', status: PfoStatus.CLOSED });

      const res = await service.updatePfoStatus(1, PfoStatus.DRAFT);

      expect(res.status).toBe(PfoStatus.DRAFT);
      expect(mockPlanRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: PfoStatus.DRAFT }));
    });

    it('PFO chuyển từ DRAFT sang QC qua updatePfoStatus mà không qua chuẩn bị NVL hay sản xuất', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 1, code: 'PFO-TEST-01', status: PfoStatus.DRAFT });

      const res = await service.updatePfoStatus(1, PfoStatus.QC);

      expect(res.status).toBe(PfoStatus.QC);
      expect(mockPlanRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: PfoStatus.QC }));
    });

    it.skip('BUG: Không cho phép chuyển PFO từ DRAFT nhảy thẳng sang CLOSED hoặc bước hậu sản xuất qua updatePfoStatus', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 1, code: 'PFO-TEST-01', status: PfoStatus.DRAFT });

      await expect(service.updatePfoStatus(1, PfoStatus.CLOSED)).rejects.toThrow(BadRequestException);
    });

    it.skip('BUG: Không cho phép mở lại PFO đã CLOSED về trạng thái trước đó qua updatePfoStatus', async () => {
      mockPlanRepo.findOne.mockResolvedValue({ id: 1, code: 'PFO-TEST-01', status: PfoStatus.CLOSED });

      await expect(service.updatePfoStatus(1, PfoStatus.DRAFT)).rejects.toThrow(BadRequestException);
    });
  });

  describe('PfoSourcingService — assignVendor & updateProcessRouting', () => {
    let sourcingService: PfoSourcingService;
    let pfoRepo: any;
    let milestoneRepo: any;

    beforeEach(() => {
      pfoRepo = {
        findOne: jest.fn(),
        save: jest.fn(async (p) => p),
      };
      milestoneRepo = {
        remove: jest.fn().mockResolvedValue([]),
        create: jest.fn((m) => ({ ...m })),
        save: jest.fn(async (m) => m),
      };

      sourcingService = new PfoSourcingService(
        pfoRepo,
        {} as any,
        {} as any,
        {} as any,
        milestoneRepo,
        {} as any,
        {} as any,
      );
    });

    it.each([PfoStatus.DRAFT, PfoStatus.IN_PRODUCTION, PfoStatus.CLOSED])(
      'assignVendor đặt PFO về WAITING_VENDOR từ nguồn bất kỳ (%s)',
      async (sourceStatus) => {
        pfoRepo.findOne.mockResolvedValue({ id: 2, code: 'PFO-TEST-02', status: sourceStatus });

        const res = await sourcingService.assignVendor(2, 55);

        expect(res.vendor_id).toBe(55);
        expect(res.status).toBe(PfoStatus.WAITING_VENDOR);
        expect(pfoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: PfoStatus.WAITING_VENDOR }));
      },
    );

    it.each([PfoStatus.DRAFT, PfoStatus.IN_PRODUCTION, PfoStatus.CLOSED])(
      'updateProcessRouting đặt PFO về WAITING_VENDOR từ nguồn bất kỳ (%s)',
      async (sourceStatus) => {
        pfoRepo.findOne.mockResolvedValue({
          id: 3,
          code: 'PFO-TEST-03',
          quantity: 10,
          status: sourceStatus,
          milestones: [],
        });

        await sourcingService.updateProcessRouting(3, [
          { step_name: 'May', vendor_id: 55, vendor_name: 'NCC Test 01', unit_price: 10000, planned_quantity: 10 },
        ]);

        expect(pfoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: PfoStatus.WAITING_VENDOR }));
      },
    );

    it.skip('BUG: Không cho phép assignVendor hoặc updateProcessRouting đưa PFO đã IN_PRODUCTION hoặc CLOSED về WAITING_VENDOR', async () => {
      pfoRepo.findOne.mockResolvedValue({ id: 2, code: 'PFO-TEST-02', status: PfoStatus.CLOSED });

      await expect(sourcingService.assignVendor(2, 55)).rejects.toThrow(BadRequestException);
    });
  });

  describe('PfoExecutionService — submitQcRecord FINAL_INCOMING', () => {
    let executionService: PfoExecutionService;
    let pfoRepo: any;
    let qcRepo: any;

    beforeEach(() => {
      pfoRepo = {
        findOne: jest.fn(),
        save: jest.fn(async (p) => p),
      };
      qcRepo = {
        create: jest.fn((r) => ({ ...r })),
        save: jest.fn(async (r) => ({ id: 99, ...r })),
      };

      executionService = new PfoExecutionService(
        pfoRepo,
        {} as any,
        {} as any,
        qcRepo,
      );
    });

    it('submitQcRecord FINAL_INCOMING đạt đẩy PFO từ DRAFT thẳng sang RECEIVING', async () => {
      pfoRepo.findOne.mockResolvedValue({ id: 4, code: 'PFO-TEST-04', status: PfoStatus.DRAFT });

      await executionService.submitQcRecord(4, {
        stage: QcStage.FINAL_INCOMING,
        result: QcResult.PASS,
        inspected: 10,
        passed: 10,
        rejected: 0,
      });

      expect(pfoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: PfoStatus.RECEIVING }));
    });

    it.skip('BUG: Không cho phép FINAL_INCOMING QC đạt đẩy PFO từ DRAFT nhảy cóc sang RECEIVING', async () => {
      pfoRepo.findOne.mockResolvedValue({ id: 4, code: 'PFO-TEST-04', status: PfoStatus.DRAFT });

      await expect(
        executionService.submitQcRecord(4, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.PASS,
          inspected: 10,
          passed: 10,
          rejected: 0,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
