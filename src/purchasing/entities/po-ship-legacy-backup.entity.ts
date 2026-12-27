import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

/** Bản sao lưu các giá trị cũ trước khi gỡ phí ship PNK khỏi tổng PO / công nợ NCC. */
@Entity('po_ship_legacy_backup')
@Unique('UQ_po_ship_legacy_backup_target', ['table_name', 'record_id', 'column_name'])
export class PoShipLegacyBackup {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_po_ship_legacy_backup_id' })
  id: number;

  @Column({ type: 'varchar', length: 64 })
  table_name: string;

  @Column({ type: 'integer' })
  record_id: number;

  @Column({ type: 'varchar', length: 64 })
  column_name: string;

  @Column('decimal')
  old_value: number;

  @Column('decimal')
  new_value: number;

  @Column('decimal', { default: 0 })
  shipping_delta: number;

  @Column({ type: 'boolean', default: false })
  skipped: boolean;

  @CreateDateColumn()
  created_at: Date;
}
