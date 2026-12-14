import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { ProductionFulfillmentOrder, PfoStatus } from './pfo.entity';
import { PfoMilestone, PfoMilestoneType, MilestoneStatus } from './pfo-milestone.entity';
import { PfoMaterialRequirement } from './pfo-material-requirement.entity';
import { PfoQcRecord, QcResult, QcStage } from './pfo-qc-record.entity';

@Injectable()
export class PfoExecutionService {
    constructor(
        @InjectRepository(ProductionFulfillmentOrder) private pfoRepo: Repository<ProductionFulfillmentOrder>,
        @InjectRepository(PfoMilestone) private milestoneRepo: Repository<PfoMilestone>,
        @InjectRepository(PfoMaterialRequirement) private reqRepo: Repository<PfoMaterialRequirement>,
        @InjectRepository(PfoQcRecord) private qcRepo: Repository<PfoQcRecord>
    ) { }

    /**
     * Gate 6: Kiểm soát Xuất kho NPL cho Nhà gia công
     */
    async updateMaterialIssue(reqId: number, issueQty: number) {
        const req = await this.reqRepo.findOne({ where: { id: reqId }, relations: ['pfo'] });
        if (!req) throw new NotFoundException('Yêu cầu vật tư không tồn tại');

        const newTotal = Number(req.issued_quantity) + issueQty;

        // Hard stop: Ngăn chặn cấp vượt định mức
        if (newTotal > req.planned_quantity) {
            // Có thể bỏ qua nếu có quyền Waive/Duyệt vượt định mức
            throw new BadRequestException('Số lượng xuất kho vượt quá định mức BOM. Yêu cầu phê duyệt đặc biệt.');
        }

        req.issued_quantity = newTotal;
        await this.reqRepo.save(req);

        // Check if all materials are issued to transition PFO to IN_PRODUCTION
        const allReqs = await this.reqRepo.find({ where: { pfo_id: req.pfo_id } });
        const allIssued = allReqs.every(r => r.issued_quantity >= r.planned_quantity);

        if (allIssued && req.pfo.status === PfoStatus.MATERIAL_PREP) {
            req.pfo.status = PfoStatus.IN_PRODUCTION;
            await this.pfoRepo.save(req.pfo);
        }

        // Tự động chốt (confirm) các booking tạm thời của đơn hàng liên quan khi KHSX bắt đầu xuất kho/sản xuất
        if (req.pfo.sales_order_id) {
            await this.reqRepo.manager.update('SalesOrderItem', 
                { order_id: req.pfo.sales_order_id, booking_status: 'TEMPORARY' }, 
                { booking_status: 'CONFIRMED', booking_expires_at: null }
            );
        }

        return req;
    }

    /**
     * Trừ giảm issued_quantity và cộng returned_quantity khi Kho xác nhận nhập hoàn NPL gia công
     */
    async adjustIssuedQuantityOnMaterialReturn(
        pfoId: number,
        materialId: number,
        returnQty: number,
        manager?: EntityManager,
    ): Promise<{ updated: boolean; pfoClosed: boolean }> {
        const pfoRepo = manager ? manager.getRepository(ProductionFulfillmentOrder) : this.pfoRepo;
        const reqRepo = manager ? manager.getRepository(PfoMaterialRequirement) : this.reqRepo;

        const pfo = await pfoRepo.findOne({ where: { id: pfoId } });
        const req = await reqRepo.findOne({ where: { pfo_id: pfoId, material_id: materialId } });
        if (!req) {
            return { updated: false, pfoClosed: pfo?.status === PfoStatus.CLOSED };
        }

        const qty = Number(returnQty || 0);
        req.issued_quantity = Math.max(0, Number(req.issued_quantity || 0) - qty);
        req.returned_quantity = Number(req.returned_quantity || 0) + qty;
        await reqRepo.save(req);

        return { updated: true, pfoClosed: pfo?.status === PfoStatus.CLOSED };
    }

    /**
     * Cập nhật tiến độ Milestone (Cắt, May, Đóng gói...)
     */
    async updateMilestone(pfoId: number, milestoneType: PfoMilestoneType, data: any) {
        let milestone = await this.milestoneRepo.findOne({
            where: { pfo_id: pfoId, milestone_type: milestoneType }
        });

        if (!milestone) {
            milestone = this.milestoneRepo.create({
                pfo_id: pfoId,
                milestone_type: milestoneType,
            });
        }

        milestone.status = data.status || milestone.status;
        milestone.completed_quantity = data.completed_quantity !== undefined ? data.completed_quantity : milestone.completed_quantity;
        milestone.actual_date = data.actual_date ? new Date(data.actual_date) : milestone.actual_date;
        milestone.evidence_photo_url = data.evidence_photo_url || milestone.evidence_photo_url;
        milestone.note = data.note || milestone.note;

        await this.milestoneRepo.save(milestone);
        return milestone;
    }

    /**
     * Gate 8, 9, 10: Ghi nhận kết quả QC
     */
    async listProductionQc(pfoId: number) {
        return this.qcRepo.find({
            where: { pfo_id: pfoId, qc_stage: In([QcStage.MATERIAL_FIRST_ARTICLE, QcStage.IN_PROCESS]) },
            order: { id: 'DESC' },
        });
    }

