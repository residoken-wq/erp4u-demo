import { BadRequestException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { MarketingController } from '../marketing.controller';
import { MarketingService } from '../marketing.service';
import { CampaignStatus } from '../entities/marketing-campaign.entity';
import { WorkflowStatus } from '../entities/automation-workflow.entity';
import {
    marketingStatusPipe,
    UpdateCampaignStatusDto,
    UpdateWorkflowStatusDto,
} from '../dto/marketing-status.dto';

const meta = (type: any) => ({ type: 'body' as const, metatype: type, data: '' });
const runPipe = (type: any, value: unknown) => marketingStatusPipe.transform(value, meta(type));

describe('DTO cập nhật trạng thái Marketing', () => {
    it('chấp nhận toàn bộ giá trị enum CampaignStatus và từ chối giá trị lạ/thiếu/sai kiểu bằng tiếng Việt', async () => {
        for (const status of Object.values(CampaignStatus)) {
            const parsed = await runPipe(UpdateCampaignStatusDto, { status });
            expect(parsed).toEqual({ status });
        }

        await expect(runPipe(UpdateCampaignStatusDto, { status: 'UNKNOWN_STATUS' })).rejects.toThrow(
            /Trạng thái chiến dịch không hợp lệ/,
        );
        await expect(runPipe(UpdateCampaignStatusDto, {})).rejects.toThrow(
            /Trạng thái chiến dịch không hợp lệ/,
        );
        await expect(runPipe(UpdateCampaignStatusDto, { status: 123 })).rejects.toThrow(
            BadRequestException,
        );
        await expect(
            runPipe(UpdateCampaignStatusDto, { status: CampaignStatus.RUNNING, extra: 1 }),
        ).rejects.toThrow(/không hợp lệ/);
    });

    it('chấp nhận toàn bộ giá trị enum WorkflowStatus và từ chối giá trị lạ/thiếu/sai kiểu bằng tiếng Việt', async () => {
        for (const status of Object.values(WorkflowStatus)) {
            const parsed = await runPipe(UpdateWorkflowStatusDto, { status });
            expect(parsed).toEqual({ status });
        }

        await expect(runPipe(UpdateWorkflowStatusDto, { status: 'RUNNING' })).rejects.toThrow(
            /Trạng thái workflow không hợp lệ/,
        );
        await expect(runPipe(UpdateWorkflowStatusDto, {})).rejects.toThrow(
            /Trạng thái workflow không hợp lệ/,
        );
        await expect(runPipe(UpdateWorkflowStatusDto, { status: null })).rejects.toThrow(
            BadRequestException,
        );
        await expect(
            runPipe(UpdateWorkflowStatusDto, { status: WorkflowStatus.ACTIVE, extra: 'x' }),
        ).rejects.toThrow(/không hợp lệ/);
    });

    it('controller gắn đúng DTO cho hai endpoint trạng thái', () => {
        const types = (name: string) =>
            Reflect.getMetadata('design:paramtypes', MarketingController.prototype, name);
        expect(types('updateCampaignStatus')[1]).toBe(UpdateCampaignStatusDto);
        expect(types('updateWorkflowStatus')[1]).toBe(UpdateWorkflowStatusDto);
    });
});

describe('PUT /marketing/campaigns/:id/status và /marketing/workflows/:id/status (ValidationPipe)', () => {
    let app: INestApplication;
    const mockMarketingService = {
        updateCampaignStatus: jest.fn(async (id: number, status: CampaignStatus) => ({ id, status })),
        updateWorkflowStatus: jest.fn(async (id: number, status: WorkflowStatus) => ({ id, status })),
    };

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [MarketingController],
            providers: [{ provide: MarketingService, useValue: mockMarketingService }],
        }).compile();

        app = moduleRef.createNestApplication();
        await app.init();
    });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    afterAll(async () => {
        await app.close();
    });

    it('campaigns/:id/status: giá trị hợp lệ gọi service', async () => {
        const validRes = await request(app.getHttpServer())
            .put('/marketing/campaigns/12/status')
            .send({ status: CampaignStatus.RUNNING })
            .expect(200);

        expect(validRes.body).toEqual({ id: 12, status: CampaignStatus.RUNNING });
        expect(mockMarketingService.updateCampaignStatus).toHaveBeenCalledWith(
            12,
            CampaignStatus.RUNNING,
        );
    });

    it('campaigns/:id/status: giá trị lạ hoặc thiếu trả 400 tiếng Việt và không gọi service', async () => {
        const invalidRes = await request(app.getHttpServer())
            .put('/marketing/campaigns/12/status')
            .send({ status: 'INVALID_STATUS' })
            .expect(400);

        expect(String(invalidRes.body.message)).toMatch(/Trạng thái chiến dịch không hợp lệ/);
        expect(mockMarketingService.updateCampaignStatus).not.toHaveBeenCalled();

        const missingRes = await request(app.getHttpServer())
            .put('/marketing/campaigns/12/status')
            .send({})
            .expect(400);

        expect(String(missingRes.body.message)).toMatch(/Trạng thái chiến dịch không hợp lệ/);
        expect(mockMarketingService.updateCampaignStatus).not.toHaveBeenCalled();
    });

    it('workflows/:id/status: giá trị hợp lệ gọi service', async () => {
        const validRes = await request(app.getHttpServer())
            .put('/marketing/workflows/7/status')
            .send({ status: WorkflowStatus.ACTIVE })
            .expect(200);

        expect(validRes.body).toEqual({ id: 7, status: WorkflowStatus.ACTIVE });
        expect(mockMarketingService.updateWorkflowStatus).toHaveBeenCalledWith(
            7,
            WorkflowStatus.ACTIVE,
        );
    });

    it('workflows/:id/status: giá trị lạ hoặc trường thừa trả 400 tiếng Việt và không gọi service', async () => {
        const invalidRes = await request(app.getHttpServer())
            .put('/marketing/workflows/7/status')
            .send({ status: 'COMPLETED' })
            .expect(400);

        expect(String(invalidRes.body.message)).toMatch(/Trạng thái workflow không hợp lệ/);
        expect(mockMarketingService.updateWorkflowStatus).not.toHaveBeenCalled();

        const extraRes = await request(app.getHttpServer())
            .put('/marketing/workflows/7/status')
            .send({ status: WorkflowStatus.PAUSED, unknown: true })
            .expect(400);

        expect(String(extraRes.body.message)).toMatch(/không hợp lệ/);
        expect(mockMarketingService.updateWorkflowStatus).not.toHaveBeenCalled();
    });
});
