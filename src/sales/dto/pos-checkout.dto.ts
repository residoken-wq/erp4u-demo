import { IsArray, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Min, ValidateNested } from 'class-validator';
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

  @IsOptional()
  @IsNumber()
  cash_account_id?: number;

  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'Tiền khách đưa phải lớn hơn hoặc bằng 0' })
  tendered_amount?: number;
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
  @Min(0, { message: 'Tỷ lệ chiết khấu không được âm' })
  discount_rate?: number;

  @IsOptional()
  @IsNumber()
  @Min(0, { message: 'Số tiền chiết khấu không được âm' })
  discount_amount?: number;

  @IsOptional()
  @IsNumber()
  vat_rate?: number;

  @IsOptional()
  @IsNumber()
  shipping_fee?: number;

  // The checkout service requires this field or the x-client-request-id header.
  @IsOptional()
  @IsString({ message: 'Mã yêu cầu chống lặp phải là chuỗi ký tự' })
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, { message: 'client_request_id không hợp lệ (tối đa 64 ký tự, chỉ gồm [A-Za-z0-9_-])' })
  client_request_id?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pos_shift_id phải là số nguyên dương' })
  @Min(1, { message: 'pos_shift_id phải là số nguyên dương' })
  pos_shift_id?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'promotion_id phải là số nguyên dương' })
  @Min(1, { message: 'promotion_id phải là số nguyên dương' })
  promotion_id?: number;

  // Final total (after discounts/promotion) the cashier saw. When present the server must compute
  // exactly the same integer VND total, otherwise checkout is rejected with POS_TOTAL_CHANGED (409).
  @IsOptional()
  @IsNumber({}, { message: 'Tổng tiền dự kiến phải là số' })
  @Min(0, { message: 'Tổng tiền dự kiến không được âm' })
  expected_total_amount?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  billing_address?: string;
}