    async submitQcRecord(pfoId: number, data: {
        stage: QcStage; result: QcResult; inspected: number; passed: number; rejected: number;
        defects?: any[]; milestone_id?: number; inspector_note?: string; attachment_url?: string;
    }, inspectorId?: number) {
        if (!data || !Object.values(QcStage).includes(data.stage)) {
            throw new BadRequestException('Giai đoạn QC không hợp lệ');
        }

        const { inspected, passed, rejected } = data;
        if (data.stage === QcStage.FINAL_INCOMING &&
            (data.result === QcResult.CONDITIONAL_PASS || data.result === QcResult.CONCESSION_APPROVED) &&
            (!Number.isFinite(passed) || passed <= 0)) {
            throw new BadRequestException('QC cuối đạt có điều kiện phải có số lượng đạt lớn hơn 0');
        }
        if (!Object.values(QcResult).includes(data.result) ||
            ![inspected, passed, rejected].every(value => Number.isFinite(value) && value >= 0) ||
            inspected <= 0 || Math.abs(passed + rejected - inspected) > 1e-8 ||
            (data.result === QcResult.PASS && rejected > 0) ||
            (data.result === QcResult.REJECT && rejected === 0)) {
            throw new BadRequestException('Kết quả hoặc số lượng QC không hợp lệ');
        }

        if (data.attachment_url && (typeof data.attachment_url !== 'string' ||
            !/^(?:https?:\/\/[^\s]+|\/uploads\/(?:[a-z0-9_-]+\/)?erp_[^/\\\s]+)$/i.test(data.attachment_url))) {
            throw new BadRequestException('Tệp đính kèm không hợp lệ');
        }

        const runInTx = <T>(work: (manager?: EntityManager) => Promise<T>): Promise<T> => {
            const manager = this.pfoRepo?.manager;
            if (manager && typeof manager.transaction === 'function') {
                return manager.transaction((txManager) => work(txManager));
            }
            return work(undefined);
        };

        const qcRecord = await runInTx(async (txManager) => {
            const pfoRepo = txManager ? txManager.getRepository(ProductionFulfillmentOrder) : this.pfoRepo;
            const milestoneRepo = txManager ? txManager.getRepository(PfoMilestone) : this.milestoneRepo;
            const qcRepo = txManager ? txManager.getRepository(PfoQcRecord) : this.qcRepo;

            const pfo = await pfoRepo.findOne(
                txManager
                    ? { where: { id: pfoId }, lock: { mode: 'pessimistic_write' } }
                    : { where: { id: pfoId } },
            );
            if (!pfo) throw new NotFoundException('PFO không tồn tại');

            let milestone: PfoMilestone | null = null;
            if (data.stage !== QcStage.FINAL_INCOMING) {
                const firstArticle = data.stage === QcStage.MATERIAL_FIRST_ARTICLE;
                const allowed = firstArticle
                    ? [PfoStatus.MATERIAL_PREP, PfoStatus.IN_PRODUCTION]
                    : [PfoStatus.IN_PRODUCTION, PfoStatus.QC];
                if (!allowed.includes(pfo.status)) {
                    throw new BadRequestException('Trạng thái PFO không phù hợp với giai đoạn QC');
                }
                if (!firstArticle) {
                    if (!Number.isSafeInteger(data.milestone_id) || data.milestone_id <= 0) {
                        throw new BadRequestException('Chọn công đoạn cho QC giữa công đoạn');
                    }
                    milestone = await milestoneRepo.findOne({
                        where: { id: data.milestone_id, pfo_id: pfoId },
                    });
                    if (!milestone) throw new BadRequestException('Công đoạn không thuộc PFO');
                }
            }

            const qcRecord = qcRepo.create({
                pfo_id: pfoId,
                qc_stage: data.stage,
                result: data.result,
                inspected_quantity: inspected,
                passed_quantity: passed,
                rejected_quantity: rejected,
                defects: data.defects,
                inspector_id: inspectorId,
                inspector_note: data.inspector_note,
                milestone_id: milestone?.id ?? null,
                milestone_name: milestone ? (milestone.step_name || milestone.milestone_type) : null,
                attachment_url: data.attachment_url || null,
            });

            await qcRepo.save(qcRecord);

            if (
                data.stage === QcStage.FINAL_INCOMING &&
                (data.result === QcResult.PASS || data.result === QcResult.CONDITIONAL_PASS) &&
                ![PfoStatus.RECEIVING, PfoStatus.RECONCILIATION, PfoStatus.CLOSED].includes(pfo.status)
            ) {
                pfo.status = PfoStatus.RECEIVING;
                await pfoRepo.save(pfo);
            }

            return qcRecord;
        });

        // Hard stop: bản ghi FINAL_INCOMING REJECT đã được lưu (commit) để chặn hoàn tất lệnh
        // (ProductionService.evaluateCompletionPreconditions đọc bản ghi FINAL_INCOMING mới nhất),
        // sau đó mới báo lỗi để không nhập kho thành phẩm.
        if (data.stage === QcStage.FINAL_INCOMING && data.result === QcResult.REJECT) {
            throw new BadRequestException('Lô hàng bị REJECT tại khâu Incoming QC. Không được phép nhập kho thành phẩm.');
        }

        return qcRecord;
    }
}
