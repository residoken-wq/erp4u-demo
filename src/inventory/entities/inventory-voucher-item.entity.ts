import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { InventoryVoucher } from './inventory-voucher.entity';

@Entity('inventory_voucher_items')
@Index(['voucher_id', 'warehouse_code', 'item_type', 'item_id'], { unique: true })
export class InventoryVoucherItem {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  voucher_id: number;

  @ManyToOne(() => InventoryVoucher, (voucher) => voucher.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'voucher_id' })
  voucher: InventoryVoucher;

  @Column({ length: 64 })
  warehouse_code: string;

  @Column({ type: 'varchar', length: 16 })
  item_type: 'PRODUCT' | 'MATERIAL';

  @Column()
  item_id: number;

  @Column({ type: 'varchar', length: 100, nullable: true })
  item_code: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  item_name: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  unit: string | null;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  quantity: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  unit_cost: number;

  @Column('decimal', { precision: 18, scale: 2, default: 0 })
  total_value: number;

  // Snapshot trước khi chốt (INV-004) hoặc tồn sổ tại thời điểm kiểm kê (INV-021)
  @Column('decimal', { precision: 15, scale: 2, nullable: true })
  book_quantity: number | null;

  // Số đếm thực tế cho kiểm kê (INV-021): null = chưa đếm, 0 = đếm 0
  @Column('decimal', { precision: 15, scale: 2, nullable: true })
  counted_quantity: number | null;

  @Column({ type: 'timestamp', nullable: true })
  snapshot_at: Date | null;

  @Column({ type: 'integer', nullable: true })
  snapshot_history_id: number | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ default: 1 })
  line_no: number;
}
