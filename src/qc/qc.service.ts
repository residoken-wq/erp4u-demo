import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { QualityInspection, QCStatus, QCType } from './quality-inspection.entity';
import { DefectSeverity, QCDefectItem } from './qc-defect-item.entity';
import { assertInspectionQuantities, getInspectionCode, lockOpenInspection } from './qc-inspection.util';
import * as dayjs from 'dayjs';

const COMPLETION_STATUSES = [QCStatus.PASSED, QCStatus.FAILED, QCStatus.CONDITIONAL];

@Injectable()
export class QCService {
  constructor(
    @InjectRepository(QualityInspection) private qcRepo: Repository<QualityInspection>,
  ) { }

  // --- CRUD ---

  async createInspection(data: any) {
    return this.qcRepo.manager.transaction(async manager => {
      const inspections = manager.getRepository(QualityInspection);
      const code = await getInspectionCode(manager, `QC-${dayjs().format('YYMMDD')}-`, data.code);
      const qc = inspections.create({
        code,
        type: data.type || QCType.OUTSOURCING,
        status: QCStatus.PENDING,
        po_id: data.po_id || null,
        supplier_id: data.supplier_id || null,
        pfo_id: data.pfo_id || null,
        total_quantity: Number(data.total_quantity || 0),
        inspected_quantity: 0,
        passed_quantity: 0,
        defect_quantity: 0,
        defect_rate: 0,
        inspector: data.inspector || null,
        inspection_date: data.inspection_date || dayjs().format('YYYY-MM-DD'),
        note: data.note || null,
      });
      return inspections.save(qc);
    });
  }

  async getAll(query?: { type?: string; status?: string; supplier_id?: number; po_id?: number }) {
    const where: any = {};
    if (query?.type) where.type = query.type;
    if (query?.status) where.status = query.status;
    if (query?.supplier_id) where.supplier_id = query.supplier_id;
    if (query?.po_id) where.po_id = query.po_id;

    const inspections = await this.qcRepo.find({
      where,
      relations: ['supplier', 'purchase_order', 'defect_items'],
      order: { created_at: 'DESC' }
    });
    return inspections.map(qc => this.showSupplierDefectMetrics(qc));
  }

  async getDetail(id: number) {
    const qc = await this.qcRepo.findOne({
      where: { id },
      relations: ['supplier', 'purchase_order', 'defect_items']
    });
    if (!qc) throw new NotFoundException('Phiếu QC không tồn tại');
    return this.showSupplierDefectMetrics(qc);
  }

  // --- INSPECTION WORKFLOW ---

  async startInspection(id: number) {
    return this.withLockedInspection(id, async (qc, inspections) => {
      if (qc.status !== QCStatus.PENDING) throw new BadRequestException('Phiếu đã bắt đầu kiểm tra');

      qc.status = QCStatus.IN_PROGRESS;
      qc.inspection_date = dayjs().format('YYYY-MM-DD');
      return inspections.save(qc);
    });
  }

