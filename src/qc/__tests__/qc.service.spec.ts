import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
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
        if (where.code) result = result.filter((i) => i.code.startsWith(where.code.value.slice(0, -1)));
        if (opts?.take) result = result.slice(0, opts.take);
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
      find: jest.fn(async ({ where }: any) => {
        return defects.filter((d) => d.inspection_id === where?.inspection_id);
      }),
      delete: jest.fn(async ({ id, inspection_id }) => {
        const count = defects.length;
        defects = defects.filter((d) => d.id !== id || d.inspection_id !== inspection_id);
        return { affected: count - defects.length };
      }),
    };

    const manager = {
      connection: { options: { type: 'postgres' } },
      query: jest.fn(),
      getRepository: (entity: typeof QualityInspection | typeof QCDefectItem) =>
        entity === QualityInspection ? mockQcRepo : mockDefectRepo,
    };
    // Giả lập kết quả 2 truy vấn GROUP BY của getQCSummary (SQL thật chỉ chạy ở CI).
    const emulateSummarySql = async (sql: string) => {
      if (sql.includes('GROUP BY status')) {
        const m = new Map<string, number>();
        inspections.forEach((i) => m.set(i.status, (m.get(i.status) || 0) + 1));
        return [...m].map(([status, cnt]) => ({ status, cnt }));
      }
      const m = new Map<number, any>();
      inspections.forEach((i) => {
        if (!i.supplier_id) return;
        const r = m.get(i.supplier_id) || { supplier_id: i.supplier_id, supplier_name: i.supplier?.name || 'Unknown', total: 0, passed: 0, failed: 0, total_defects: 0, total_inspected: 0 };
        const sum = defects.filter((d) => d.inspection_id === i.id).reduce((a, d) => a + d.quantity, 0);
        const open = i.code.startsWith('QC-SUP-') && i.note?.startsWith('[NGC tự kiểm]') && ![QCStatus.PASSED, QCStatus.FAILED, QCStatus.CONDITIONAL].includes(i.status);
        r.total++;
        if (i.status === QCStatus.PASSED) r.passed++;
        if (i.status === QCStatus.FAILED) r.failed++;
        r.total_defects += open ? Math.max(i.defect_quantity, sum) : i.defect_quantity;
        r.total_inspected += i.inspected_quantity;
        m.set(i.supplier_id, r);
      });
      return [...m.values()];
    };
    mockQcRepo.manager = { transaction: jest.fn(async callback => callback(manager)), query: jest.fn(emulateSummarySql) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QCService,
        { provide: getRepositoryToken(QualityInspection), useValue: mockQcRepo },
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

    it('generates successive codes above the highest legacy suffix for the day', async () => {
      const prefix = `QC-${dayjs().format('YYMMDD')}-`;
      await service.createInspection({ code: `${prefix}999` });
      await service.createInspection({ code: `${prefix}020` });
      await expect(service.createInspection({})).resolves.toMatchObject({ code: `${prefix}1000` });
      await expect(service.createInspection({})).resolves.toMatchObject({ code: `${prefix}1001` });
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
      await expect(service.removeDefect(999, 999)).rejects.toThrow(NotFoundException);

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

      const other = await service.createInspection({});
      await expect(service.removeDefect(other.id, d1.id)).rejects.toThrow(NotFoundException);
      const removed = await service.removeDefect(qcZero.id, d1.id);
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
      const qcZero = await service.createInspection({ code: 'QC-COMP-0', total_quantity: 100 });
      await service.startInspection(qcZero.id);
      const resZero = await service.completeInspection(qcZero.id, { inspected_quantity: 0 });
      expect(resZero.inspected_quantity).toBe(0);
      expect(resZero.passed_quantity).toBe(0);
      expect(resZero.defect_rate).toBe(0);
      expect(resZero.status).toBe(QCStatus.PASSED);
      expect(resZero.completed_at).toBeInstanceOf(Date);

      const qcExact2 = await service.createInspection({ code: 'QC-COMP-2', total_quantity: 100 });
      await service.startInspection(qcExact2.id);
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
      await service.startInspection(qc.id);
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
      await service.startInspection(qcFail.id);
      await service.addDefect(qcFail.id, { defect_type: 'Loi nghiem trong', quantity: 6 });

      const resFail = await service.completeInspection(qcFail.id, {
        passed_quantity: 94,
        corrective_action: 'Sua lai toan bo lo',
      });
      expect(resFail.defect_rate).toBe(6);
      expect(resFail.status).toBe(QCStatus.FAILED);
      expect(resFail.corrective_action).toBe('Sua lai toan bo lo');

      const qcOverride = await service.createInspection({ code: 'QC-OVERRIDE', total_quantity: 100, note: 'Ghi chú cũ' });
      await service.startInspection(qcOverride.id);
      await expect(service.completeInspection(qcOverride.id, {
        status: QCStatus.FAILED,
        note: ' ',
      })).rejects.toThrow(BadRequestException);
      const resOverride = await service.completeInspection(qcOverride.id, {
        status: QCStatus.FAILED,
        note: 'Tu choi thu cong',
      });
      expect(resOverride.defect_rate).toBe(0);
      expect(resOverride.status).toBe(QCStatus.FAILED);
      expect(resOverride.note).toContain('Ghi chú cũ');
      expect(resOverride.note).toContain('Tu choi thu cong');
    });

    it('requires an active inspection and blocks repeat completion and defect changes', async () => {
      const qc = await service.createInspection({ total_quantity: 100 });
      await expect(service.completeInspection(qc.id, {})).rejects.toThrow(ConflictException);
      await service.startInspection(qc.id);
      const defect = await service.addDefect(qc.id, { defect_type: 'Lỗi mẫu' });
      await service.completeInspection(qc.id, {});
      await expect(service.completeInspection(qc.id, { status: QCStatus.FAILED })).rejects.toThrow(ConflictException);
      await expect(service.addDefect(qc.id, { defect_type: 'Lỗi mẫu 2' })).rejects.toThrow(ConflictException);
      await expect(service.removeDefect(qc.id, defect.id)).rejects.toThrow(ConflictException);
      await expect(service.getDetail(qc.id)).resolves.toMatchObject({ status: QCStatus.PASSED, defect_quantity: 1 });
    });

    it.each(['UNKNOWN', QCStatus.PENDING, QCStatus.IN_PROGRESS])('rejects %s as a completion result', async status => {
      const qc = await service.createInspection({});
      await service.startInspection(qc.id);
      await expect(service.completeInspection(qc.id, { status })).rejects.toThrow(BadRequestException);
    });

    it('recommends FAILED for one critical defect out of 100', async () => {
      const qc = await service.createInspection({ total_quantity: 100 });
      await service.startInspection(qc.id);
      await service.addDefect(qc.id, { defect_type: 'Lỗi mẫu nghiêm trọng', severity: DefectSeverity.CRITICAL });
      await expect(service.completeInspection(qc.id, {})).resolves.toMatchObject({
        status: QCStatus.FAILED, defect_rate: 1, passed_quantity: 99,
      });
    });

    it('retains the supplier count when details exceed it and are then removed', async () => {
      const qc = await service.createInspection({ code: 'QC-SUP-261214-001', total_quantity: 100, note: '[NGC tự kiểm]' });
      inspections[0].defect_quantity = 30;
      await service.startInspection(qc.id);

      const defect = await service.addDefect(qc.id, { defect_type: 'Lỗi mẫu', quantity: 40 });
      await expect(service.getDetail(qc.id)).resolves.toMatchObject({ defect_quantity: 40 });
      await service.removeDefect(qc.id, defect.id);
      await expect(service.completeInspection(qc.id, {})).resolves.toMatchObject({
        defect_quantity: 30, passed_quantity: 70, status: QCStatus.FAILED,
      });
    });

    it.each([
      { inspected_quantity: 101 },
      { inspected_quantity: 0 },
      { inspected_quantity: 100, passed_quantity: 99 },
      { inspected_quantity: 100, passed_quantity: -1 },
      { inspected_quantity: 'invalid' },
    ])('rejects inconsistent quantities %j', async quantities => {
      const qc = await service.createInspection({ total_quantity: 100 });
      await service.startInspection(qc.id);
      await service.addDefect(qc.id, { defect_type: 'Lỗi mẫu', quantity: 2 });
      await expect(service.completeInspection(qc.id, quantities)).rejects.toThrow(BadRequestException);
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

    it('getQCSummary matches the legacy JS aggregation with multi-defect supplier inspections', async () => {
      inspections.push(
        { id: 201, code: 'QC-SUP-1', note: '[NGC tự kiểm] x', supplier_id: 5, supplier: { name: 'NCC Test 05' }, status: QCStatus.IN_PROGRESS, defect_quantity: 1, inspected_quantity: 100 },
        { id: 202, code: 'QC-202', supplier_id: 5, supplier: { name: 'NCC Test 05' }, status: QCStatus.PASSED, defect_quantity: 2, inspected_quantity: 40 },
      );
      defects.push(
        { id: 1, inspection_id: 201, quantity: 3 },
        { id: 2, inspection_id: 201, quantity: 4 },
        { id: 3, inspection_id: 202, quantity: 9 },
      );
      const summary = await service.getQCSummary();
      expect(summary.by_supplier).toEqual([
        { supplier_id: 5, supplier_name: 'NCC Test 05', total: 2, passed: 1, failed: 0, total_defects: 9, total_inspected: 140 },
      ]);
      expect(summary.total_inspections).toBe(2);
      expect(summary.recent.map((r: any) => [r.id, r.defect_quantity])).toEqual([[201, 7], [202, 2]]);
      expect(summary.recent.every((r: any) => !('defect_items' in r))).toBe(true);
    });

    it('deletes only PENDING inspections', async () => {
      await expect(service.deleteInspection(999)).rejects.toThrow(NotFoundException);

      const pending = await service.createInspection({ code: 'QC-DEL-1' });
      const inProgress = await service.createInspection({ code: 'QC-DEL-2' });
      await service.startInspection(inProgress.id);
      const passed = await service.createInspection({ code: 'QC-DEL-3' });
      await service.startInspection(passed.id);
      await service.completeInspection(passed.id, {});

      await expect(service.deleteInspection(passed.id)).rejects.toThrow(BadRequestException);
      expect(await service.deleteInspection(pending.id)).toEqual({ success: true });
      await expect(service.deleteInspection(inProgress.id)).rejects.toThrow(BadRequestException);
    });
  });
});
