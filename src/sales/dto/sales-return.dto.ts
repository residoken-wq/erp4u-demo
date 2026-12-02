import { SalesReturnQualityStatus } from '../sales-return-stock-line.entity';

export interface SalesReturnItemInput {
  issue_group_key: string;
  requested_quantity: number;
  quality_status?: SalesReturnQualityStatus;
  target_warehouse_code?: string;
  lot_code?: string | null;
  reason?: string | null;
}

export interface CreateSalesReturnDto {
  reason: string;
  note?: string | null;
  target_warehouse_code?: string;
  request_key?: string | null;
  submit?: boolean;
  items: SalesReturnItemInput[];
}

export interface UpdateSalesReturnDto {
  reason?: string;
  note?: string | null;
  target_warehouse_code?: string;
  items?: SalesReturnItemInput[];
}

export interface ApproveSalesReturnItemDto {
  id?: number;
  issue_group_key?: string;
  approved_quantity: number;
}

export interface ApproveSalesReturnDto {
  overdue_exception_reason?: string | null;
  note?: string | null;
  items?: ApproveSalesReturnItemDto[];
}

export interface RejectSalesReturnDto {
  reject_reason: string;
}

export interface CancelSalesReturnDto {
  cancel_reason: string;
}

export interface ReceiveSalesReturnItemDto {
  id?: number;
  issue_group_key?: string;
  received_quantity: number;
  quality_status?: SalesReturnQualityStatus;
  target_warehouse_code?: string;
  lot_code?: string | null;
}

export interface ReceiveSalesReturnDto {
  receive_request_key?: string | null;
  note?: string | null;
  items?: ReceiveSalesReturnItemDto[];
}

export interface SettlementReceiptAllocationInput {
  original_transaction_id: number;
  amount: number;
}

export interface SettleSalesReturnDto {
  settlement_type: 'REFUND' | 'CREDIT' | 'RECEIVABLE_OFFSET';
  amount?: number;
  customer_agreed?: boolean;
  note?: string | null;
  request_key?: string | null;
  allocations?: SettlementReceiptAllocationInput[];
}

export interface HandleSalesReturnVatDto {
  vat_link_id?: number;
  original_ikey?: string;
  action_type:
    | 'ADJUSTMENT'
    | 'REPLACEMENT'
    | 'DELETE_DRAFT'
    | 'RECREATE_DRAFT'
    | 'NOT_APPLICABLE';
  adjustment_ikey?: string | null;
  adjustment_invoice_no?: string | null;
  adjustment_lookup_code?: string | null;
  adjustment_link_view?: string | null;
  sync_easyinvoice?: boolean;
  note?: string | null;
}
