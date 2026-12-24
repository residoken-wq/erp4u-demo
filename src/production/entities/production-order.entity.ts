import type { CostSnapshot } from '../../common/cost-snapshot/snapshot';
import { Entity, Column, PrimaryGeneratedColumn, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn, OneToMany, Index } from 'typeorm';
import { Product } from '../../products/product.entity';
import { ProductionFulfillmentOrder } from '../../planning/pfo.entity';
import { WorkOrder } from '../work-order.entity';
import type { ProductionBomLine } from '../../common/utils/production-bom';

export interface ProductionOrderCostSnapshotLine {
  material_id: number;
  /** Mã phiếu xuất NPL (hoặc mã tham chiếu phiếu nhập trả khi qty âm) */
  reference_code: string | null;
  goods_issue_item_id: number | null;
  qty: number;
  unit_cost: number;
  amount: number;
  /** STOCK_HISTORY: đơn giá ghi lúc xuất; MATERIAL_CURRENT: thiếu giá lúc xuất, dùng giá NPL hiện tại */
  cost_source: 'STOCK_HISTORY' | 'MATERIAL_CURRENT';
  stock_history_id?: number | null;
  estimated_amount?: number | null;
}

export interface ProductionOrderCostSnapshot {
  /** 1: bản cũ (chỉ có giá thành định mức toàn bộ); 2: thêm định mức vật tư / đơn vị; 3: phân bổ theo chứng từ */
  version: 1 | 2 | 3;
  settlement?: import('../../common/cost-snapshot/settlement').Settlement;
  captured_at: string;
  product_id: number;
  /** Giá thành định mức toàn bộ (Product.cost_price) trước khi lần hoàn tất này cập nhật giá */
  standard_unit_cost: number;
  /** v2: định mức vật tư / đơn vị = BOM của lệnh × giá NPL lúc hoàn tất; null khi không tính được */
  standard_material_unit_cost?: number | null;
  /** v2: nguồn BOM dùng tính định mức vật tư */
  standard_material_source?: 'STANDARD_COST_SNAPSHOT' | 'ORDER_BOM_SNAPSHOT' | 'PRODUCT_BOM' | null;
  issued_material_cost: number;
  returned_material_cost: number;
  materials: ProductionOrderCostSnapshotLine[];
  returns: ProductionOrderCostSnapshotLine[];
}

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

  // --- GOLIVE-FIX18: Giá thành thực tế chốt khi hoàn tất (chỉ để đối chiếu, không đổi giá định mức) ---
  @Column({ type: 'numeric', precision: 18, scale: 4, nullable: true })
  actual_material_cost: number | null;

  @Column({ type: 'numeric', precision: 15, scale: 2, nullable: true })
  actual_quantity: number | null;

  @Column({ type: 'numeric', precision: 18, scale: 4, nullable: true })
  actual_unit_cost: number | null;

  @Column({ type: 'jsonb', nullable: true })
  cost_snapshot: ProductionOrderCostSnapshot | null;

  @Column({ type: 'jsonb', nullable: true })
  standard_cost_snapshot: CostSnapshot | null;
}
