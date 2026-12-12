import { IsNotEmpty, IsEnum, IsNumber, IsPositive, IsString, IsOptional, MaxLength } from 'class-validator';

export class CreateInventoryDto {
  @IsNotEmpty({ message: 'Loại giao dịch không được để trống' })
  @IsEnum(['IMPORT', 'EXPORT'], { message: 'type phải là IMPORT hoặc EXPORT' })
  type: 'IMPORT' | 'EXPORT';

  @IsNotEmpty({ message: 'Loại hàng hóa không được để trống' })
  @IsEnum(['PRODUCT', 'MATERIAL'], { message: 'itemType phải là PRODUCT hoặc MATERIAL' })
  itemType: 'PRODUCT' | 'MATERIAL';

  @IsNotEmpty({ message: 'Vui lòng chọn sản phẩm hoặc nguyên phụ liệu' })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'itemId phải là số hợp lệ' })
  itemId: number;

  // --- MỚI: BẮT BUỘC CHỌN KHO ---
  @IsNotEmpty({ message: 'Vui lòng chọn Kho!' })
  @IsString({ message: 'Kho phải là chuỗi' })
  warehouse: string;
  // -----------------------------

  @IsNotEmpty({ message: 'Vui lòng nhập số lượng' })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'Số lượng phải là số hợp lệ' })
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

  @IsOptional()
  @IsString()
  client_request_id?: string;

  @IsOptional()
  @IsString()
  clientRequestId?: string;
}
