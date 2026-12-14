import { ValidationPipe } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
    ArrayMaxSize, ArrayNotEmpty, IsArray, IsIn, IsInt, IsNumber, IsObject,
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
}
