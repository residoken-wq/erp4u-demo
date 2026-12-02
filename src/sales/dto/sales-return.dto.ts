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
