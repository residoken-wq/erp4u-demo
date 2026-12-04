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
import { SalesDeliveryItem } from './sales-delivery-item.entity';
import { SalesDelivery } from './sales-delivery.entity';
import { SalesOrderItem } from './sales-order-item.entity';
import { SalesReturn } from './sales-return.entity';
import { SalesReturnQualityStatus } from './sales-return-stock-line.entity';

@Entity('sales_return_items')
@Index(['sales_return_id'])
@Index(['sales_order_item_id'])
@Index(['sales_delivery_item_id'])
@Index(['issue_group_key'])
@Check(`"requested_quantity" > 0`)
@Check(`"approved_quantity" >= 0`)
@Check(`"received_quantity" >= 0`)
@Check(`"approved_quantity" <= "requested_quantity"`)
@Check(`"received_quantity" <= "approved_quantity"`)
@Check(
  `"quality_status" IN ('GOOD', 'DEFECTIVE', 'SCRAP', 'QUARANTINE')`,
)
@Check(`"unit_price" >= 0`)
@Check(`"discount_amount" >= 0`)
@Check(`"vat_rate" >= 0`)
@Check(`"vat_amount" >= 0`)
@Check(`"pre_tax_amount" >= 0`)
@Check(`"line_total" >= 0`)
@Check(`"reversed_cost_amount" >= 0`)
export class SalesReturnItem {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => SalesReturn, (ret) => ret.items, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_return_id' })
  sales_return: SalesReturn;

  @Column({ type: 'int' })
  sales_return_id: number;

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

  @Column({ type: 'varchar', length: 120 })
  issue_group_key: string;

  @ManyToOne(() => Product, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product: Product | null;

  @Column({ type: 'int', nullable: true })
  product_id: number | null;

  @Column({ type: 'varchar', length: 100 })
  sku: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  product_name: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  unit: string | null;

  @Column({ type: 'boolean', default: false })
  is_combo: boolean;

  @Column('decimal', { precision: 15, scale: 2 })
  requested_quantity: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  approved_quantity: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  received_quantity: number;

  @Column({ type: 'varchar', length: 30, default: 'GOOD' })
  quality_status: SalesReturnQualityStatus;

  @Column({ type: 'varchar', length: 50, default: 'KHO_TP' })
  target_warehouse_code: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  lot_code: string | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  unit_price: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  discount_amount: number;

  @Column('decimal', { precision: 5, scale: 2, default: 0 })
  vat_rate: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  vat_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  pre_tax_amount: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  line_total: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  reversed_cost_amount: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
