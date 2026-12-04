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
import { SalesIssueAllocation } from './sales-issue-allocation.entity';
import { SalesOrder } from './sales-order.entity';
import { SalesReturn } from './sales-return.entity';
import { SalesReturnItem } from './sales-return-item.entity';

export type SalesReturnLedgerStatus =
  | 'RESERVED'
  | 'RECEIVED'
  | 'RELEASED'
  | 'CANCELLED';

export type SalesReturnQualityStatus =
  | 'GOOD'
  | 'DEFECTIVE'
  | 'SCRAP'
  | 'QUARANTINE';

@Entity('sales_return_stock_lines')
@Index(['sales_order_id', 'ledger_status'])
@Index(['issue_allocation_id', 'ledger_status'])
@Index(['sales_return_id'])
@Index(['sales_return_item_id'])
@Index(['stock_history_id'])
@Check(`"sold_quantity_equivalent" > 0`)
@Check(`"component_quantity" > 0`)
@Check(`"reversed_cost_amount" >= 0`)
@Check(
  `"ledger_status" IN ('RESERVED', 'RECEIVED', 'RELEASED', 'CANCELLED')`,
)
@Check(
  `"quality_status" IN ('GOOD', 'DEFECTIVE', 'SCRAP', 'QUARANTINE')`,
)
export class SalesReturnStockLine {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => SalesOrder, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_order_id' })
  sales_order: SalesOrder;

  @Column({ type: 'int' })
  sales_order_id: number;

  @ManyToOne(() => SalesReturn, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_return_id', foreignKeyConstraintName: 'FK_sales_return_stock_lines_return_id' })
  sales_return: SalesReturn | null;

  @Column({ type: 'int', nullable: true })
  sales_return_id: number | null;

  @ManyToOne(() => SalesReturnItem, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sales_return_item_id', foreignKeyConstraintName: 'FK_sales_return_stock_lines_return_item_id' })
  sales_return_item: SalesReturnItem | null;

  @Column({ type: 'int', nullable: true })
  sales_return_item_id: number | null;

  @ManyToOne(() => SalesIssueAllocation, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'issue_allocation_id' })
  issue_allocation: SalesIssueAllocation;

  @Column({ type: 'int' })
  issue_allocation_id: number;

  @ManyToOne(() => Product, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product: Product | null;

  @Column({ type: 'int', nullable: true })
  product_id: number | null;

  @Column({ type: 'varchar', length: 100 })
  sku: string;

  @Column('decimal', { precision: 15, scale: 2 })
  sold_quantity_equivalent: number;

  @Column('decimal', { precision: 15, scale: 2 })
  component_quantity: number;

  @Column({ type: 'varchar', length: 30, default: 'RECEIVED' })
  ledger_status: SalesReturnLedgerStatus;

  @Column({ type: 'varchar', length: 50, default: 'KHO_TP' })
  target_warehouse_code: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  lot_code: string | null;

  @Column({ type: 'varchar', length: 30, default: 'GOOD' })
  quality_status: SalesReturnQualityStatus;

  @Column({ type: 'int', nullable: true })
  stock_history_id: number | null;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  reversed_cost_amount: number;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
