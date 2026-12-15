import {
  Check,
  ForeignKey,
  Unique,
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
  COUNT_REVERSAL = 'COUNT_REVERSAL',
}

export enum InventoryVoucherStatus {
  DRAFT = 'DRAFT',
  POSTED = 'POSTED',
  CANCELLED = 'CANCELLED',
}

@Entity('inventory_vouchers')
@Unique('UQ_inventory_vouchers_code', ['code'])
@Unique('UQ_inventory_vouchers_batch_key', ['import_batch_key'])
@Unique('UQ_inventory_vouchers_reversal_of_id', ['reversal_of_id'])
@Check('CHK_inventory_vouchers_type', `"voucher_type" IN ('OPENING', 'COUNT', 'COUNT_REVERSAL')`)
@Check('CHK_inventory_vouchers_status', `"status" IN ('DRAFT', 'POSTED', 'CANCELLED')`)
@ForeignKey('Warehouse', ['warehouse_code'], ['code'], {
  name: 'FK_inventory_vouchers_warehouse',
  onDelete: 'RESTRICT',
  onUpdate: 'CASCADE',
})
@ForeignKey('InventoryVoucher', ['reversal_of_id'], ['id'], {
  name: 'FK_inventory_vouchers_reversal_of',
  onDelete: 'RESTRICT',
  onUpdate: 'CASCADE',
})
@Index('IDX_inventory_vouchers_type_status', ['voucher_type', 'status'])
@Index('IDX_inventory_vouchers_warehouse', ['warehouse_code'])
export class InventoryVoucher {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_inventory_vouchers_id' })
  id: number;

  @Column({ length: 64 })
  code: string;

  @Column({ type: 'varchar', length: 24 })
  voucher_type: InventoryVoucherType | string;

  @Column({ type: 'varchar', length: 24, default: InventoryVoucherStatus.DRAFT })
  status: InventoryVoucherStatus | string;

  @Column({ length: 64 })
  warehouse_code: string;

  @Column({ type: 'date' })
  effective_date: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  import_batch_key: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', nullable: true })
  created_by: string | null;

  @Column({ type: 'integer', nullable: true })
  created_by_id: number | null;

  @Column({ type: 'varchar', nullable: true })
  updated_by: string | null;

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

  @Column({ type: 'varchar', length: 24, nullable: true })
  scope_type: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  scope_category: string | null;

  @Column({ type: 'timestamp', nullable: true })
  snapshot_at: Date | null;

  @Column({ type: 'varchar', nullable: true })
  counted_by: string | null;

  @Column({ type: 'integer', nullable: true })
  counted_by_id: number | null;

  @Column({ type: 'timestamp', nullable: true })
  counted_at: Date | null;

  @Column({ type: 'integer', nullable: true })
  reversal_of_id: number | null;

  @Column({ type: 'boolean', default: false })
  is_reversed: boolean;

  @Column({ type: 'varchar', nullable: true })
  reversed_by: string | null;

  @Column({ type: 'integer', nullable: true })
  reversed_by_id: number | null;

  @Column({ type: 'timestamp', nullable: true })
  reversed_at: Date | null;

  @Column({ type: 'text', nullable: true })
  reversal_reason: string | null;
}
