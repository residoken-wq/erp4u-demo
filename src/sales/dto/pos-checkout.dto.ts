import { IsArray, IsNotEmpty, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class PosCheckoutItemDto {
  @IsOptional()
  @IsString()
  sku?: string;

  @IsOptional()
  @IsNumber()
  product_id?: number;

  @IsNumber()
  @Min(0.001, { message: 'Số lượng phải lớn hơn 0' })
  quantity: number;

  @IsOptional()
  @IsNumber()
  unit_price?: number;
}

export class PosPaymentDto {
  @IsNotEmpty({ message: 'Phương thức thanh toán không được để trống' })
  @IsString()
  method: string;

  @IsNumber()
  @Min(0, { message: 'Số tiền thanh toán phải lớn hơn hoặc bằng 0' })
  amount: number;

  @IsOptional()
  @IsString()
  note?: string;
}

export class PosCheckoutDto {
  @IsOptional()
  @IsNumber()
  customer_id?: number;

  @IsOptional()
  @IsString()
  customer_name?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PosCheckoutItemDto)
  items: PosCheckoutItemDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PosPaymentDto)
  payments: PosPaymentDto[];

  @IsOptional()
  @IsNumber()
  discount_rate?: number;

  @IsOptional()
  @IsNumber()
  discount_amount?: number;

  @IsOptional()
  @IsNumber()
  vat_rate?: number;

  @IsOptional()
  @IsNumber()
  shipping_fee?: number;

  @IsOptional()
  @IsString()
  client_request_id?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  billing_address?: string;
}
