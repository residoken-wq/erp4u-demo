import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as dayjs from 'dayjs';
import { QCService } from '../qc.service';
import { QualityInspection, QCStatus, QCType } from '../quality-inspection.entity';
import { DefectSeverity, QCDefectItem } from '../qc-defect-item.entity';

describe('QCService (Unit Tests / TEST-COV5)', () => {
  let service: QCService;
  let inspections: any[];
  let defects: any[];
  let nextQcId: number;
  let nextDefectId: number;
  let mockQcRepo: any;
  let mockDefectRepo: any;

  beforeEach(async () => {
    inspections = [];
    defects = [];
    nextQcId = 1;
    nextDefectId = 1;

    mockQcRepo = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => {
        if (!entity.id) {
          const saved = { ...entity, id: nextQcId++, created_at: new Date() };
          inspections.push(saved);
          return saved;
        }
        const idx = inspections.findIndex((i) => i.id === entity.id);
        if (idx >= 0) {
          inspections[idx] = { ...inspections[idx], ...entity };
          return inspections[idx];
        }
        inspections.push(entity);
        return entity;
      }),
      find: jest.fn(async (opts?: any) => {
        let result = [...inspections];
        const where = opts?.where || {};
        if (where.type !== undefined) result = result.filter((i) => i.type === where.type);
        if (where.status !== undefined) result = result.filter((i) => i.status === where.status);
        if (where.supplier_id !== undefined) result = result.filter((i) => i.supplier_id === where.supplier_id);
        if (where.po_id !== undefined) result = result.filter((i) => i.po_id === where.po_id);
        return result.map((i) => ({
          ...i,
          defect_items: defects.filter((d) => d.inspection_id === i.id),
        }));
      }),
      findOne: jest.fn(async ({ where, relations }: any) => {
        const found = inspections.find((i) => i.id === where?.id);
        if (!found) return null;
        if (relations?.includes('defect_items')) {
          return {
            ...found,
            defect_items: defects.filter((d) => d.inspection_id === found.id),
          };
        }
        return { ...found };
      }),
      delete: jest.fn(async (id: number) => {
        inspections = inspections.filter((i) => i.id !== id);
        return { affected: 1 };
      }),
    };

    mockDefectRepo = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => {
        const saved = { ...entity, id: entity.id || nextDefectId++ };
        defects.push(saved);
        return saved;
      }),
      findOne: jest.fn(async ({ where }: any) => {
        const found = defects.find((d) => d.id === where?.id);
        return found ? { ...found } : null;
      }),
      find: jest.fn(async ({ where }: any) => {
        return defects.filter((d) => d.inspection_id === where?.inspection_id);
      }),
      delete: jest.fn(async (id: number) => {
        defects = defects.filter((d) => d.id !== id);
        return { affected: 1 };
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QCService,
        { provide: getRepositoryToken(QualityInspection), useValue: mockQcRepo },
        { provide: getRepositoryToken(QCDefectItem), useValue: mockDefectRepo },
      ],
    }).compile();

    service = module.get<QCService>(QCService);
  });

  describe('createInspection, getAll, getDetail', () => {
    it('creates inspection with default code, status PENDING, and zeroed metrics', async () => {
      const created = await service.createInspection({});

      expect(created.code).toMatch(/^QC-\d{6}-\d{3}$/);
      expect(created.type).toBe(QCType.OUTSOURCING);
      expect(created.status).toBe(QCStatus.PENDING);
      expect(created.total_quantity).toBe(0);
      expect(created.inspected_quantity).toBe(0);
      expect(created.passed_quantity).toBe(0);
      expect(created.defect_quantity).toBe(0);
      expect(created.defect_rate).toBe(0);
      expect(created.inspection_date).toBe(dayjs().format('YYYY-MM-DD'));
      expect(created.po_id).toBeNull();
    });

    it('creates inspection with explicit fields and filters via getAll', async () => {
      await service.createInspection({
        code: 'QC-TEST-001',
        type: QCType.INCOMING,
        po_id: 10,
        supplier_id: 20,
        pfo_id: 30,
        total_quantity: '150',
        inspector: 'Nhan vien QC Test 01',
        inspection_date: '2026-12-01',
        note: 'Lo test 01',
      });
      await service.createInspection({
        code: 'QC-TEST-002',
        type: QCType.FINAL,
        supplier_id: 21,
      });

      const filtered = await service.getAll({
        type: QCType.INCOMING,
        status: QCStatus.PENDING,
        supplier_id: 20,
        po_id: 10,
      });
      expect(filtered).toHaveLength(1);
      expect(filtered[0].code).toBe('QC-TEST-001');
      expect(filtered[0].total_quantity).toBe(150);

      const all = await service.getAll();
      expect(all).toHaveLength(2);
    });

    it('getDetail returns inspection or throws NotFoundException when missing', async () => {
      const created = await service.createInspection({ code: 'QC-DETAIL-01' });
      const detail = await service.getDetail(created.id);
      expect(detail.code).toBe('QC-DETAIL-01');

      await expect(service.getDetail(9999)).rejects.toThrow(NotFoundException);
    });
  });

  describe('startInspection, addDefect, removeDefect & recalculate', () => {
    it('starts PENDING inspection and rejects non-PENDING or missing inspection', async () => {
      await expect(service.startInspection(999)).rejects.toThrow(NotFoundException);

      const qc = await service.createInspection({ code: 'QC-START-01' });
      const started = await service.startInspection(qc.id);
      expect(started.status).toBe(QCStatus.IN_PROGRESS);
      expect(started.inspection_date).toBe(dayjs().format('YYYY-MM-DD'));

      await expect(service.startInspection(qc.id)).rejects.toThrow(BadRequestException);
    });

    it('adds and removes defects and recalculates defect_quantity & defect_rate safely', async () => {
      await expect(service.addDefect(999, { defect_type: 'Rach vai' })).rejects.toThrow(NotFoundException);
      await expect(service.removeDefect(999)).rejects.toThrow(NotFoundException);

      // Zero inspected_quantity -> defect_rate must remain 0 (no NaN / Infinity)
      const qcZero = await service.createInspection({ code: 'QC-DEF-00', total_quantity: 0 });
      const d0 = await service.addDefect(qcZero.id, { defect_type: 'Loi chi' });
      expect(d0.severity).toBe(DefectSeverity.MINOR);
      expect(d0.quantity).toBe(1);
      let updatedZero = await service.getDetail(qcZero.id);
      expect(updatedZero.defect_quantity).toBe(1);
      expect(updatedZero.defect_rate).toBe(0);

      // Non-zero inspected_quantity -> calculates rate accurately
      inspections[0].inspected_quantity = 200;
      const d1 = await service.addDefect(qcZero.id, {
        defect_type: 'Lech mau',
        severity: DefectSeverity.MAJOR,
        quantity: 4,
        description: 'Mo ta loi test',
      });
      updatedZero = await service.getDetail(qcZero.id);
      expect(updatedZero.defect_quantity).toBe(5);
      expect(updatedZero.defect_rate).toBe(2.5);

      const removed = await service.removeDefect(d1.id);
      expect(removed).toEqual({ success: true });
      updatedZero = await service.getDetail(qcZero.id);
      expect(updatedZero.defect_quantity).toBe(1);
      expect(updatedZero.defect_rate).toBe(0.5);
    });
  });

  describe('completeInspection boundary thresholds', () => {
    it('throws NotFoundException when inspection does not exist', async () => {
      await expect(service.completeInspection(404, {})).rejects.toThrow(NotFoundException);
    });

    it('marks PASSED when defect_rate <= 2% (including 0 inspected_quantity & exact 2% boundary)', async () => {
      const qcZero = await service.createInspection({ code: 'QC-COMP-0', total_quantity: 0 });
      const resZero = await service.completeInspection(qcZero.id, {});
      expect(resZero.defect_rate).toBe(0);
      expect(resZero.status).toBe(QCStatus.PASSED);
      expect(resZero.completed_at).toBeInstanceOf(Date);

      const qcExact2 = await service.createInspection({ code: 'QC-COMP-2', total_quantity: 100 });
      await service.addDefect(qcExact2.id, { defect_type: 'Loi nhe', quantity: 2 });
      const res2 = await service.completeInspection(qcExact2.id, {
        passed_quantity: 98,
        supplier_score: 9.5,
      });
      expect(res2.inspected_quantity).toBe(100);
      expect(res2.defect_rate).toBe(2);
      expect(res2.status).toBe(QCStatus.PASSED);
      expect(res2.supplier_score).toBe(9.5);
    });

    it('marks CONDITIONAL when 2% < defect_rate <= 5% (including exact 5% boundary)', async () => {
      const qc = await service.createInspection({ code: 'QC-COMP-5', total_quantity: 100, note: 'Ghi chu cu' });
      await service.addDefect(qc.id, { defect_type: 'Loi trung binh', quantity: 5 });

      const res = await service.completeInspection(qc.id, {
        inspected_quantity: 100,
        passed_quantity: 95,
        completed_at: '2026-12-07T10:00:00.000Z',
      });
      expect(res.defect_rate).toBe(5);
      expect(res.status).toBe(QCStatus.CONDITIONAL);
      expect(res.note).toBe('Ghi chu cu');
      expect(res.completed_at).toEqual(new Date('2026-12-07T10:00:00.000Z'));
    });

    it('marks FAILED when defect_rate > 5% and respects manual status override', async () => {
      const qcFail = await service.createInspection({ code: 'QC-COMP-FAIL', total_quantity: 100 });
      await service.addDefect(qcFail.id, { defect_type: 'Loi nghiem trong', quantity: 6 });

      const resFail = await service.completeInspection(qcFail.id, {
        passed_quantity: 94,
        corrective_action: 'Sua lai toan bo lo',
      });
      expect(resFail.defect_rate).toBe(6);
      expect(resFail.status).toBe(QCStatus.FAILED);
      expect(resFail.corrective_action).toBe('Sua lai toan bo lo');

      const qcOverride = await service.createInspection({ code: 'QC-OVERRIDE', total_quantity: 100 });
      const resOverride = await service.completeInspection(qcOverride.id, {
        status: QCStatus.FAILED,
        note: 'Tu choi thu cong',
      });
      expect(resOverride.defect_rate).toBe(0);
      expect(resOverride.status).toBe(QCStatus.FAILED);
      expect(resOverride.note).toBe('Tu choi thu cong');
    });
  });

  describe('getSupplierQualityReport, getQCSummary & deleteInspection', () => {
    it('returns zeroed metrics for supplier with no inspections and summary when empty', async () => {
      const report = await service.getSupplierQualityReport(77);
      expect(report).toEqual({
        supplier_id: 77,
        total_inspections: 0,
        passed: 0,
        conditional: 0,
        failed: 0,
        pass_rate: 0,
        avg_defect_rate: 0,
        avg_score: 0,
        recent: [],
      });

      const summary = await service.getQCSummary();
      expect(summary).toEqual({
        total_inspections: 0,
        pending: 0,
        in_progress: 0,
        passed: 0,
        failed: 0,
        conditional: 0,
        by_supplier: [],
        recent: [],
      });
    });

    it('aggregates supplier report and global QC summary across statuses', async () => {
      inspections.push(
        {
          id: 101,
          code: 'QC-101',
          supplier_id: 1,
          supplier: { name: 'NCC Test 01' },
          status: QCStatus.PASSED,
          defect_rate: '1.00',
          supplier_score: '9.0',
          defect_quantity: 1,
          inspected_quantity: 100,
        },
        {
          id: 102,
          code: 'QC-102',
          supplier_id: 1,
          supplier: { name: 'NCC Test 01' },
          status: QCStatus.CONDITIONAL,
          defect_rate: '3.00',
          supplier_score: null,
          defect_quantity: 3,
          inspected_quantity: 100,
        },
        {
          id: 103,
          code: 'QC-103',
          supplier_id: 1,
          supplier: { name: 'NCC Test 01' },
          status: QCStatus.FAILED,
          defect_rate: '8.00',
          supplier_score: '5.0',
          defect_quantity: 8,
          inspected_quantity: 100,
        },
        {
          id: 104,
          code: 'QC-104',
          supplier_id: null,
          status: QCStatus.PENDING,
          defect_rate: 0,
          defect_quantity: 0,
          inspected_quantity: 0,
        },
        {
          id: 105,
          code: 'QC-105',
          supplier_id: 2,
          supplier: null,
          status: QCStatus.IN_PROGRESS,
          defect_rate: 0,
          defect_quantity: 0,
          inspected_quantity: 50,
        },
      );

      const report = await service.getSupplierQualityReport(1);
      expect(report.total_inspections).toBe(3);
      expect(report.passed).toBe(1);
      expect(report.conditional).toBe(1);
      expect(report.failed).toBe(1);
      expect(report.pass_rate).toBe(33.3);
      expect(report.avg_defect_rate).toBe(4);
      expect(report.avg_score).toBe(7);
      expect(report.recent).toHaveLength(3);

      const summary = await service.getQCSummary();
      expect(summary.total_inspections).toBe(5);
      expect(summary.pending).toBe(1);
      expect(summary.in_progress).toBe(1);
      expect(summary.passed).toBe(1);
      expect(summary.failed).toBe(1);
      expect(summary.conditional).toBe(1);
      expect(summary.by_supplier).toEqual([
        {
          supplier_id: 1,
          supplier_name: 'NCC Test 01',
          total: 3,
          passed: 1,
          failed: 1,
          total_defects: 12,
          total_inspected: 300,
        },
        {
          supplier_id: 2,
          supplier_name: 'Unknown',
          total: 1,
          passed: 0,
          failed: 0,
          total_defects: 0,
          total_inspected: 50,
        },
      ]);
    });

    it('deletes PENDING or IN_PROGRESS inspections and blocks completed ones', async () => {
      await expect(service.deleteInspection(999)).rejects.toThrow(NotFoundException);

      const pending = await service.createInspection({ code: 'QC-DEL-1' });
      const inProgress = await service.createInspection({ code: 'QC-DEL-2' });
      await service.startInspection(inProgress.id);
      const passed = await service.createInspection({ code: 'QC-DEL-3' });
      await service.completeInspection(passed.id, {});

      await expect(service.deleteInspection(passed.id)).rejects.toThrow(BadRequestException);
      expect(await service.deleteInspection(pending.id)).toEqual({ success: true });
      expect(await service.deleteInspection(inProgress.id)).toEqual({ success: true });
    });
  });
});
