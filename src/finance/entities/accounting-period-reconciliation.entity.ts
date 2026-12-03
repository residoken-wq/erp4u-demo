import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
} from 'typeorm';
import { AccountingPeriod } from './accounting-period.entity';
import { CashAccount } from './cash-account.entity';

@Entity('accounting_period_reconciliations')
@Unique('UQ_accounting_period_reconciliations_period_account', [
  'period_id',
  'cash_account_id',
])
export class AccountingPeriodReconciliation {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_accounting_period_reconciliations_id' })
  id: number;

  @ManyToOne(() => AccountingPeriod, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'period_id', foreignKeyConstraintName: 'FK_period_recon_period' })
  period: AccountingPeriod;

  @Column({ type: 'int' })
  period_id: number;

  @ManyToOne(() => CashAccount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'cash_account_id', foreignKeyConstraintName: 'FK_period_recon_account' })
  cash_account: CashAccount;

  @Column({ type: 'int' })
  cash_account_id: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  book_opening_balance: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  book_inflow: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  book_outflow: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  book_closing_balance: number;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  actual_closing_balance: number | null;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  difference_amount: number | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  reconciled_by: string | null;

  @Column({ type: 'timestamp', nullable: true })
  reconciled_at: Date | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