  async addDefect(inspectionId: number, data: any) {
    return this.withLockedInspection(inspectionId, async (qc, inspections, defects) => {
      this.assertLegacyWorkflow(qc);
      this.assertOpen(qc);
      const quantity = Number(data.quantity ?? 1);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 2_147_483_647) {
        throw new BadRequestException('Số lượng lỗi phải là số nguyên dương trong giới hạn lưu trữ');
      }
      const saved = await defects.save(defects.create({
        inspection_id: inspectionId,
        defect_type: data.defect_type,
        severity: data.severity || DefectSeverity.MINOR,
        quantity,
        description: data.description || null,
        image_url: data.image_url || null,
        action_taken: data.action_taken || null,
      }));
      await this.recalculate(qc, inspections, defects);
      return saved;
    });
  }

  async removeDefect(inspectionId: number, defectId: number) {
    return this.withLockedInspection(inspectionId, async (qc, inspections, defects) => {
      this.assertLegacyWorkflow(qc);
      this.assertOpen(qc);
      const deleted = await defects.delete({ id: defectId, inspection_id: inspectionId });
      if (deleted.affected !== 1) throw new NotFoundException('Lỗi không thuộc phiếu QC này');
      await this.recalculate(qc, inspections, defects);
      return { success: true };
    });
  }

  async completeInspection(id: number, data: any) {
    return this.withLockedInspection(id, async (qc, inspections, defects) => {
      this.assertLegacyWorkflow(qc);
      this.assertOpen(qc);
      if (qc.status !== QCStatus.IN_PROGRESS) {
        throw new ConflictException('Phiếu QC phải bắt đầu kiểm tra trước khi hoàn thành');
      }
      if (data.status !== undefined && !COMPLETION_STATUSES.includes(data.status)) {
        throw new BadRequestException('Kết quả kiểm tra không hợp lệ');
      }

      const defectItems = await defects.find({ where: { inspection_id: id } });
      qc.inspected_quantity = Number(data.inspected_quantity ?? qc.total_quantity);
      qc.defect_quantity = Math.max(Number(qc.defect_quantity), this.sumDefects(defectItems));
      qc.passed_quantity = Number(data.passed_quantity ?? (qc.inspected_quantity - qc.defect_quantity));
      assertInspectionQuantities(qc.total_quantity, qc.inspected_quantity, qc.passed_quantity, qc.defect_quantity);
      qc.defect_rate = this.defectRate(qc.defect_quantity, qc.inspected_quantity);

      let suggestedStatus = QCStatus.PASSED;
      if (defectItems.some(item => item.severity === DefectSeverity.CRITICAL) || qc.defect_rate > 5) {
        suggestedStatus = QCStatus.FAILED;
      } else if (qc.defect_rate > 2) {
        suggestedStatus = QCStatus.CONDITIONAL;
      }

      if (data.status !== undefined && data.status !== suggestedStatus) {
        const reason = typeof data.note === 'string' ? data.note.trim() : '';
        if (!reason) throw new BadRequestException('Cần nhập lý do khi thay đổi kết quả kiểm tra đề xuất');
        qc.note = [qc.note, `Lý do thay đổi kết quả (${suggestedStatus} → ${data.status}): ${reason}`]
          .filter(Boolean).join('\n');
      } else {
        qc.note = data.note || qc.note;
      }
      qc.status = data.status ?? suggestedStatus;
      qc.supplier_score = data.supplier_score || null;
      qc.corrective_action = data.corrective_action || null;
      qc.completed_at = data.completed_at ? new Date(data.completed_at) : new Date();
      const saved = await inspections.save(qc);
      return { ...saved, defect_items: defectItems };
    });
  }

  // --- ANALYTICS ---

  async getSupplierQualityReport(supplierId: number) {
    const inspections = await this.qcRepo.find({
      where: { supplier_id: supplierId },
      order: { created_at: 'DESC' }
    });

    const total = inspections.length;
    const passed = inspections.filter(i => i.status === QCStatus.PASSED).length;
    const conditional = inspections.filter(i => i.status === QCStatus.CONDITIONAL).length;
    const failed = inspections.filter(i => i.status === QCStatus.FAILED).length;
    const avgDefectRate = total > 0
      ? inspections.reduce((s, i) => s + Number(i.defect_rate), 0) / total
      : 0;
    const avgScore = inspections.filter(i => i.supplier_score)
      .reduce((s, i, _, a) => s + Number(i.supplier_score) / a.length, 0) || 0;

    return {
      supplier_id: supplierId,
      total_inspections: total,
      passed,
      conditional,
      failed,
      pass_rate: total > 0 ? Number(((passed / total) * 100).toFixed(1)) : 0,
      avg_defect_rate: Number(avgDefectRate.toFixed(2)),
      avg_score: Number(avgScore.toFixed(1)),
      recent: inspections.slice(0, 10)
    };
  }

  async getQCSummary() {
    const all = await this.qcRepo.find({
      relations: ['supplier', 'defect_items'],
      order: { created_at: 'DESC' }
    });

    // Group by supplier
    const supplierMap = new Map<number, any>();
    for (const qc of all) {
      if (!qc.supplier_id) continue;
      if (!supplierMap.has(qc.supplier_id)) {
        supplierMap.set(qc.supplier_id, {
          supplier_id: qc.supplier_id,
          supplier_name: qc.supplier?.name || 'Unknown',
          total: 0, passed: 0, failed: 0,
          total_defects: 0, total_inspected: 0
        });
      }
      const s = supplierMap.get(qc.supplier_id);
      s.total++;
      if (qc.status === QCStatus.PASSED) s.passed++;
      if (qc.status === QCStatus.FAILED) s.failed++;
      s.total_defects += Number(this.showSupplierDefectMetrics(qc).defect_quantity);
      s.total_inspected += Number(qc.inspected_quantity);
    }

    return {
      total_inspections: all.length,
      pending: all.filter(i => i.status === QCStatus.PENDING).length,
      in_progress: all.filter(i => i.status === QCStatus.IN_PROGRESS).length,
      passed: all.filter(i => i.status === QCStatus.PASSED).length,
      failed: all.filter(i => i.status === QCStatus.FAILED).length,
      conditional: all.filter(i => i.status === QCStatus.CONDITIONAL).length,
      by_supplier: Array.from(supplierMap.values()),
      recent: all.slice(0, 20).map(qc => {
        const { defect_items, ...inspection } = this.showSupplierDefectMetrics(qc);
        return inspection;
      }),
    };
  }

  // --- PRIVATE ---

  private withLockedInspection<T>(
    id: number,
    action: (qc: QualityInspection, inspections: Repository<QualityInspection>, defects: Repository<QCDefectItem>) => Promise<T>,
  ) {
    return this.qcRepo.manager.transaction(async manager => {
      const inspections = manager.getRepository(QualityInspection);
      const qc = await lockOpenInspection(manager, id);
      return action(qc, inspections, manager.getRepository(QCDefectItem));
    });
  }

  private assertLegacyWorkflow(qc: QualityInspection) {
    if (qc.goods_receipt_id != null && qc.sampling_plan?.lines != null) {
      throw new BadRequestException('Phiếu QC từ phiếu nhập phải nhập và xác nhận kết quả theo từng dòng');
    }
  }

  private assertOpen(qc: QualityInspection) {
    if (COMPLETION_STATUSES.includes(qc.status)) throw new ConflictException('Phiếu QC đã hoàn thành');
  }

  private isSupplierInspection(qc: QualityInspection) {
    return qc.code.startsWith('QC-SUP-') && qc.note?.startsWith('[NGC tự kiểm]');
  }

  private sumDefects(defects: QCDefectItem[]) {
    return defects.reduce((sum, defect) => sum + Number(defect.quantity), 0);
  }

  private defectRate(defects: number, inspected: number) {
    return inspected > 0 ? Number(((defects / inspected) * 100).toFixed(2)) : 0;
  }

  private showSupplierDefectMetrics(qc: QualityInspection) {
    if (!this.isSupplierInspection(qc) || COMPLETION_STATUSES.includes(qc.status)) return qc;
    const defectQuantity = Math.max(Number(qc.defect_quantity), this.sumDefects(qc.defect_items ?? []));
    return { ...qc, defect_quantity: defectQuantity, defect_rate: this.defectRate(defectQuantity, qc.inspected_quantity) };
  }

  private async recalculate(qc: QualityInspection, inspections: Repository<QualityInspection>, defects: Repository<QCDefectItem>) {
    // Keep the supplier's original count in storage until completion.
    if (this.isSupplierInspection(qc)) return;
    const items = await defects.find({ where: { inspection_id: qc.id } });
    qc.defect_quantity = this.sumDefects(items);
    qc.defect_rate = this.defectRate(qc.defect_quantity, qc.inspected_quantity);
    await inspections.save(qc);
  }

  async deleteInspection(id: number) {
    return this.withLockedInspection(id, async (qc, inspections) => {
      if (qc.status !== QCStatus.PENDING) {
        throw new BadRequestException('Chỉ xóa được phiếu QC đang chờ kiểm tra');
      }
      await inspections.delete(id);
      return { success: true };
    });
  }
}
