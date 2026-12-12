import { IsNotEmpty, IsEnum, IsNumber, IsPositive, IsString, IsOptional, MaxLength } from 'class-validator';

export class CreateInventoryDto {
  @IsNotEmpty()
  @IsEnum(['IMPORT', 'EXPORT'])
  type: 'IMPORT' | 'EXPORT';

  @IsNotEmpty()
  @IsEnum(['PRODUCT', 'MATERIAL'])
  itemType: 'PRODUCT' | 'MATERIAL';

  @IsNotEmpty()
  @IsNumber()
  itemId: number;

  // --- MỚI: BẮT BUỘC CHỌN KHO ---
  @IsNotEmpty({ message: 'Vui lòng chọn Kho!' })
  @IsString()
  warehouse: string;
  // -----------------------------

  @IsNotEmpty()
  @IsNumber()
  @IsPositive({ message: 'Số lượng phải lớn hơn 0' })
  quantity: number;

  @IsOptional()
  @IsString()
  ref?: string;

  @IsOptional()
  @IsString()
  note?: string;

  /** Lý do điều chỉnh (bắt buộc khi bật duyệt điều chỉnh tồn) */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
