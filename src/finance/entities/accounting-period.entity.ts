import type { LedgerAccountSnapshot } from '../cash-account.utils';
import {
  Entity,
  Unique,
  Check,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export type AccountingPeriodStatus = 'OPEN' | 'LOCKED';

@Entity('accounting_periods')
@Unique('UQ_accounting_periods_key', ['period_key'])
@Check('CHK_accounting_periods_status', "\"status\" IN ('OPEN', 'LOCKED')")
@Check('CHK_accounting_periods_month', '"month" >= 1 AND "month" <= 12')
export class AccountingPeriod {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_accounting_periods_id' })
  id: number;

  @Column({ type: 'varchar', length: 7 })
  period_key: string; // YYYY-MM

  @Column({ type: 'int' })
  year: number;

  @Column({ type: 'int' })
  month: number;

  @Column({ type: 'varchar', length: 16, default: 'OPEN' })
  status: AccountingPeriodStatus;

  @Column({ type: 'timestamp', nullable: true })
  locked_at: Date | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  locked_by: string | null;

  @Column({ type: 'int', nullable: true })
  locked_by_id: number | null;

  @Column({ type: 'text', nullable: true })
  lock_note: string | null;

  @Column({ type: 'timestamp', nullable: true })
  reopened_at: Date | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  reopened_by: string | null;

  @Column({ type: 'int', nullable: true })
  reopened_by_id: number | null;

  @Column({ type: 'text', nullable: true })
  reopen_reason: string | null;


  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @Column({ type: 'jsonb', nullable: true })
  ledger_snapshot: LedgerAccountSnapshot[] | null;
}
