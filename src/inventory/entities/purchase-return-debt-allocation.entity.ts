import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { PurchaseReturn } from './purchase-return.entity';

/** Phần giảm công nợ NCC của một phiếu trả hàng DEBT_OFFSET được phân bổ cho từng PO lúc tất toán. */
@Entity('purchase_return_debt_allocations')
@Check('CHK_purchase_return_debt_alloc_amount', `"amount" > 0`)
@ForeignKey('PurchaseOrder', ['po_id'], ['id'], {
  name: 'FK_purchase_return_debt_alloc_po',
  onDelete: 'RESTRICT',
})
@Index('UQ_purchase_return_debt_alloc', ['purchase_return_id', 'po_id'], { unique: true })
@Index('IDX_purchase_return_debt_alloc_po', ['po_id'])
export class PurchaseReturnDebtAllocation {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_purchase_return_debt_alloc_id' })
  id: number;

  @Column({ type: 'integer' })
  purchase_return_id: number;

  @ManyToOne(() => PurchaseReturn, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'purchase_return_id',
    foreignKeyConstraintName: 'FK_purchase_return_debt_alloc_return',
  })
  purchase_return: PurchaseReturn;

  @Column({ type: 'integer' })
  po_id: number;

  @Column('decimal', { precision: 18, scale: 2 })
  amount: number;

  @CreateDateColumn()
  created_at: Date;
}
