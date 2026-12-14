import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

export type InventoryAdjustmentRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

/**
 * Phiếu đề nghị điều chỉnh tồn chờ duyệt (khi bật INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL).
 * Chỉ ghi tồn khi được duyệt.
 */
@Entity('inventory_adjustment_requests')
@Unique('UQ_inventory_adjustment_requests_code', ['code'])
@Check('CHK_inventory_adjustment_requests_status', `"status" IN ('PENDING', 'APPROVED', 'REJECTED')`)
@Check('CHK_inventory_adjustment_requests_type', `"adjust_type" IN ('IMPORT', 'EXPORT')`)
@Index('IDX_inventory_adjustment_requests_status', ['status'])
@Index('UQ_inventory_adjustment_requests_client_request_id', ['client_request_id'], {
  unique: true,
  where: '"client_request_id" IS NOT NULL',
})
export class InventoryAdjustmentRequest {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_inventory_adjustment_requests_id' })
  id: number;

  @Column({ type: 'varchar', length: 40 })
  code: string;

  @Column({ type: 'varchar', length: 10 })
  adjust_type: 'IMPORT' | 'EXPORT';

  @Column({ type: 'varchar', length: 16 })
  item_type: 'PRODUCT' | 'MATERIAL';

  @Column({ type: 'int' })
  item_id: number;

  @Column({ type: 'varchar', length: 50 })
  warehouse_code: string;

  @Column('decimal', { precision: 15, scale: 2 })
  quantity: number;

  /** Lý do điều chỉnh (bắt buộc) */
  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  ref: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 16, default: 'PENDING' })
  status: InventoryAdjustmentRequestStatus;

  @Column({ type: 'int', nullable: true })
  requested_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  requested_by: string | null;

  @Column({ type: 'int', nullable: true })
  decided_by_user_id: number | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  decided_by: string | null;

  @Column({ type: 'timestamp', nullable: true })
  decided_at: Date | null;

  /** Ghi chú khi duyệt / lý do từ chối */
  @Column({ type: 'text', nullable: true })
  decision_note: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  /** Tồn hệ thống của kho + mặt hàng tại thời điểm lập phiếu */
  @Column('decimal', { precision: 15, scale: 2, nullable: true })
  stock_at_request: number | null;

  /** Khoá idempotency do client gửi khi lập phiếu */
  @Column({ type: 'varchar', length: 64, nullable: true })
  client_request_id: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  client_request_fingerprint: string | null;

  /** Phiếu kiểm kê sinh ra phiếu điều chỉnh này (chốt kiểm kê ở chế độ duyệt); NULL với phiếu nhập tay */
  @Column({ type: 'int', nullable: true })
  source_stocktake_voucher_id: number | null;
}
