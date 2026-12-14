import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';

export enum QcTemplateScope {
  MATERIAL = 'MATERIAL',
  PRODUCT = 'PRODUCT',
  OUTSOURCING = 'OUTSOURCING',
}

export enum QcSamplingMethod {
  AQL = 'AQL',
  FULL_100 = 'FULL_100',
  FIXED_PERCENT = 'FIXED_PERCENT',
}

import { InspectionLevel } from '../aql/sampling-tables';

export type QcInspectionLevel = InspectionLevel;

@Entity('qc_templates')
@Unique('qc_templates_code_key', ['code'])
@Index('UQ_qc_templates_default_scope', ['scope'], { unique: true, where: '"is_default"' })
@Check('CHK_qc_templates_scope', `"scope" IN ('MATERIAL', 'PRODUCT', 'OUTSOURCING')`)
@Check('CHK_qc_templates_sampling_method', `"sampling_method" IN ('AQL', 'FULL_100', 'FIXED_PERCENT')`)
@Check('CHK_qc_templates_inspection_level', `"inspection_level" IN ('I', 'II', 'III', 'S-1', 'S-2', 'S-3', 'S-4')`)
export class QcTemplate {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_qc_templates' })
  id: number;

  @Column()
  code: string;

  @Column()
  name: string;

  @Column({ type: 'varchar' })
  scope: QcTemplateScope;

  @Column({ type: 'varchar' })
  sampling_method: QcSamplingMethod;

  @Column({ type: 'varchar', default: 'II' })
  inspection_level: QcInspectionLevel;

  @Column('numeric', { precision: 6, scale: 3, default: 0 })
  aql_critical: number;

  @Column('numeric', { precision: 6, scale: 3, default: () => '2.5' })
  aql_major: number;

  @Column('numeric', { precision: 6, scale: 3, default: () => '4.0' })
  aql_minor: number;

  @Column('numeric', { precision: 5, scale: 2, nullable: true })
  fixed_percent: number | null;

  @Column({ default: false })
  is_default: boolean;

  @Column({ default: true })
  is_active: boolean;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
