import { BadRequestException } from '@nestjs/common';
import { PfoExecutionService } from '../pfo-execution.service';
import { PfoStatus } from '../pfo.entity';
import { QcResult, QcStage } from '../pfo-qc-record.entity';

describe('PFO production QC', () => {
    const orderRepo = { findOne: jest.fn() };
    const milestoneRepo = { findOne: jest.fn() };
    const qcRepo = { create: jest.fn(data => data), save: jest.fn(), find: jest.fn() };
    const service = new PfoExecutionService(orderRepo as any, milestoneRepo as any, {} as any, qcRepo as any);
    const entry = { stage: QcStage.IN_PROCESS, result: QcResult.PASS, inspected: 5, passed: 5, rejected: 0 };

    beforeEach(() => {
        jest.clearAllMocks();
        orderRepo.findOne.mockResolvedValue({ status: PfoStatus.IN_PRODUCTION });
        milestoneRepo.findOne.mockResolvedValue(null);
    });

    it('requires an in-process milestone belonging to the same PFO', async () => {
        await expect(service.submitQcRecord(10, entry)).rejects.toThrow(/Chọn công đoạn/);
        await expect(service.submitQcRecord(10, { ...entry, milestone_id: 20 })).rejects.toThrow(/không thuộc PFO/);
        expect(milestoneRepo.findOne).toHaveBeenCalledWith({ where: { id: 20, pfo_id: 10 } });
        expect(qcRepo.save).not.toHaveBeenCalled();
    });

    it('stores each inspection with its milestone snapshot', async () => {
        milestoneRepo.findOne.mockResolvedValue({ id: 20, step_name: 'May' });
        await service.submitQcRecord(10, { ...entry, milestone_id: 20 }, 3);
        await service.submitQcRecord(10, { ...entry, milestone_id: 20 }, 3);
        expect(qcRepo.save).toHaveBeenCalledTimes(2);
        expect(qcRepo.save).toHaveBeenCalledWith(expect.objectContaining({
            milestone_id: 20, milestone_name: 'May', inspector_id: 3,
        }));
    });

    it('accepts first-article QC without a milestone and validates quantities and PFO status', async () => {
        orderRepo.findOne.mockResolvedValue({ status: PfoStatus.MATERIAL_PREP });
        const firstArticle = { ...entry, stage: QcStage.MATERIAL_FIRST_ARTICLE };
        await expect(service.submitQcRecord(10, { ...firstArticle, rejected: 1 })).rejects.toThrow(BadRequestException);
        await expect(service.submitQcRecord(10, entry)).rejects.toThrow(/Trạng thái PFO/);
        await expect(service.submitQcRecord(10, firstArticle)).resolves.toMatchObject({ milestone_id: null });
        expect(qcRepo.save).toHaveBeenCalledTimes(1);
    });

    it('returns historical in-process inspections without milestone data', async () => {
        const historicalRecord = { id: 7, pfo_id: 10, qc_stage: QcStage.IN_PROCESS, milestone_id: null };
        qcRepo.find.mockResolvedValue([historicalRecord]);
        await expect(service.listProductionQc(10)).resolves.toEqual([historicalRecord]);
        expect(qcRepo.find).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ pfo_id: 10 }),
        }));
    });
});
