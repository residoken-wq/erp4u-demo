import {
  Unique,
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum WarehouseType {
  FINISHED_GOODS = 'FINISHED_GOODS',
  SEMI_FINISHED = 'SEMI_FINISHED',
  RAW_MATERIAL = 'RAW_MATERIAL',
  DEFECTIVE = 'DEFECTIVE',
  LIQUIDATION = 'LIQUIDATION',
  SAMPLE = 'SAMPLE',
  GENERAL = 'GENERAL',
  TRANSIT = 'TRANSIT',
}

export const SYSTEM_WAREHOUSE_CODES = [
  'KHO_TP',
  'KHO_BTP',
  'KHO_NPL',
  'KHO_LOI',
  'KHO_THANH_LY',
  'KHO_MAU',
] as const;

export type WarehouseItemType = 'PRODUCT' | 'MATERIAL';

@Entity('warehouses')
@Unique('UQ_warehouses_code', ['code'])
export class Warehouse {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_warehouses_id' })
  id: number;

  @Column({ length: 64 })
  code: string;

  @Column({ length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 40, default: WarehouseType.GENERAL })
  type: WarehouseType | string;

  @Column('jsonb', { default: () => `'["PRODUCT","MATERIAL"]'::jsonb` })
  allowed_types: WarehouseItemType[];

  @Column({ type: 'varchar', length: 32, nullable: true })
  color: string | null;

  @Column({ default: false })
  is_system: boolean;

  @Column({ default: true })
  is_active: boolean;

  @Column({ default: 100 })
  sort_order: number;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', nullable: true })
  created_by: string | null;

  @Column({ type: 'varchar', nullable: true })
  updated_by: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
