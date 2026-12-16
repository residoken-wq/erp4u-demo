import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { GoodsIssue } from './goods-issue.entity';
import { GoodsReceipt } from './goods-receipt.entity';
import { PurchaseReturnItem } from './purchase-return-item.entity';

export type PurchaseReturnType =
  | 'VENDOR_RETURN'
  | 'OUTSOURCING_MATERIAL_RETURN';

export type PurchaseReturnStatus =
  | 'DRAFT'
  | 'PENDING_STOCK'
  | 'STOCK_CONFIRMED'
  | 'COMPLETED'
  | 'CANCELLED';

export type PurchaseReturnSettlementMethod =
  | 'DEBT_OFFSET'
  | 'CASH_REFUND'
  | 'NPL_RETURN_ONLY';

@Entity('purchase_returns')
@Index(['po_id', 'status'])
@Index(['goods_receipt_id'])
@Index(['goods_issue_id'])
@Index(['supplier_id', 'status'])
@Index(['status', 'created_at'])
@Index('UQ_purchase_returns_settle_request_key', ['settle_request_key'], {
  unique: true,
  where: '"settle_request_key" IS NOT NULL',
})
@Check(
  `"return_type" IN ('VENDOR_RETURN', 'OUTSOURCING_MATERIAL_RETURN')`,
)
@Check(
  `"status" IN ('DRAFT', 'PENDING_STOCK', 'STOCK_CONFIRMED', 'COMPLETED', 'CANCELLED')`,
)
@Check(
  `"settlement_method" IN ('DEBT_OFFSET', 'CASH_REFUND', 'NPL_RETURN_ONLY')`,
)
@Check(`"total_goods_amount" >= 0`)
@Check(`"shipping_fee_refund" >= 0`)
@Check(`"total_amount" >= 0`)
@Check(`"refund_amount" >= 0`)
@Check(`"debt_reduced_amount" >= 0`)
export class PurchaseReturn {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 50, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 40 })
  return_type: PurchaseReturnType;

  @Column({ type: 'varchar', length: 30, default: 'DRAFT' })
  status: PurchaseReturnStatus;

  @ManyToOne(() => PurchaseOrder, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'po_id' })
  purchase_order: PurchaseOrder | null;

  @Column({ type: 'int', nullable: true })
  po_id: number | null;

  @ManyToOne(() => GoodsReceipt, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'goods_receipt_id' })
  goods_receipt: GoodsReceipt | null;

  @Column({ type: 'int', nullable: true })
  goods_receipt_id: number | null;

  @ManyToOne(() => GoodsIssue, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'goods_issue_id' })
  goods_issue: GoodsIssue | null;

  @Column({ type: 'int', nullable: true })
  goods_issue_id: number | null;

  @Column({ type: 'int', nullable: true })
  pfo_id: number | null;

  @ManyToOne(() => Supplier, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'supplier_id' })
  supplier: Supplier;

  @Column({ type: 'int' })
  supplier_id: number;

  @Column({ type: 'varchar', length: 50, default: 'KHO_NPL' })
  warehouse_code: string;

  @Column({ type: 'varchar', length: 30, default: 'DEBT_OFFSET' })
  settlement_method: PurchaseReturnSettlementMethod;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  total_goods_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  shipping_fee_refund: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  total_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  refund_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  debt_reduced_amount: number;

  @Column({ type: 'int', nullable: true })
  finance_transaction_id: number | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  supplier_vat_adjust_code: string | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'date', nullable: true })
  return_date: string | null;

  @Column({ type: 'boolean', default: false })
  is_overdue: boolean;

  @Column({ type: 'int', default: 30 })
  return_window_days: number;

  @Column({ type: 'text', nullable: true })
  overdue_warning: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true, unique: true })
  request_key: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true, unique: true })
  confirm_request_key: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  created_by: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  submitted_by: string | null;

  @Column({ type: 'timestamp', nullable: true })
  submitted_at: Date | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  confirmed_by: string | null;

  @Column({ type: 'timestamp', nullable: true })
  confirmed_at: Date | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  completed_by: string | null;

  @Column({ type: 'timestamp', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  cancelled_by: string | null;

  @Column({ type: 'timestamp', nullable: true })
  cancelled_at: Date | null;

  @Column({ type: 'text', nullable: true })
  cancel_reason: string | null;

  @OneToMany(() => PurchaseReturnItem, (item) => item.purchase_return, {
    cascade: true,
  })
  items: PurchaseReturnItem[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  // Cơ sở VAT (POST_VAT/PRE_VAT) chốt lúc tạo phiếu trả
  @Column({ type: 'varchar', length: 10, nullable: true })
  vat_basis: 'POST_VAT' | 'PRE_VAT' | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  client_request_fingerprint: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true })
  settle_request_key: string | null;

  // Dấu vân tay nội dung lệnh tất toán (cùng request_key mà nội dung khác -> 409). NULL = dữ liệu cũ.
  @Column({ type: 'varchar', length: 64, nullable: true })
  settle_request_fingerprint: string | null;
}
