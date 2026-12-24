import type { PrintDocType } from '../../types/printTemplate';

export interface PrintVariable {
  key: string;
  label: string;
  example: string;
  format: 'text' | 'money' | 'date' | 'number' | 'money_words';
}

const field = (key: string, label: string, example: string, format: PrintVariable['format'] = 'text'): PrintVariable =>
  ({ key, label, example, format });

const common = [
  field('company.name', 'Công ty', 'Công ty Demo'),
  field('company.address', 'Địa chỉ công ty', 'Đường Demo'),
  field('company.phone', 'Điện thoại công ty', '0900000001'),
  field('company.tax_code', 'MST công ty', '0000000000'),
  field('customer.name', 'Khách hàng', 'Khách hàng Demo 01'),
  field('customer.phone', 'Điện thoại', '0900000001'),
  field('customer.address', 'Địa chỉ giao hàng', 'Đường Demo'),
  field('order.order_code', 'Mã chứng từ', 'DEMO-01'),
  field('order.order_date', 'Ngày lập', '2026-12-24', 'date'),
  field('order.note', 'Ghi chú', 'Giao giờ hành chính'),
  field('sale.name', 'Nhân viên', 'Nhân viên Demo'),
  field('order.subtotal', 'Tiền hàng', '100000', 'money'),
  field('order.discount', 'Giảm giá', '0', 'money'),
  field('order.vat', 'Thuế GTGT', '10000', 'money'),
  field('order.shipping', 'Phí giao hàng', '0', 'money'),
  field('order.total_amount', 'Tổng tiền', '110000', 'money'),
  field('order.total_in_words', 'Bằng chữ', '110000', 'money_words'),
  field('order.paid_amount', 'Đã trả', '0', 'money'),
  field('order.remaining', 'Còn lại', '110000', 'money'),
];
const sales = [
  ...common,
  field('customer.tax_code', 'MST khách hàng', '0000000000'),
  field('order.vat_rate', 'Thuế suất', '10', 'number'),
  field('order.deposit_amount', 'Tiền cọc', '0', 'money'),
  field('order.terms_content', 'Điều khoản', 'Theo thỏa thuận'),
];

export const PRINT_VARIABLES: Record<PrintDocType, PrintVariable[]> = {
  QUOTATION: sales, SALES_INVOICE: sales, POS_RECEIPT: common,
};
