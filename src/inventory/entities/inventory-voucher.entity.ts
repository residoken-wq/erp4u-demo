import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { InventoryVoucherItem } from './inventory-voucher-item.entity';

export enum InventoryVoucherType {
  OPENING = 'OPENING',
  COUNT = 'COUNT',
}

export enum InventoryVoucherStatus {
  DRAFT = 'DRAFT',
  POSTED = 'POSTED',
  CANCELLED = 'CANCELLED',
}

@Entity('inventory_vouchers')
@Index(['voucher_type', 'status'])
@Index(['warehouse_code'])
export class InventoryVoucher {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true, length: 64 })
  code: string;

  @Column({ type: 'varchar', length: 24 })
  voucher_type: InventoryVoucherType | string;

  @Column({ type: 'varchar', length: 24, default: InventoryVoucherStatus.DRAFT })
  status: InventoryVoucherStatus | string;

  @Column({ length: 64 })
  warehouse_code: string;

  @Column({ type: 'date' })
  effective_date: string;

  @Column({ type: 'varchar', length: 100, nullable: true, unique: true })
  import_batch_key: string | null;

  @Column({ type: 'varchar', length: 24, nullable: true })
  scope_type: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  scope_category: string | null;

  @Column({ type: 'timestamp', nullable: true })
  snapshot_at: Date | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', nullable: true })
  created_by: string | null;

  @Column({ type: 'integer', nullable: true })
  created_by_id: number | null;

  @Column({ type: 'varchar', nullable: true })
  updated_by: string | null;

  @Column({ type: 'varchar', nullable: true })
  counted_by: string | null;

  @Column({ type: 'integer', nullable: true })
  counted_by_id: number | null;

  @Column({ type: 'timestamp', nullable: true })
  counted_at: Date | null;

  @Column({ type: 'varchar', nullable: true })
  posted_by: string | null;

  @Column({ type: 'integer', nullable: true })
  posted_by_id: number | null;

  @Column({ type: 'timestamp', nullable: true })
  posted_at: Date | null;

  @OneToMany(() => InventoryVoucherItem, (item) => item.voucher, { cascade: true })
  items: InventoryVoucherItem[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
