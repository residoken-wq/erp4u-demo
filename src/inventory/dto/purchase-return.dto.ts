import {
  PurchaseReturnSettlementMethod,
  PurchaseReturnType,
} from '../entities/purchase-return.entity';

export interface PurchaseReturnItemInput {
  child_po_id?: number | null;
  po_item_id?: number | null;
  goods_receipt_item_id?: number | null;
  goods_issue_item_id?: number | null;
  material_id?: number | null;
  product_id?: number | null;
  warehouse_code?: string | null;
  quantity: number;
  packing_data?: any;
  note?: string | null;
}

export interface CreatePurchaseReturnDto {
  return_type: PurchaseReturnType;
  po_id?: number | null;
  goods_receipt_id?: number | null;
  goods_issue_id?: number | null;
  supplier_id?: number | null;
  warehouse_code?: string | null;
  settlement_method?: PurchaseReturnSettlementMethod;
  supplier_vat_adjust_code?: string | null;
  reason?: string | null;
  note?: string | null;
  return_date?: string | null;
  client_request_id?: string | null;
  submit?: boolean;
  items: PurchaseReturnItemInput[];
}

export interface UpdatePurchaseReturnDto {
  warehouse_code?: string | null;
  settlement_method?: PurchaseReturnSettlementMethod;
  supplier_vat_adjust_code?: string | null;
  reason?: string | null;
  note?: string | null;
  return_date?: string | null;
  items?: PurchaseReturnItemInput[];
}

export interface ConfirmPurchaseReturnStockItemDto {
  id?: number;
  warehouse_code?: string | null;
  packing_data?: any;
  note?: string | null;
}

export interface ConfirmPurchaseReturnStockDto {
  confirm_request_key?: string | null;
  warehouse_code?: string | null;
  return_date?: string | null;
  note?: string | null;
  items?: ConfirmPurchaseReturnStockItemDto[];
}

export interface CancelPurchaseReturnDto {
  cancel_reason?: string | null;
}

export interface SettlePurchaseReturnDto {
  document_prices?: { item_id: number; unit_price: number; vat_rate: number; document: string }[];
  settlement_method?: PurchaseReturnSettlementMethod;
  shipping_fee_refund?: number;
  supplier_vat_adjust_code?: string | null;
  note?: string | null;
  date?: string | null;
  payment_method?: string | null;
  request_key?: string | null;
  client_request_id?: string | null;
}

export interface ConvertPurchaseReturnToDebtOffsetDto {
  supplier_vat_adjust_code?: string | null;
  note?: string | null;
  date?: string | null;
}
