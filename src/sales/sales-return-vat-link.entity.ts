import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { SalesOrder } from './sales-order.entity';
import { SalesReturn } from './sales-return.entity';

export type SalesReturnVatLinkType = 'ISSUED' | 'DRAFT';

export type SalesReturnVatHandlingStatus =
  | 'NEEDS_ACTION'
  | 'DRAFT_NEEDS_UPDATE'
  | 'WAITING_SYNC'
  | 'RESOLVED'
  | 'NOT_APPLICABLE';

export type SalesReturnVatActionType =
  | 'ADJUSTMENT'
  | 'REPLACEMENT'
  | 'DELETE_DRAFT'
  | 'RECREATE_DRAFT'
  | 'NOT_APPLICABLE';

@Entity('sales_return_vat_links')
@Index(['sales_return_id'])
@Index(['sales_order_id', 'handling_status'])
@Check(`"link_type" IN ('ISSUED', 'DRAFT')`)
@Check(
  `"handling_status" IN ('NEEDS_ACTION', 'DRAFT_NEEDS_UPDATE', 'WAITING_SYNC', 'RESOLVED', 'NOT_APPLICABLE')`,
)
@Check(
  `"action_type" IS NULL OR "action_type" IN ('ADJUSTMENT', 'REPLACEMENT', 'DELETE_DRAFT', 'RECREATE_DRAFT', 'NOT_APPLICABLE')`,
)
@Check(`"returned_pre_tax_amount" >= 0`)
@Check(`"returned_vat_amount" >= 0`)
@Check(`"returned_total_amount" >= 0`)
export class SalesReturnVatLink {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => SalesReturn, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_return_id' })
  sales_return: SalesReturn;

  @Column({ type: 'int' })
  sales_return_id: number;

  @ManyToOne(() => SalesOrder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_order_id' })
  sales_order: SalesOrder;

  @Column({ type: 'int' })
  sales_order_id: number;

  @Column({ type: 'varchar', length: 120 })
  original_ikey: string;

  @Column({ type: 'varchar', length: 80, nullable: true })
  original_invoice_no: string | null;

  @Column({ type: 'int', default: 0 })
  original_invoice_status: number;

  @Column({ type: 'varchar', length: 30, default: 'ISSUED' })
  link_type: SalesReturnVatLinkType;

  @Column({ type: 'varchar', length: 40, default: 'NEEDS_ACTION' })
  handling_status: SalesReturnVatHandlingStatus;

  @Column({ type: 'varchar', length: 30, nullable: true })
  action_type: SalesReturnVatActionType | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  adjustment_ikey: string | null;

  @Column({ type: 'varchar', length: 80, nullable: true })
  adjustment_invoice_no: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  adjustment_lookup_code: string | null;

  @Column({ type: 'text', nullable: true })
  adjustment_link_view: string | null;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  returned_pre_tax_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  returned_vat_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  returned_total_amount: number;

  @Column({ type: 'varchar', length: 180, unique: true })
  link_key: string;

  @Column({ type: 'text', nullable: true })
  sync_error: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'int', nullable: true })
  handled_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  handled_by_name: string | null;

  @Column({ type: 'timestamp', nullable: true })
  handled_at: Date | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
