import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNumber,
  IsString,
  Max,
  MaxLength,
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
