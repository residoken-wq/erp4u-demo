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
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { GoodsIssueItem } from './goods-issue-item.entity';
import { GoodsReceiptItem } from './goods-receipt-item.entity';
import { PurchaseReturn } from './purchase-return.entity';

@Entity('purchase_return_items')
@Index(['return_id'])
@Index(['child_po_id'])
@Index(['po_item_id'])
@Index(['goods_receipt_item_id'])
@Index(['goods_issue_item_id'])
@Check(`"quantity" > 0`)
@Check(`"unit_price" >= 0`)
@Check(`"subtotal" >= 0`)
export class PurchaseReturnItem {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => PurchaseReturn, (ret) => ret.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'return_id' })
  purchase_return: PurchaseReturn;

  @Column({ type: 'int' })
  return_id: number;

  @ManyToOne(() => PurchaseOrder, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'child_po_id' })
  child_po: PurchaseOrder | null;

  @Column({ type: 'int', nullable: true })
  child_po_id: number | null;

  @ManyToOne(() => PurchaseOrderItem, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'po_item_id' })
  po_item: PurchaseOrderItem | null;

  @Column({ type: 'int', nullable: true })
  po_item_id: number | null;

  @ManyToOne(() => GoodsReceiptItem, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'goods_receipt_item_id' })
  goods_receipt_item: GoodsReceiptItem | null;

  @Column({ type: 'int', nullable: true })
  goods_receipt_item_id: number | null;

  @ManyToOne(() => GoodsIssueItem, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'goods_issue_item_id' })
  goods_issue_item: GoodsIssueItem | null;

  @Column({ type: 'int', nullable: true })
  goods_issue_item_id: number | null;

  @ManyToOne(() => Material, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'material_id' })
  material: Material | null;

  @Column({ type: 'int', nullable: true })
  material_id: number | null;

  @ManyToOne(() => Product, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product: Product | null;

  @Column({ type: 'int', nullable: true })
  product_id: number | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  warehouse_code: string | null;

  @Column('decimal', { precision: 15, scale: 3 })
  quantity: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  unit_price: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  subtotal: number;

  @Column({ type: 'jsonb', nullable: true })
  packing_data: any;

  @Column({ type: 'int', nullable: true })
  stock_history_id: number | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @Column('decimal', { precision: 8, scale: 4, nullable: true })
  source_vat_rate: number | null;

  @Column({ type: 'text', nullable: true })
  valuation_document: string | null;
}
