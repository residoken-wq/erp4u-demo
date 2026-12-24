import {
  Check,
  ForeignKey,
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { GoodsReceipt } from './goods-receipt.entity';
import { GoodsReceiptItem } from './goods-receipt-item.entity';

@Entity('production_order_receipt_allocations')
@Check('CHK_prod_order_receipt_alloc_qty', `"allocated_quantity" > 0`)
@ForeignKey('ProductionOrder', ['production_order_id'], ['id'], {
  name: 'FK_prod_order_receipt_alloc_order',
  onDelete: 'CASCADE',
})
@Index('UQ_prod_order_receipt_alloc', ['production_order_id', 'goods_receipt_item_id'], {
  unique: true,
})
@Index('IDX_prod_order_receipt_alloc_order', ['production_order_id'])
@Index('IDX_prod_order_receipt_alloc_receipt', ['goods_receipt_id'])
@Index('IDX_prod_order_receipt_alloc_item', ['goods_receipt_item_id'])
export class ProductionOrderReceiptAllocation {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_prod_order_receipt_alloc_id' })
  id: number;

  @Column({ type: 'integer' })
  production_order_id: number;

  @ManyToOne(() => GoodsReceipt, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goods_receipt_id', foreignKeyConstraintName: 'FK_prod_order_receipt_alloc_receipt' })
  receipt: GoodsReceipt;

  @Column({ type: 'integer' })
  goods_receipt_id: number;

  @ManyToOne(() => GoodsReceiptItem, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goods_receipt_item_id', foreignKeyConstraintName: 'FK_prod_order_receipt_alloc_item' })
  receipt_item: GoodsReceiptItem;

  @Column({ type: 'integer' })
  goods_receipt_item_id: number;

  @Column({ type: 'integer' })
  product_id: number;

  @Column('decimal', { precision: 15, scale: 2 })
  allocated_quantity: number;

  @CreateDateColumn()
  created_at: Date;

  @Column({ type: 'numeric', precision: 20, scale: 4, nullable: true })
  allocated_cost: number | null;

  @Column({ type: 'varchar', nullable: true })
  cost_status: string | null;
}
