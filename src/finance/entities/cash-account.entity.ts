import {
  Entity,
  Unique,
  Check,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CashAccountType } from '../cash-account.utils';

@Entity('cash_accounts')
@Unique('UQ_cash_accounts_code', ['code'])
@Check('CHK_cash_accounts_type', "\"type\" IN ('CASH', 'BANK', 'UNCLASSIFIED')")
export class CashAccount {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_cash_accounts_id' })
  id: number;

  @Column({ type: 'varchar', length: 64 })
  code: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 24, default: 'CASH' })
  type: CashAccountType;

  @Column({ type: 'varchar', length: 150, nullable: true })
  bank_name: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  account_number: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  account_holder: string | null;

  @Column({ type: 'numeric', precision: 15, scale: 2, default: 0 })
  initial_balance: number;

  @Column({ default: false })
  is_system: boolean;

  @Column({ default: true })
  is_active: boolean;

  @Column({ default: false })
  is_default: boolean;

  @Column({ type: 'int', default: 100 })
  sort_order: number;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', nullable: true })
  created_by: string | null;

  @Column({ type: 'varchar', nullable: true })
  updated_by: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
