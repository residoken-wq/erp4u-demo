import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString } from 'class-validator';

export class TransferInventoryDto {
  @IsNotEmpty({ message: 'itemType phải là PRODUCT hoặc MATERIAL' })
  @IsEnum(['PRODUCT', 'MATERIAL'], { message: 'itemType phải là PRODUCT hoặc MATERIAL' })
  itemType: 'PRODUCT' | 'MATERIAL';

  @IsNotEmpty({ message: 'Vui lòng chọn sản phẩm hoặc nguyên phụ liệu' })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'itemId phải là số hợp lệ' })
  @IsPositive({ message: 'itemId phải lớn hơn 0' })
  itemId: number;

  @IsNotEmpty({ message: 'Vui lòng nhập số lượng' })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'Số lượng phải là số hợp lệ' })
  @IsPositive({ message: 'Số lượng phải lớn hơn 0' })
  quantity: number;

  @IsNotEmpty({ message: 'Vui lòng chọn kho đi' })
  @IsString({ message: 'Kho đi phải là chuỗi' })
  fromWh: string;

  @IsNotEmpty({ message: 'Vui lòng chọn kho đến' })
  @IsString({ message: 'Kho đến phải là chuỗi' })
  toWh: string;

  @IsOptional()
  @IsString({ message: 'Ghi chú phải là chuỗi' })
  note?: string;

  @IsOptional()
  @IsString()
  client_request_id?: string;

  @IsOptional()
  @IsString()
  clientRequestId?: string;
}

export class ConvertBtpDto {
  @IsNotEmpty({ message: 'Vui lòng chọn mã BTP nguồn' })
  @IsString({ message: 'Mã nguồn phải là chuỗi' })
  sourceSku: string;

  @IsNotEmpty({ message: 'Vui lòng chọn mã BTP đích' })
  @IsString({ message: 'Mã đích phải là chuỗi' })
  targetSku: string;

  @IsNotEmpty({ message: 'Vui lòng nhập số lượng' })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: 'Số lượng phải là số hợp lệ' })
  @IsPositive({ message: 'Số lượng chuyển đổi phải lớn hơn 0' })
  quantity: number;

  @IsOptional()
  @IsString()
  client_request_id?: string;

  @IsOptional()
  @IsString()
  clientRequestId?: string;
}
