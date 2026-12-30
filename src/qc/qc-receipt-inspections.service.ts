import { todayVN } from '../common/business-date';
import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, ILike, In, Repository } from 'typeorm';
import { QC_INSPECTION_REQUEST_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import {
  acquireClientRequestLock, canonicalClientRequestFingerprint, normalizeClientRequestId,
} from '../common/utils/client-request-id.util';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
import { planReceiptSampling, receiptLotSize, ReceiptSamplingPlan } from './aql/receipt-sampling';
import { suggestResult } from './aql/sampling.service';
import { QcTemplateCriterion } from './entities/qc-template-criterion.entity';
import { QcInspectionLevel, QcSamplingMethod, QcTemplate, QcTemplateScope } from './entities/qc-template.entity';
import { QualityInspectionCheck } from './entities/quality-inspection-check.entity';
import { QualityInspectionLine } from './entities/quality-inspection-line.entity';
import { getInspectionCode, lockOpenInspection } from './qc-inspection.util';
import { QcTemplateResolver } from './qc-template-resolver.service';
import { ConfirmQcInspectionDto, CreateQcInspectionFromReceiptDto, MAX_QC_INTEGER, SaveQcInspectionResultsDto } from './qc.dto';
import { QcFinalResult, QCStatus, QCType, QualityInspection } from './quality-inspection.entity';

interface ReceiptItem {
  id: number;
  po_item_id: number | null;
  material_id: number | null;
  material?: { unit: string } | null;
  product_id: number | null;
  product?: { unit: string } | null;
  quantity: number | string;
}

interface Receipt {
  id: number;
  status: string;
  po_id: number | null;
  pfo_id: number | null;
  purchase_order?: { supplier_id: number | null } | null;
  items: ReceiptItem[];
}

interface ReceiptLinePlan extends ReceiptSamplingPlan {
  goods_receipt_item_id: number;
  template_id: number | null;
  sampling_method: QcSamplingMethod;
  inspection_level: QcInspectionLevel;
  switch_state: 'NORMAL' | null;
  aql: { critical: number; major: number; minor: number };
  fixed_percent: number | null;
}

interface ReceiptPlanSnapshot {
  scope: QcTemplateScope;
  lines: Record<number, ReceiptLinePlan>;
}

const TYPES: Record<QcTemplateScope, QCType> = {
  MATERIAL: QCType.INCOMING,
  PRODUCT: QCType.FINAL,
  OUTSOURCING: QCType.OUTSOURCING,
};

const CONFIRMED_STATUSES: Record<QcFinalResult, QCStatus> = {
  ACCEPT: QCStatus.PASSED,
  CONDITIONAL_ACCEPT: QCStatus.CONDITIONAL,
  REJECT: QCStatus.FAILED,
  SORTING: QCStatus.FAILED,
};

const RETURNABLE_RESULTS = new Set([
  QcFinalResult.REJECT, QcFinalResult.CONDITIONAL_ACCEPT, QcFinalResult.SORTING,
]);

@Injectable()
export class QcReceiptInspectionsService {
  constructor(
    @InjectRepository(QualityInspection) private readonly inspections: Repository<QualityInspection>,
    private readonly resolver: QcTemplateResolver,
    private readonly purchaseReturns: PurchaseReturnsService,
  ) {}

  receiptOptions(search?: string) {
    const code = search?.trim();
    return this.inspections.manager.getRepository<any>('GoodsReceipt').find({
      where: { status: 'COMPLETED', ...(code ? { code: ILike(`%${code}%`) } : {}) },
      select: {
        id: true, code: true, actual_receive_date: true, po_id: true,
        purchase_order: { id: true, supplier_id: true },
        items: {
          id: true, quantity: true, material_id: true, product_id: true,
          material: { id: true, name: true }, product: { id: true, name: true },
        },
      },
      relations: { purchase_order: true, items: { material: true, product: true } },
      order: { id: 'DESC' },
      take: 30,
    });
  }

  async createFromReceipt(data: CreateQcInspectionFromReceiptDto, requestId = data.client_request_id) {
    const clientRequestId = normalizeClientRequestId(requestId);
    const fingerprint = clientRequestId ? canonicalClientRequestFingerprint({
      goods_receipt_id: data.goods_receipt_id,
      scope: data.scope,
    }) : null;

    return this.inspections.manager.transaction(async manager => {
      const inspections = manager.getRepository(QualityInspection);
      const dbType = manager.connection.options.type;
      if (clientRequestId) {
        await acquireClientRequestLock(manager, QC_INSPECTION_REQUEST_LOCK_NAMESPACE, `request:${clientRequestId}`, dbType);
        const prior = await inspections.findOneBy({ client_request_id: clientRequestId });
        if (prior) {
          if (prior.client_request_fingerprint !== fingerprint) {
            throw new ConflictException('client_request_id đã được sử dụng cho yêu cầu tạo phiếu QC khác');
          }
          return this.detail(prior, manager);
        }
      }
      await acquireClientRequestLock(manager, QC_INSPECTION_REQUEST_LOCK_NAMESPACE, `receipt:${data.goods_receipt_id}`, dbType);
      if (await inspections.existsBy({ goods_receipt_id: data.goods_receipt_id })) {
        throw new ConflictException('Phiếu nhập kho đã có phiếu QC');
      }
      const receipt = await manager.getRepository<Receipt>('GoodsReceipt').findOne({
        where: { id: data.goods_receipt_id },
        relations: { purchase_order: true, items: { material: true, product: true } },
        order: { items: { id: 'ASC' } },
      });
      if (!receipt) throw new NotFoundException('Phiếu nhập kho không tồn tại');
      if (receipt.status !== 'COMPLETED' || !receipt.items?.length) {
        throw new BadRequestException('Cần phiếu nhập đã hoàn tất và có dòng để kiểm tra QC');
      }

      const supplierId = receipt.purchase_order?.supplier_id ?? null;
      const plans: ReceiptLinePlan[] = [];
      let totalQuantity = 0;
      for (const item of receipt.items) {
        const lotQty = Number(item.quantity);
        // Count whole inspection units for sampling (round up metres, kilograms, etc.).
        // The saved lot_qty still holds the actual receipt quantity.
        totalQuantity += receiptLotSize(lotQty);
        if (totalQuantity > MAX_QC_INTEGER) {
          throw new BadRequestException('Tổng số đơn vị kiểm tra của phiếu QC vượt giới hạn lưu trữ');
        }
        plans.push(await this.planLine(manager, data.scope, item, supplierId, lotQty));
      }

      // Use all header parameters from the same line, with receipt order breaking ties.
      const largest = plans.reduce((best, plan) => plan.sampleSize > best.sampleSize ? plan : best);
      const inspectionDate = todayVN();
      const code = await getInspectionCode(manager, `QC-${inspectionDate.slice(2).replace(/-/g, '')}-`);
      const inspection = await inspections.save(inspections.create({
        code,
        type: TYPES[data.scope],
        status: QCStatus.PENDING,
        po_id: receipt.po_id,
        supplier_id: supplierId,
        pfo_id: receipt.pfo_id,
        total_quantity: totalQuantity,
        inspection_date: inspectionDate,
        goods_receipt_id: receipt.id,
        client_request_id: clientRequestId,
        client_request_fingerprint: fingerprint,
        template_id: largest.template_id,
        sampling_method: largest.sampling_method,
        inspection_level: largest.inspection_level,
        switch_state: largest.switch_state,
        aql_critical: largest.aql.critical,
        aql_major: largest.aql.major,
        aql_minor: largest.aql.minor,
        code_letter: largest.codeLetter,
        sample_size: largest.sampleSize,
      }));
      const lines = manager.getRepository(QualityInspectionLine);
      const savedLines = await lines.save(receipt.items.map((item, index) => lines.create({
        inspection_id: inspection.id,
        po_item_id: item.po_item_id,
        material_id: item.material_id,
        product_id: item.product_id,
        uom: (data.scope === QcTemplateScope.MATERIAL
          ? item.material?.unit ?? item.product?.unit
          : item.product?.unit ?? item.material?.unit) ?? null,
        lot_qty: Number(item.quantity),
        sample_size: plans[index].sampleSize,
      })));
      inspection.sampling_plan = {
        scope: data.scope,
        codeLetter: largest.codeLetter,
        sampleSize: largest.sampleSize,
        plans: largest.plans,
        lines: Object.fromEntries(savedLines.map((line, index) => [line.id, plans[index]])),
      };
      await inspections.save(inspection);
      return this.detail(inspection, manager);
    });
  }

  async detail(inspection: QualityInspection, manager = this.inspections.manager) {
    const lines = await manager.getRepository(QualityInspectionLine).find({
      where: { inspection_id: inspection.id },
      order: { id: 'ASC' },
    });
    const snapshot = inspection.sampling_plan as unknown as ReceiptPlanSnapshot | null;
    const [receipt] = await manager.getRepository<any>('GoodsReceipt').find({
      where: { id: inspection.goods_receipt_id },
      select: {
        id: true, code: true,
        items: { id: true, material: { id: true, name: true }, product: { id: true, name: true } },
      },
      relations: { items: { material: true, product: true } },
    });
    const receiptItems = new Map<number, any>((receipt?.items ?? []).map((item: any) => [item.id, item]));
    const templateIds = [...new Set(lines.map(line => snapshot?.lines?.[line.id]?.template_id).filter(id => id != null))];
    const criteria = templateIds.length ? await manager.getRepository(QcTemplateCriterion).find({
      where: { template_id: In(templateIds) },
      order: { sort_order: 'ASC', id: 'ASC' },
    }) : [];
    const checks = lines.length ? await manager.getRepository(QualityInspectionCheck).find({
      where: { line_id: In(lines.map(line => line.id)) },
      order: { id: 'ASC' },
    }) : [];
    return {
      ...inspection,
      goods_receipt_code: receipt?.code ?? null,
      lines: lines.map(line => {
        const plan = snapshot?.lines?.[line.id];
        const receiptItem = receiptItems.get(plan?.goods_receipt_item_id);
        return {
          ...line,
          material_name: receiptItem?.material?.name ?? null,
          product_name: receiptItem?.product?.name ?? null,
          suggested_result: line.line_result,
          suggested_reason: line.line_result && plan ? this.suggestLine(line, plan).reasons.join('; ') : null,
          criteria: plan?.template_id == null ? [] : criteria.filter(criterion => criterion.template_id === plan.template_id),
          checks: checks.filter(check => check.line_id === line.id),
        };
      }),
    };
  }

  saveResults(inspectionId: number, lineId: number, data: SaveQcInspectionResultsDto) {
    return this.inspections.manager.transaction(async manager => {
      const inspection = await lockOpenInspection(manager, inspectionId);
      const snapshot = this.openSnapshot(inspection);
      const lines = manager.getRepository(QualityInspectionLine);
      const line = await lines.findOneBy({ id: lineId, inspection_id: inspectionId });
      if (!line) throw new NotFoundException('Dòng kiểm tra không thuộc phiếu QC này');
      const plan = snapshot.lines[line.id];
      if (!plan) throw new BadRequestException('Dòng QC chưa có kế hoạch lấy mẫu');

      await this.saveChecks(manager, lineId, plan.template_id, data.checks);
      line.defects_critical = data.defects_critical;
      line.defects_major = data.defects_major;
      line.defects_minor = data.defects_minor;
      line.line_result = this.suggestLine(line, plan).result;
      await lines.save(line);

      const allLines = await lines.find({ where: { inspection_id: inspectionId }, order: { id: 'ASC' } });
      const scored = allLines.filter(item => item.line_result != null);
      inspection.suggested_result = scored.some(item => item.line_result === 'REJECT')
        ? 'REJECT'
        : scored.length === allLines.length ? 'ACCEPT' : null;
      inspection.suggested_reason = scored.map(item =>
        `Dòng ${item.id}: ${this.suggestLine(item, snapshot.lines[item.id]).reasons.join('; ')}`,
      ).join('\n');
      inspection.status = QCStatus.IN_PROGRESS;
      await manager.getRepository(QualityInspection).save(inspection);
      return this.detail(inspection, manager);
    });
  }

  confirm(inspectionId: number, data: ConfirmQcInspectionDto, userId?: number) {
    if (!Number.isInteger(userId) || userId <= 0 || userId > MAX_QC_INTEGER) throw new UnauthorizedException();
    return this.inspections.manager.transaction(async manager => {
      const inspection = await lockOpenInspection(manager, inspectionId);
      this.openSnapshot(inspection);
      const lines = manager.getRepository(QualityInspectionLine);
      const allLines = await lines.findBy({ inspection_id: inspectionId });
      if (!allLines.length || allLines.some(line => line.line_result == null)) {
        throw new BadRequestException('Cần nhập kết quả kiểm tra cho tất cả các dòng trước khi xác nhận');
      }
      const reason = data.override_reason?.trim();
      if ((data.result !== inspection.suggested_result || data.result === QcFinalResult.CONDITIONAL_ACCEPT) && !reason) {
        throw new BadRequestException('Cần nhập lý do khi thay đổi kết quả đề xuất hoặc chấp nhận có điều kiện');
      }
      const quantities = new Map(data.lines.map(item => [item.line_id, item]));
      if (quantities.size !== data.lines.length || quantities.size !== allLines.length ||
          allLines.some(line => !quantities.has(line.id))) {
        throw new BadRequestException('Cần nhập số lượng chấp nhận và từ chối cho từng dòng của phiếu QC, mỗi dòng một lần');
      }
      for (const line of allLines) {
        const { accepted_qty, rejected_qty } = quantities.get(line.id);
        // Compare integers at the storage scale of lot_qty to avoid floating-point sums.
        if (Math.round(accepted_qty * 1000) + Math.round(rejected_qty * 1000) !== Math.round(Number(line.lot_qty) * 1000)) {
          throw new BadRequestException(`Tổng số lượng chấp nhận và từ chối của dòng ${line.id} phải bằng số lượng thực nhập`);
        }
        line.accepted_qty = accepted_qty;
        line.rejected_qty = rejected_qty;
      }

      inspection.final_result = data.result;
      inspection.status = CONFIRMED_STATUSES[data.result];
      inspection.confirmed_by = userId;
      inspection.confirmed_at = new Date();
      inspection.completed_at = inspection.confirmed_at;
      inspection.override_reason = reason || null;
      const audit = `Xác nhận kết quả QC (${inspection.suggested_result} → ${data.result}) bởi người dùng #${userId}`;
      inspection.note = [inspection.note, reason ? `${audit}: ${reason}` : audit].filter(Boolean).join('\n');
      await lines.save(allLines);
      await manager.getRepository(QualityInspection).save(inspection);
      return this.detail(inspection, manager);
    });
  }

  async createReturnDraft(inspectionId: number, user?: { full_name?: string; username?: string }) {
    const inspection = await this.inspections.findOneBy({ id: inspectionId });
    if (!inspection) throw new NotFoundException('Phiếu QC không tồn tại');
    if (inspection.goods_receipt_id == null || !inspection.confirmed_at || !RETURNABLE_RESULTS.has(inspection.final_result)) {
      throw new BadRequestException('Chỉ tạo nháp trả NCC từ phiếu QC theo phiếu nhập đã xác nhận loại, chấp nhận có điều kiện hoặc kiểm 100%');
    }

    const lines = await this.inspections.manager.getRepository(QualityInspectionLine).find({
      where: { inspection_id: inspectionId },
      order: { id: 'ASC' },
    });
    const plan = inspection.sampling_plan as unknown as ReceiptPlanSnapshot | null;
    const items = lines.filter(line => Number(line.rejected_qty) > 0).map(line => {
      const receiptItemId = plan?.lines?.[line.id]?.goods_receipt_item_id;
      if (!receiptItemId) {
        throw new BadRequestException(`Không xác định được dòng phiếu nhập cho dòng QC #${line.id}`);
      }
      return { goods_receipt_item_id: receiptItemId, quantity: Number(line.rejected_qty) };
    });
    if (!items.length) throw new BadRequestException('Phiếu QC không có số lượng bị loại để trả NCC');

    // The return service locks and looks up this key before creating a draft.
    const draft = await this.purchaseReturns.createDraft({
      client_request_id: `qc-return-${inspection.id}`,
      return_type: 'VENDOR_RETURN',
      po_id: inspection.po_id,
      goods_receipt_id: inspection.goods_receipt_id,
      supplier_id: inspection.supplier_id,
      reason: `Loại sau QC ${inspection.code}`,
      items,
    }, user);
    return { purchase_return_id: draft.id };
  }

  private openSnapshot(inspection: QualityInspection): ReceiptPlanSnapshot {
    const snapshot = inspection.sampling_plan as unknown as ReceiptPlanSnapshot | null;
    if (inspection.goods_receipt_id == null || !snapshot?.lines) {
      throw new BadRequestException('Phiếu QC không có kế hoạch kiểm tra từ phiếu nhập');
    }
    if (inspection.status !== QCStatus.PENDING && inspection.status !== QCStatus.IN_PROGRESS) {
      throw new BadRequestException('Phiếu QC đã hoàn thành và không thể sửa');
    }
    return snapshot;
  }

  private async planLine(
    manager: EntityManager, scope: QcTemplateScope, item: ReceiptItem, supplierId: number, lotQty: number,
  ): Promise<ReceiptLinePlan> {
    const resolution = await this.resolver.resolve({
      scope, materialId: item.material_id ?? undefined, productId: item.product_id ?? undefined,
      supplierId: supplierId ?? undefined,
    }, manager);
    const { template, inspectionLevel } = resolution;
    const aql = {
      critical: Number(template.aql_critical), major: Number(template.aql_major), minor: Number(template.aql_minor),
    };
    const isAql = template.sampling_method === QcSamplingMethod.AQL;
    const fixedPercent = template.fixed_percent == null ? null : Number(template.fixed_percent);
    const snapshot = {
      goods_receipt_item_id: item.id, template_id: template.id, sampling_method: template.sampling_method,
      inspection_level: inspectionLevel, switch_state: isAql ? 'NORMAL' as const : null, aql, fixed_percent: fixedPercent,
    };
    return {
      ...snapshot,
      ...planReceiptSampling({
        lot_qty: lotQty, sampling_method: template.sampling_method, inspection_level: inspectionLevel,
        aql_critical: aql.critical, aql_major: aql.major, aql_minor: aql.minor, fixed_percent: fixedPercent,
      }),
    };
  }

  private suggestLine(line: QualityInspectionLine, plan: ReceiptLinePlan) {
    return suggestResult(plan, { critical: line.defects_critical, major: line.defects_major, minor: line.defects_minor });
  }

  private async saveChecks(manager: EntityManager, lineId: number, templateId: number, input: SaveQcInspectionResultsDto['checks']) {
    if (templateId != null) {
      // Template edits lock this row before checking whether an existing criterion is referenced.
      await manager.getRepository(QcTemplate).findOne({ where: { id: templateId }, lock: { mode: 'pessimistic_read' } });
    }
    const criteria = templateId == null ? [] : await manager.getRepository(QcTemplateCriterion).findBy({ template_id: templateId });
    const valid = new Set(criteria.map(criterion => criterion.id));
    const ids = new Set(input.map(check => check.criterion_id));
    if (ids.size !== input.length || input.some(check => !valid.has(check.criterion_id))) {
      throw new BadRequestException('Mã tiêu chí trùng hoặc không thuộc bộ tiêu chí của dòng QC');
    }
    const checks = manager.getRepository(QualityInspectionCheck);
    const stored = new Map((await checks.findBy({ line_id: lineId })).map(check => [check.criterion_id, check]));
    if (criteria.some(criterion => criterion.is_required && !ids.has(criterion.id) && !stored.has(criterion.id))) {
      throw new BadRequestException('Cần nhập kết quả cho tất cả tiêu chí bắt buộc của dòng QC');
    }
    if (input.length) {
      await checks.save(input.map(check => checks.create({
        id: stored.get(check.criterion_id)?.id,
        line_id: lineId,
        criterion_id: check.criterion_id,
        result: check.result,
        measured_value: check.measured_value ?? null,
        note: check.note ?? null,
      })));
    }
  }
}
