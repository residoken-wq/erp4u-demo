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

export type SalesReturnSettlementType =
  | 'REFUND'
  | 'CREDIT'
  | 'RECEIVABLE_OFFSET';

export type SalesReturnSettlementStatus =
  | 'PENDING'
  | 'SETTLED'
  | 'CANCELLED';

@Entity('sales_return_settlements')
@Index(['sales_return_id'])
@Index(['sales_order_id', 'status'])
@Index(['original_transaction_id'])
@Check(
  `"settlement_type" IN ('REFUND', 'CREDIT', 'RECEIVABLE_OFFSET')`,
)
@Check(
  `"status" IN ('PENDING', 'SETTLED', 'CANCELLED')`,
)
@Check(`"amount" >= 0`)
@Check(`"receivable_offset_amount" >= 0`)
export class SalesReturnSettlement {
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

  @Column({ type: 'varchar', length: 30 })
  settlement_type: SalesReturnSettlementType;

  @Column({ type: 'varchar', length: 60, default: 'ORIGINAL' })
  payment_method: string;

  @Column({ type: 'int', nullable: true })
  original_transaction_id: number | null;

  @Column({ type: 'int', nullable: true })
  refund_transaction_id: number | null;

  @Column({ type: 'int', nullable: true })
  customer_credit_id: number | null;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  receivable_offset_amount: number;

  @Column({ type: 'varchar', length: 30, default: 'SETTLED' })
  status: SalesReturnSettlementStatus;

  @Column({ type: 'varchar', length: 180, nullable: true, unique: true })
  idempotency_key: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true })
  request_key: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'int', nullable: true })
  settled_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  settled_by_name: string | null;

  @Column({ type: 'timestamp', nullable: true })
  settled_at: Date | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
