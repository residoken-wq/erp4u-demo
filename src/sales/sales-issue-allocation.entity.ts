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
import { Product } from '../products/product.entity';
import { SalesDelivery } from './sales-delivery.entity';
import { SalesDeliveryItem } from './sales-delivery-item.entity';
import { SalesOrder } from './sales-order.entity';
import { SalesOrderItem } from './sales-order-item.entity';

export type SalesIssueSourceType = 'DELIVERY' | 'POS' | 'LEGACY_BACKFILL';
export type SalesIssueReconciliationStatus =
  | 'MATCHED'
  | 'NEEDS_RECONCILIATION'
  | 'RECONCILED';

@Entity('sales_issue_allocations')
@Index(['sales_order_id', 'reconciliation_status'])
@Index(['sales_order_item_id'])
@Index(['sales_delivery_id'])
@Index(['sales_delivery_item_id'])
@Index(['component_product_id'])
@Index(['stock_history_id'])
@Index(['issue_group_key'])
@Check(`"sold_quantity" > 0`)
@Check(`"component_quantity" > 0`)
@Check(`"combo_ratio" > 0`)
@Check(`"allocated_cost_total" >= 0`)
@Check(
  `"source_type" IN ('DELIVERY', 'POS', 'LEGACY_BACKFILL')`,
)
@Check(
  `"reconciliation_status" IN ('MATCHED', 'NEEDS_RECONCILIATION', 'RECONCILED')`,
)
export class SalesIssueAllocation {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 160, unique: true })
  allocation_key: string;

  @Column({ type: 'varchar', length: 120, nullable: true })
  issue_group_key: string | null;

  @ManyToOne(() => SalesOrder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_order_id' })
  sales_order: SalesOrder;

  @Column({ type: 'int' })
  sales_order_id: number;

  @ManyToOne(() => SalesOrderItem, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_order_item_id' })
  sales_order_item: SalesOrderItem | null;

  @Column({ type: 'int', nullable: true })
  sales_order_item_id: number | null;

  @ManyToOne(() => SalesDelivery, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_delivery_id' })
  sales_delivery: SalesDelivery | null;

  @Column({ type: 'int', nullable: true })
  sales_delivery_id: number | null;

  @ManyToOne(() => SalesDeliveryItem, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_delivery_item_id' })
  sales_delivery_item: SalesDeliveryItem | null;

  @Column({ type: 'int', nullable: true })
  sales_delivery_item_id: number | null;

  @Column({ type: 'varchar', length: 30, default: 'DELIVERY' })
  source_type: SalesIssueSourceType;

  @Column({ type: 'varchar', length: 100 })
  sold_sku: string;

  @ManyToOne(() => Product, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sold_product_id' })
  sold_product: Product | null;

  @Column({ type: 'int', nullable: true })
  sold_product_id: number | null;

  @ManyToOne(() => Product, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'component_product_id' })
  component_product: Product | null;

  @Column({ type: 'int', nullable: true })
  component_product_id: number | null;

  @Column({ type: 'varchar', length: 100 })
  component_sku: string;

  @Column({ type: 'boolean', default: false })
  is_combo_component: boolean;

  @Column('decimal', { precision: 15, scale: 4, default: 1 })
  combo_ratio: number;

  @Column('decimal', { precision: 15, scale: 2 })
  sold_quantity: number;

  @Column('decimal', { precision: 15, scale: 2 })
  component_quantity: number;

  @Column({ type: 'varchar', length: 50, default: 'KHO_TP' })
  warehouse_code: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  lot_code: string | null;

  @Column({ type: 'int', nullable: true })
  stock_history_id: number | null;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  sold_unit_cost: number;

  @Column('decimal', { precision: 15, scale: 4, default: 0 })
  component_unit_cost: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  allocated_cost_total: number;

  @Column({ type: 'varchar', length: 30, default: 'MATCHED' })
  reconciliation_status: SalesIssueReconciliationStatus;

  @Column({ type: 'text', nullable: true })
  reconciliation_note: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
