import { Entity, Column, PrimaryGeneratedColumn, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn, OneToMany, Index } from 'typeorm';
import { Product } from '../../products/product.entity';
import { ProductionFulfillmentOrder } from '../../planning/pfo.entity';
import { WorkOrder } from '../work-order.entity';
import type { ProductionBomLine } from '../../common/utils/production-bom';

@Entity('production_orders')
@Index('IDX_production_orders_pfo_id', ['pfo_id'])
export class ProductionOrder {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  code: string;

  @ManyToOne(() => Product)
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column()
  product_id: number;

  // --- MỚI: Liên kết Kế hoạch SX ---
  @ManyToOne(() => ProductionFulfillmentOrder, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'pfo_id' })
  pfo: ProductionFulfillmentOrder;

  @Column({ nullable: true })
  pfo_id: number;

  // --- MỚI: Truy vết đơn hàng gốc ---
  @Column({ nullable: true })
  sales_order_code: string;

  // --- MỚI: NCC gia công chính (nếu có) ---
  @Column({ nullable: true })
  assigned_supplier_id: number;

  @Column('decimal', { precision: 15, scale: 2 })
  quantity: number;

  @Column({ type: 'date' })
  start_date: string;

  @Column({ type: 'date' })
  due_date: string;

  @Column({ default: 'PLANNED' }) // PLANNED, IN_PROGRESS, COMPLETED, CANCELLED
  status: string;

  // --- MỚI: Work Orders (tracking từng công đoạn) ---
  @OneToMany(() => WorkOrder, wo => wo.production_order)
  work_orders: WorkOrder[];

  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;

  @Column('decimal', { precision: 15, scale: 2, nullable: true })
  actual_received_quantity: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  completed_warehouse_code: string | null;

  @Column({ type: 'varchar', nullable: true })
  completed_by: string | null;

  @Column({ type: 'integer', nullable: true })
  completed_by_id: number | null;

  @Column({ type: 'timestamp', nullable: true })
  completed_at: Date | null;

  @Column({ type: 'integer', nullable: true })
  completion_stock_history_id: number | null;

  @Column({ type: 'integer', nullable: true })
  completion_receipt_id: number | null;

  @Index('UQ_production_orders_completion_idempotency_key', {
    unique: true,
    where: '"completion_idempotency_key" IS NOT NULL',
  })
  @Column({ type: 'varchar', length: 100, nullable: true })
  completion_idempotency_key: string | null;

  @Column({ type: 'text', nullable: true })
  completion_note: string | null;

  @Column({ type: 'jsonb', nullable: true })
  bom_snapshot: ProductionBomLine[] | null;

  @Column({ type: 'text', nullable: true })
  cancellation_reason: string | null;

  @Column({ type: 'varchar', nullable: true })
  cancelled_by: string | null;

  @Column({ type: 'integer', nullable: true })
  cancelled_by_id: number | null;

  @Column({ type: 'timestamp', nullable: true })
  cancelled_at: Date | null;
}
