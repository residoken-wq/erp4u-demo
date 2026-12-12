import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { PosShiftStatus } from '../pos-shift.entity';
import type { PosShiftCashMovementType } from '../pos-shift-cash-movement.entity';

export const POS_SHIFT_REQUEST_KEY_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
export const POS_SHIFT_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export class OpenPosShiftDto {
  @IsOptional()
  @IsString()
  @MaxLength(50, { message: 'Mã quầy tối đa 50 ký tự' })
  register_code?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Quỹ tiền mặt không hợp lệ' })
  @Min(1, { message: 'Quỹ tiền mặt không hợp lệ' })
  cash_account_id?: number;

  @Type(() => Number)
  @IsNumber({}, { message: 'Tiền đầu ca phải là số' })
  @Min(0, { message: 'Tiền đầu ca phải lớn hơn hoặc bằng 0' })
  opening_cash: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: 'Ghi chú mở ca tối đa 1000 ký tự' })
  opening_note?: string;
}

export class AddPosShiftCashMovementDto {
  @IsIn(['CASH_IN', 'CASH_OUT'], {
    message: 'Loại giao dịch quỹ ca chỉ hỗ trợ CASH_IN hoặc CASH_OUT',
  })
  type: PosShiftCashMovementType;

  @Type(() => Number)
  @IsNumber({}, { message: 'Số tiền phải là số' })
  @IsPositive({ message: 'Số tiền nộp/rút phải lớn hơn 0' })
  amount: number;

  @IsString({ message: 'Lý do nộp/rút phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do nộp/rút tiền' })
  @MaxLength(1000, { message: 'Lý do tối đa 1000 ký tự' })
  reason: string;

  @IsString()
  @IsNotEmpty({ message: 'Thiếu request_key chống lặp' })
  @Matches(POS_SHIFT_REQUEST_KEY_REGEX, {
    message:
      'request_key không hợp lệ (tối đa 64 ký tự, chỉ gồm [A-Za-z0-9_-])',
  })
  request_key: string;
}

export class PosShiftDenominationDto {
  @Type(() => Number)
  @IsNumber({}, { message: 'Mệnh giá phải là số' })
  @IsPositive({ message: 'Mệnh giá phải lớn hơn 0' })
  denomination: number;

  @Type(() => Number)
  @IsInt({ message: 'Số lượng tờ phải là số nguyên' })
  @Min(0, { message: 'Số lượng tờ phải lớn hơn hoặc bằng 0' })
  count: number;
}

export class ClosePosShiftDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Tiền mặt thực tế phải là số' })
  @Min(0, { message: 'Tiền mặt thực tế phải lớn hơn hoặc bằng 0' })
  actual_cash?: number;

  @IsOptional()
  @IsArray({ message: 'Bảng mệnh giá phải là danh sách' })
  @ValidateNested({ each: true })
  @Type(() => PosShiftDenominationDto)
  denominations?: PosShiftDenominationDto[];

  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: 'Ghi chú đóng ca tối đa 1000 ký tự' })
  closing_note?: string;

  @IsString()
  @IsNotEmpty({ message: 'Thiếu close_request_key chống lặp' })
  @Matches(POS_SHIFT_REQUEST_KEY_REGEX, {
    message:
      'close_request_key không hợp lệ (tối đa 64 ký tự, chỉ gồm [A-Za-z0-9_-])',
  })
  close_request_key: string;
}

export class ListPosShiftsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsIn(['OPEN', 'CLOSED'], { message: 'Trạng thái ca chỉ hỗ trợ OPEN hoặc CLOSED' })
  status?: PosShiftStatus;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  register_code?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cashier_id?: number;

  @IsOptional()
  @IsString()
  @Matches(POS_SHIFT_DATE_REGEX, { message: 'date_from phải có định dạng YYYY-MM-DD' })
  date_from?: string;

  @IsOptional()
  @IsString()
  @Matches(POS_SHIFT_DATE_REGEX, { message: 'date_to phải có định dạng YYYY-MM-DD' })
  date_to?: string;
}
