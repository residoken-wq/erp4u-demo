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
import { Customer } from '../customers/customer.entity';
import { PosShift } from './pos-shifts/pos-shift.entity';
import { SalesOrder } from './sales-order.entity';
import { SalesReturnItem } from './sales-return-item.entity';

export type SalesReturnStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'RECEIVED'
  | 'COMPLETED'
  | 'CANCELLED';

@Entity('sales_returns')
@Index(['sales_order_id', 'status'])
@Index(['status', 'created_at'])
@Index(['customer_id'])
@Check(
  `"status" IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RECEIVED', 'COMPLETED', 'CANCELLED')`,
)
@Check(`"total_requested_amount" >= 0`)
@Check(`"total_received_amount" >= 0`)
@Check(`"total_reversed_cost" >= 0`)
export class SalesReturn {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 60, unique: true })
  return_code: string;

  @ManyToOne(() => SalesOrder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_order_id' })
  sales_order: SalesOrder;

  @Column({ type: 'int' })
  sales_order_id: number;

  @Column({ type: 'varchar', length: 100 })
  order_code: string;

  @ManyToOne(() => Customer, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'customer_id' })
  customer: Customer | null;

  @Column({ type: 'int', nullable: true })
  customer_id: number | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  customer_name: string | null;

  @Column({ type: 'varchar', length: 30, default: 'DRAFT' })
  status: SalesReturnStatus;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 50, default: 'KHO_TP' })
  target_warehouse_code: string;

  @Column({ type: 'varchar', length: 160, nullable: true, unique: true })
  request_key: string | null;

  @Column({ type: 'varchar', length: 160, nullable: true, unique: true })
  receive_request_key: string | null;

  @Column({ type: 'boolean', default: false })
  is_overdue: boolean;

  @Column({ type: 'int', nullable: true })
  return_window_days: number | null;

  @Column({ type: 'text', nullable: true })
  overdue_exception_reason: string | null;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  total_requested_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  total_received_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  total_reversed_cost: number;

  @Column({ type: 'int', nullable: true })
  created_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  created_by_name: string | null;

  @Column({ type: 'int', nullable: true })
  submitted_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  submitted_by_name: string | null;

  @Column({ type: 'timestamp', nullable: true })
  submitted_at: Date | null;

  @Column({ type: 'int', nullable: true })
  approved_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  approved_by_name: string | null;

  @Column({ type: 'timestamp', nullable: true })
  approved_at: Date | null;

  @Column({ type: 'int', nullable: true })
  rejected_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  rejected_by_name: string | null;

  @Column({ type: 'timestamp', nullable: true })
  rejected_at: Date | null;

  @Column({ type: 'text', nullable: true })
  reject_reason: string | null;

  @Column({ type: 'int', nullable: true })
  received_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  received_by_name: string | null;

  @Column({ type: 'timestamp', nullable: true })
  received_at: Date | null;

  @Column({ type: 'text', nullable: true })
  receive_note: string | null;

  @Column({ type: 'int', nullable: true })
  completed_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  completed_by_name: string | null;

  @Column({ type: 'timestamp', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'int', nullable: true })
  cancelled_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  cancelled_by_name: string | null;

  @Column({ type: 'timestamp', nullable: true })
  cancelled_at: Date | null;

  @Column({ type: 'text', nullable: true })
  cancel_reason: string | null;

  @OneToMany(() => SalesReturnItem, (item) => item.sales_return, {
    cascade: true,
  })
  items: SalesReturnItem[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @ManyToOne(() => PosShift, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'pos_shift_id', foreignKeyConstraintName: 'FK_sales_returns_pos_shift' })
  pos_shift: PosShift | null;

  @Index('IDX_sales_returns_pos_shift_id')
  @Column({ type: 'int', nullable: true })
  pos_shift_id: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  request_fingerprint: string | null;
}
