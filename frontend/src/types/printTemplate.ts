export type PaperSize = 'A4' | 'A4_LANDSCAPE' | 'A5' | 'A5_LANDSCAPE' | 'K80' | 'K57';
export type PrintDocType = 'QUOTATION' | 'SALES_INVOICE' | 'POS_RECEIPT';
export type BlockType =
  | 'logo' | 'company_info' | 'customer_info' | 'doc_title' | 'doc_meta'
  | 'items_table' | 'totals' | 'vietqr' | 'notes' | 'signatures'
  | 'text' | 'image' | 'divider' | 'spacer';
export interface PrintBlock { id: string; type: BlockType; props: Record<string, unknown>; }
export interface PrintColumn { id: string; span: number; /* lưới 12, tổng span 1 hàng = 12 */ blocks: PrintBlock[]; }
export interface PrintRow { id: string; columns: PrintColumn[]; keep_together?: boolean; }
export interface PrintTemplateSchema {
  version: 1;
  paper: PaperSize;
  margin_mm: { top: number; right: number; bottom: number; left: number };
  font: { family: 'sans' | 'serif' | 'mono'; size_pt: number };
  primary_color?: string; // #RRGGBB
  rows: PrintRow[];
}
