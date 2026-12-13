import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

class PosReturnPreviewLineDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  order_item_id: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  quantity: number;
}

export class PosReturnPreviewDto {
  @IsString()
  @MaxLength(120)
  receipt: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: PosReturnPreviewLineDto) => line?.order_item_id)
  @ValidateNested({ each: true })
  @Type(() => PosReturnPreviewLineDto)
  items: PosReturnPreviewLineDto[];
}

export class ConfirmPosReturnDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  order_id: number;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  pos_shift_id: number;

  @IsString()
  @Matches(/\S/)
  @MaxLength(160)
  request_key: string;

  @IsOptional()
  @IsBoolean()
  confirm_duplicate?: boolean;

  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  reason: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  expected_refund_amount?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: PosReturnPreviewLineDto) => line?.order_item_id)
  @ValidateNested({ each: true })
  @Type(() => PosReturnPreviewLineDto)
  items: PosReturnPreviewLineDto[];
}
