import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { CampaignStatus } from '../entities/marketing-campaign.entity';
import { WorkflowStatus } from '../entities/automation-workflow.entity';

const CAMPAIGN_STATUS_VALUES = Object.values(CampaignStatus);
const WORKFLOW_STATUS_VALUES = Object.values(WorkflowStatus);

/**
 * Pipe xác thực body cập nhật trạng thái marketing:
 * bật whitelist/forbidNonWhitelisted để từ chối trường lạ và trả về lỗi 400 tiếng Việt.
 */
export const marketingStatusPipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    exceptionFactory: (errors) => {
        const messages = errors.flatMap((error) => {
            const constraints = error.constraints ?? {};
            return Object.entries(constraints).map(([key, msg]) => {
                if (key === 'whitelistValidation') {
                    return `Trường "${error.property}" không hợp lệ.`;
                }
                if (key === 'unknownValue') {
                    return 'Dữ liệu trạng thái gửi lên không hợp lệ.';
                }
                return msg;
            });
        });
        return new BadRequestException(
            messages.length > 0 ? messages.join('; ') : 'Dữ liệu trạng thái gửi lên không hợp lệ.',
        );
    },
});

export class UpdateCampaignStatusDto {
    @IsIn(CAMPAIGN_STATUS_VALUES, {
        message: `Trạng thái chiến dịch không hợp lệ. Giá trị hợp lệ: ${CAMPAIGN_STATUS_VALUES.join(', ')}.`,
    })
    status: CampaignStatus;
}

export class UpdateWorkflowStatusDto {
    @IsIn(WORKFLOW_STATUS_VALUES, {
        message: `Trạng thái workflow không hợp lệ. Giá trị hợp lệ: ${WORKFLOW_STATUS_VALUES.join(', ')}.`,
    })
    status: WorkflowStatus;
}
