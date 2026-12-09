import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Transaction } from '../../finance/transaction.entity';
import { PosShift } from './pos-shift.entity';

export type PosShiftCashMovementType = 'CASH_IN' | 'CASH_OUT';

@Entity('pos_shift_cash_movements')
@Index('IDX_pos_shift_movements_shift_id', ['pos_shift_id', 'created_at'])
@Index('UQ_pos_shift_movements_request_key', ['pos_shift_id', 'request_key'], {
  unique: true,
  where: `"request_key" IS NOT NULL`,
})
@Check('CHK_pos_shift_movements_type', `"type" IN ('CASH_IN', 'CASH_OUT')`)
@Check('CHK_pos_shift_movements_amount', `"amount" > 0`)
export class PosShiftCashMovement {
  @PrimaryGeneratedColumn({
    primaryKeyConstraintName: 'PK_pos_shift_cash_movements_id',
  })
  id: number;

  @ManyToOne(() => PosShift, (shift) => shift.cash_movements, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'pos_shift_id',
    foreignKeyConstraintName: 'FK_pos_shift_movements_shift',
  })
  pos_shift: PosShift;

  @Column({ type: 'int' })
  pos_shift_id: number;

  @Column({ type: 'varchar', length: 16 })
  type: PosShiftCashMovementType;

  @Column({ type: 'numeric', precision: 15, scale: 2 })
  amount: number;

  @Column({ type: 'text' })
  reason: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'created_by_id',
    foreignKeyConstraintName: 'FK_pos_shift_movements_created_by',
  })
  created_by: User;

  @Column({ type: 'int' })
  created_by_id: number;

  @Column({ type: 'varchar', length: 64, nullable: true })
  request_key: string | null;

  @ManyToOne(() => Transaction, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'transaction_id',
    foreignKeyConstraintName: 'FK_pos_shift_movements_transaction',
  })
  transaction: Transaction | null;

  @Column({ type: 'int', nullable: true })
  transaction_id: number | null;

  @CreateDateColumn()
  created_at: Date;
}
