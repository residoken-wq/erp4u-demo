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
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import type { PosShiftCashMovement } from './pos-shift-cash-movement.entity';

export type PosShiftStatus = 'OPEN' | 'CLOSED';

export interface PosShiftDenomination {
  denomination: number;
  count: number;
}

@Entity('pos_shifts')
@Unique('UQ_pos_shifts_shift_code', ['shift_code'])
@Index('UQ_pos_shifts_open_cashier', ['cashier_id'], {
  unique: true,
  where: `"status" = 'OPEN'`,
})
@Index('UQ_pos_shifts_open_register', ['register_code'], {
  unique: true,
  where: `"status" = 'OPEN'`,
})
@Index('UQ_pos_shifts_close_request_key', ['close_request_key'], {
  unique: true,
  where: `"close_request_key" IS NOT NULL`,
})
@Index('IDX_pos_shifts_business_date', ['business_date', 'status'])
@Index('IDX_pos_shifts_cashier_id', ['cashier_id', 'opened_at'])
@Check('CHK_pos_shifts_status', `"status" IN ('OPEN', 'CLOSED')`)
@Check('CHK_pos_shifts_opening_cash', `"opening_cash" >= 0`)
@Check(
  'CHK_pos_shifts_actual_cash',
  `"actual_cash" IS NULL OR "actual_cash" >= 0`,
)
export class PosShift {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_pos_shifts_id' })
  id: number;

  @Column({ type: 'varchar', length: 40 })
  shift_code: string;

  @Column({ type: 'varchar', length: 50, default: 'QUAY-01' })
  register_code: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'cashier_id',
    foreignKeyConstraintName: 'FK_pos_shifts_cashier',
  })
  cashier: User;

  @Column({ type: 'int' })
  cashier_id: number;

  @ManyToOne('CashAccount', { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'cash_account_id',
    foreignKeyConstraintName: 'FK_pos_shifts_cash_account',
  })
  cash_account: any;

  @Column({ type: 'int' })
  cash_account_id: number;

  @Column({ type: 'date' })
  business_date: string;

  @Column({ type: 'varchar', length: 16, default: 'OPEN' })
  status: PosShiftStatus;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  opening_cash: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  cash_in_total: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  cash_out_total: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  expected_cash: number | null;

  @Column({ type: 'jsonb', nullable: true })
  return_summary_snapshot: {
    cash_refunds_total: number;
    refunds_total: number;
    returns_count: number;
    returns_total: number;
  } | null;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  actual_cash: number | null;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  difference_amount: number | null;

  @Column({ type: 'jsonb', nullable: true })
  denominations: PosShiftDenomination[] | null;

  @Column({ type: 'text', nullable: true })
  opening_note: string | null;

  @Column({ type: 'text', nullable: true })
  closing_note: string | null;

  @Column({ type: 'timestamp', default: () => 'now()' })
  opened_at: Date;

  @Column({ type: 'timestamp', nullable: true })
  closed_at: Date | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'closed_by_id',
    foreignKeyConstraintName: 'FK_pos_shifts_closed_by',
  })
  closed_by: User | null;

  @Column({ type: 'int', nullable: true })
  closed_by_id: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  close_request_key: string | null;

  @ManyToOne('Transaction', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'difference_transaction_id',
    foreignKeyConstraintName: 'FK_pos_shifts_difference_transaction',
  })
  difference_transaction: any;

  @Column({ type: 'int', nullable: true })
  difference_transaction_id: number | null;

  @OneToMany('PosShiftCashMovement', (movement: any) => movement.pos_shift)
  cash_movements: PosShiftCashMovement[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
