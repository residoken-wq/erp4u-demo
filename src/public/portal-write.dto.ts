import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
    ArrayMaxSize, ArrayNotEmpty, IsArray, IsEmail, IsIn, IsInt, IsNumber, IsObject, Matches,
    IsOptional, IsPositive, IsString, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { MAX_CUSTOM_ORDER_QUANTITY } from './custom-order-price.util';

export const portalWritePipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
});

export const MAX_PORTAL_ITEMS = 200;
const MAX_DATABASE_ID = 2_147_483_647;

function PortalNumber() {
    return Transform(({ value }) => typeof value === 'string' && value.trim() ? Number(value) : value);
}

class PortalRequestDto {
    @IsOptional() @IsString() @MaxLength(64)
    client_request_id?: string;
}

class PortalOrderItemDto {
    @IsOptional() @IsString() @MaxLength(128)
    sku?: string;

    @IsOptional() @PortalNumber() @IsInt() @Min(1) @Max(MAX_DATABASE_ID)
    product_id?: number;

    @PortalNumber() @IsNumber() @IsPositive() @Max(MAX_CUSTOM_ORDER_QUANTITY)
    quantity: number;

    @IsOptional() @PortalNumber() @IsNumber()
    unit_price?: number;
}

class PortalOrderDto extends PortalRequestDto {
    @IsOptional() @IsString() @MaxLength(2000)
    note?: string;
}

export class PortalPromotionOrderDto extends PortalOrderDto {
    @IsArray() @ArrayNotEmpty() @ArrayMaxSize(MAX_PORTAL_ITEMS)
    @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => PortalOrderItemDto)
    items: PortalOrderItemDto[];
}

export class PortalReorderDto extends PortalOrderDto {
    @PortalNumber() @IsInt() @Min(1) @Max(MAX_DATABASE_ID)
    order_id: number;

    @IsOptional() @IsArray() @ArrayNotEmpty() @ArrayMaxSize(MAX_PORTAL_ITEMS)
    @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => PortalOrderItemDto)
    items?: PortalOrderItemDto[];
}

class PortalCustomSelectionDto {
    @IsOptional() @IsString() @MaxLength(128)
    step_id?: string;

    @IsOptional() @IsString() @MaxLength(128)
    option_id?: string;

    @IsOptional() @IsString() @MaxLength(255)
    step_label?: string;

    @IsOptional() @IsString() @MaxLength(255)
    option_name?: string;

    @IsOptional() @PortalNumber() @IsNumber()
    modifier?: number;
}

export class PortalCustomOrderDto extends PortalOrderDto {
    @IsOptional() @IsString() @MaxLength(255)
    category?: string;

    @IsOptional() @IsString() @MaxLength(255)
    subcategory?: string;

    @IsOptional() @IsString() @MaxLength(128)
    category_id?: string;

    @IsOptional() @IsString() @MaxLength(128)
    subcategory_id?: string;

    @PortalNumber() @IsInt() @Min(1) @Max(MAX_CUSTOM_ORDER_QUANTITY)
    quantity: number;

    @IsOptional() @PortalNumber() @IsNumber()
    total_price?: number;

    @IsOptional() @IsArray() @ArrayMaxSize(MAX_PORTAL_ITEMS)
    @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => PortalCustomSelectionDto)
    selections?: PortalCustomSelectionDto[];

    @IsOptional() @IsString() @MaxLength(2000)
    notes?: string;
}

export class PortalQuoteActionDto extends PortalRequestDto {
    @IsIn(['ACCEPT', 'REJECT'])
    action: 'ACCEPT' | 'REJECT';

    @IsOptional() @IsString() @MaxLength(255)
    verification?: string;
}

/**
 * Pipe cho các route công khai mà client bên ngoài (website khách hàng, trang tuyển dụng) đã gọi từ trước:
 * trường lạ bị loại bỏ (whitelist) chứ không báo lỗi; sai kiểu/thiếu trường bắt buộc trả 400 tiếng Việt.
 */
export const portalLenientPipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
    forbidUnknownValues: false,
    exceptionFactory: errors => {
        const fields = [...new Set(errors.map(error => error.property))].join(', ');
        return new BadRequestException(`Dữ liệu gửi lên không hợp lệ${fields ? ` (trường: ${fields})` : ''}.`);
    },
});

const NOT_BLANK = /\S/;

export class PortalRequestOtpDto {
    @IsOptional() @IsString() @MaxLength(255)
    email?: string;

    @IsOptional() @IsString() @MaxLength(255)
    phone?: string;

    @IsOptional() @IsString() @MaxLength(255)
    identifier?: string;
}

export class PortalVerifyOtpDto {
    @IsString() @MaxLength(255)
    email: string;

    @IsString() @MaxLength(64)
    otp_code: string;
}

export class RecruitmentApplyDto extends PortalRequestDto {
    @IsString() @MaxLength(250) @Matches(NOT_BLANK)
    name: string;

    @IsString() @MaxLength(254) @IsEmail()
    email: string;

    /** Client gửi số hoặc chuỗi số. */
    @PortalNumber() @IsInt() @Min(1) @Max(MAX_DATABASE_ID)
    job_post_id: number;

    @IsOptional() @IsString() @MaxLength(64)
    phone?: string;

    @IsOptional() @IsString() @MaxLength(4096)
    cv_url?: string;

    /** JSON tự do; controller giới hạn 16KB. */
    @IsOptional()
    extra_info?: unknown;
}

class AssessmentAnswerDto {
    @IsString() @MaxLength(4000) @Matches(NOT_BLANK)
    question: string;

    @IsString() @MaxLength(10000) @Matches(NOT_BLANK)
    answer_text: string;
}

export class PortalAssessmentSubmitDto {
    @IsArray() @ArrayNotEmpty() @ArrayMaxSize(100)
    @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => AssessmentAnswerDto)
    answers: AssessmentAnswerDto[];
}

export class PortalQuoteCommentDto extends PortalRequestDto {
    @IsString() @MaxLength(20000)
    content: string;

    @IsOptional() @IsString() @MaxLength(1000)
    name?: string;
}
