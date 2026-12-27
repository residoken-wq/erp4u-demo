import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PfoExecutionService } from '../pfo-execution.service';
import { PfoStatus, ProductionFulfillmentOrder } from '../pfo.entity';
import { MilestoneStatus, PfoMilestone, PfoMilestoneType } from '../pfo-milestone.entity';
import { PfoQcRecord, QcResult, QcStage } from '../pfo-qc-record.entity';
import { TenantContext } from '../../common/tenancy/tenant-context';

describe('PfoExecutionService (TEST-COV16)', () => {
  let service: PfoExecutionService;
  let pfoRepo: any;
  let milestoneRepo: any;
  let reqRepo: any;
  let qcRepo: any;

  beforeEach(() => {
    jest.clearAllMocks();
    milestoneRepo = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 1, ...d })),
    };
    reqRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn(async (d) => d),
      manager: {
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      },
    };
    qcRepo = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 100, ...d })),
    };
    pfoRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (d) => d),
      manager: {
        transaction: jest.fn(async (cb: (txManager: any) => Promise<any>) => {
          const txManager = {
            getRepository: (entity: any) => {
              if (entity === ProductionFulfillmentOrder) return pfoRepo;
              if (entity === PfoMilestone) return milestoneRepo;
              if (entity === PfoQcRecord) return qcRepo;
              return null;
            },
          };
          return cb(txManager);
        }),
      },
    };
    service = new PfoExecutionService(pfoRepo, milestoneRepo, reqRepo, qcRepo);
  });

  describe('updateMaterialIssue (merged into GoodsIssue flow - 33-08)', () => {
    it('rejects non-positive or NaN issueQty with BadRequestException', async () => {
      await expect(service.updateMaterialIssue(1, 0)).rejects.toThrow(BadRequestException);
      await expect(service.updateMaterialIssue(1, -2)).rejects.toThrow(BadRequestException);
      await expect(service.updateMaterialIssue(1, NaN)).rejects.toThrow(BadRequestException);
      expect(reqRepo.save).not.toHaveBeenCalled();
    });

    it('blocks standalone issued_quantity updates when InventoryService is unavailable', async () => {
      await expect(service.updateMaterialIssue(1, 5)).rejects.toThrow(BadRequestException);
      expect(reqRepo.save).not.toHaveBeenCalled();
    });

    it('delegates to InventoryService.issueMaterialForPfoRequirement in a single transaction', async () => {
      const issueMaterialForPfoRequirement = jest.fn().mockResolvedValue({
        id: 1,
        issued_quantity: 10,
        goods_issue_id: 77,
        goods_issue_code: 'PXK-REQ-1',
      });
      const wired = new PfoExecutionService(
        pfoRepo,
        milestoneRepo,
        reqRepo,
        qcRepo,
        { issueMaterialForPfoRequirement } as any,
      );

      const res = await wired.updateMaterialIssue(1, 4, {
        client_request_id: 'req-mat-1',
        updated_by: 'Kho Demo',
      });

      expect(issueMaterialForPfoRequirement).toHaveBeenCalledWith({
        reqId: 1,
        issueQty: 4,
        client_request_id: 'req-mat-1',
        updated_by: 'Kho Demo',
        supplier_id: null,
        note: null,
      });
      expect(res.issued_quantity).toBe(10);
      expect(res.goods_issue_id).toBe(77);
    });
  });

  describe('adjustIssuedQuantityOnMaterialReturn', () => {
    it('returns updated=false and pfoClosed flag when requirement not found', async () => {
      pfoRepo.findOne.mockResolvedValueOnce({ id: 10, status: PfoStatus.CLOSED });
      reqRepo.findOne.mockResolvedValueOnce(null);

      const res = await service.adjustIssuedQuantityOnMaterialReturn(10, 99, 5);

      expect(res).toEqual({ updated: false, pfoClosed: true });
      expect(reqRepo.save).not.toHaveBeenCalled();
    });

    it('clamps issued_quantity at 0, increments returned_quantity, and uses provided EntityManager', async () => {
      const mgrPfoRepo = { findOne: jest.fn().mockResolvedValue({ id: 10, status: PfoStatus.IN_PRODUCTION }) };
      const mgrReqRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 5, issued_quantity: 3, returned_quantity: 1 }),
        save: jest.fn(async (d) => d),
      };
      const manager = {
        getRepository: jest.fn((entity) =>
          entity.name === 'ProductionFulfillmentOrder' ? mgrPfoRepo : mgrReqRepo,
        ),
      } as any;

      const res = await service.adjustIssuedQuantityOnMaterialReturn(10, 20, 7, manager);

      expect(res).toEqual({ updated: true, pfoClosed: false });
      expect(mgrReqRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          issued_quantity: 0,
          returned_quantity: 8,
        }),
      );
    });
  });

  describe('updateMilestone', () => {
    it('creates a new milestone when none exists', async () => {
      milestoneRepo.findOne.mockResolvedValueOnce(null);

      const res = await service.updateMilestone(10, PfoMilestoneType.SPLICING, {
        status: MilestoneStatus.IN_PROGRESS,
        completed_quantity: 25,
        actual_date: '2026-12-08',
        evidence_photo_url: '/uploads/erp_cut.jpg',
        note: 'Đang nối vải đợt 1',
      });

      expect(milestoneRepo.create).toHaveBeenCalledWith({
        pfo_id: 10,
        milestone_type: PfoMilestoneType.SPLICING,
      });
      expect(res.completed_quantity).toBe(25);
      expect(res.actual_date).toBeInstanceOf(Date);
      expect(milestoneRepo.save).toHaveBeenCalled();
    });

    it('preserves existing fields when partial payload omits them (including completed_quantity=0)', async () => {
      milestoneRepo.findOne.mockResolvedValueOnce({
        id: 2,
        pfo_id: 10,
        milestone_type: PfoMilestoneType.SEWING,
        status: MilestoneStatus.PENDING,
        completed_quantity: 10,
        actual_date: null,
        evidence_photo_url: '/uploads/erp_old.jpg',
        note: 'Ghi chú cũ',
      });

      const res = await service.updateMilestone(10, PfoMilestoneType.SEWING, {
        completed_quantity: 0,
      });

      expect(res.status).toBe(MilestoneStatus.PENDING);
      expect(res.completed_quantity).toBe(0);
      expect(res.evidence_photo_url).toBe('/uploads/erp_old.jpg');
      expect(res.note).toBe('Ghi chú cũ');
    });
  });

  describe('submitQcRecord', () => {
    it('throws NotFoundException when PFO does not exist', async () => {
      pfoRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.submitQcRecord(404, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.PASS,
          inspected: 10,
          passed: 10,
          rejected: 0,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects invalid QC stage and invalid attachment_url', async () => {
      pfoRepo.findOne.mockResolvedValue({ id: 10, status: PfoStatus.IN_PRODUCTION });

      await expect(
        service.submitQcRecord(10, {
          stage: 'INVALID_STAGE' as QcStage,
          result: QcResult.PASS,
          inspected: 5,
          passed: 5,
          rejected: 0,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.PASS,
          inspected: 5,
          passed: 5,
          rejected: 0,
          attachment_url: 'javascript:alert(1)',
        }),
      ).rejects.toThrow(BadRequestException);

      // Cross-tenant and path-traversal /api/files/ URLs must be rejected
      await expect(
        TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
          service.submitQcRecord(10, {
            stage: QcStage.FINAL_INCOMING,
            result: QcResult.PASS,
            inspected: 5,
            passed: 5,
            rejected: 0,
            attachment_url: '/api/files/tenant_b/erp_qc.png',
          }),
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.PASS,
          inspected: 5,
          passed: 5,
          rejected: 0,
          attachment_url: '/api/files/../secret.png',
        }),
      ).rejects.toThrow(BadRequestException);

      // Same-tenant /api/files/ URLs are accepted
      await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, async () => {
        pfoRepo.findOne.mockResolvedValueOnce({ id: 10, status: PfoStatus.QC });
        const savedTenant = await service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.PASS,
          inspected: 5,
          passed: 5,
          rejected: 0,
          attachment_url: '/api/files/tenant_a/erp_qc.png',
        });
        expect(savedTenant.attachment_url).toBe('/api/files/tenant_a/erp_qc.png');
      });
    });

    it('rejects non-matching quantities (inspected <= 0, sum mismatch, REJECT with 0 rejected)', async () => {
      pfoRepo.findOne.mockResolvedValue({ id: 10, status: PfoStatus.MATERIAL_PREP });

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.MATERIAL_FIRST_ARTICLE,
          result: QcResult.PASS,
          inspected: 0,
          passed: 0,
          rejected: 0,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.MATERIAL_FIRST_ARTICLE,
          result: QcResult.CONDITIONAL_PASS,
          inspected: 10,
          passed: 5,
          rejected: 2,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.MATERIAL_FIRST_ARTICLE,
          result: QcResult.REJECT,
          inspected: 10,
          passed: 10,
          rejected: 0,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid quantities on FINAL_INCOMING before saving or opening a transaction', async () => {
      pfoRepo.findOne.mockResolvedValue({ id: 10, status: PfoStatus.QC });

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.PASS,
          inspected: 0,
          passed: 0,
          rejected: 0,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.PASS,
          inspected: 10,
          passed: -1,
          rejected: 11,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.CONDITIONAL_PASS,
          inspected: 10,
          passed: 8,
          rejected: 5,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.PASS,
          inspected: 10,
          passed: 9,
          rejected: 1,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.REJECT,
          inspected: 10,
          passed: 10,
          rejected: 0,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(pfoRepo.manager.transaction).not.toHaveBeenCalled();
      expect(qcRepo.save).not.toHaveBeenCalled();
      expect(pfoRepo.save).not.toHaveBeenCalled();
    });

    it('persists FINAL_INCOMING REJECT record (blocks completion) then throws hard stop without moving PFO status', async () => {
      const pfo = { id: 10, status: PfoStatus.QC };
      pfoRepo.findOne.mockResolvedValueOnce(pfo);

      await expect(
        service.submitQcRecord(10, {
          stage: QcStage.FINAL_INCOMING,
          result: QcResult.REJECT,
          inspected: 100,
          passed: 80,
          rejected: 20,
          attachment_url: '/uploads/qc/erp_report.png',
        }),
      ).rejects.toThrow(/REJECT/);

      expect(pfoRepo.manager.transaction).toHaveBeenCalledTimes(1);
      expect(qcRepo.save).toHaveBeenCalledTimes(1);
      expect(qcRepo.save.mock.calls[0][0]).toMatchObject({ qc_stage: QcStage.FINAL_INCOMING, result: QcResult.REJECT });
      expect(pfoRepo.save).not.toHaveBeenCalled();
    });

    it('saves REJECT record inside transaction without throwing for non-final stages (FE panel flow)', async () => {
      const pfo = { id: 10, status: PfoStatus.MATERIAL_PREP };
      pfoRepo.findOne.mockResolvedValueOnce(pfo);

      const saved = await service.submitQcRecord(10, {
        stage: QcStage.MATERIAL_FIRST_ARTICLE,
        result: QcResult.REJECT,
        inspected: 5,
        passed: 3,
        rejected: 2,
      });

      expect(pfoRepo.manager.transaction).toHaveBeenCalledTimes(1);
      expect(qcRepo.save).toHaveBeenCalledTimes(1);
      expect(pfoRepo.save).not.toHaveBeenCalled();
      expect(saved).toMatchObject({ qc_stage: QcStage.MATERIAL_FIRST_ARTICLE, result: QcResult.REJECT });
    });

    it.each([undefined, 0])('rejects conditional final QC with passed quantity %s before changing the PFO', async (passed) => {
      await expect(service.submitQcRecord(10, {
        stage: QcStage.FINAL_INCOMING,
        result: QcResult.CONDITIONAL_PASS,
        inspected: 50,
        passed,
        rejected: 50,
      })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('số lượng đạt') });
      expect(qcRepo.save).not.toHaveBeenCalled();
      expect(pfoRepo.save).not.toHaveBeenCalled();
    });

    it('saves QC record and transitions PFO to RECEIVING in a single transaction on FINAL_INCOMING PASS/CONDITIONAL_PASS', async () => {
      const pfo = { id: 10, status: PfoStatus.QC };
      pfoRepo.findOne.mockResolvedValueOnce(pfo);

      const saved = await service.submitQcRecord(10, {
        stage: QcStage.FINAL_INCOMING,
        result: QcResult.CONDITIONAL_PASS,
        inspected: 50,
        passed: 48,
        rejected: 2,
        attachment_url: 'https://example.com/qc-report.pdf',
      });

      expect(pfoRepo.manager.transaction).toHaveBeenCalledTimes(1);
      expect(qcRepo.save).toHaveBeenCalledTimes(1);
      expect(pfo.status).toBe(PfoStatus.RECEIVING);
      expect(pfoRepo.save).toHaveBeenCalledWith(pfo);
      expect(saved).toMatchObject({ qc_stage: QcStage.FINAL_INCOMING, result: QcResult.CONDITIONAL_PASS, passed_quantity: 48 });

      pfoRepo.save.mockClear();
      qcRepo.save.mockClear();
      pfoRepo.findOne.mockResolvedValueOnce({ id: 11, status: PfoStatus.CLOSED });
      const closedSaved = await service.submitQcRecord(11, {
        stage: QcStage.FINAL_INCOMING,
        result: QcResult.PASS,
        inspected: 10,
        passed: 10,
        rejected: 0,
      });
      expect(qcRepo.save).toHaveBeenCalledTimes(1);
      expect(pfoRepo.save).not.toHaveBeenCalled();
      expect(closedSaved).toMatchObject({ qc_stage: QcStage.FINAL_INCOMING, result: QcResult.PASS });
    });
  });
});
