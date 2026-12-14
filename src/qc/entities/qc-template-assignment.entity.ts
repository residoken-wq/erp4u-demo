import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { QcInspectionLevel, QcTemplate } from './qc-template.entity';

export enum QcTemplateTargetType {
  MATERIAL = 'MATERIAL',
  PRODUCT = 'PRODUCT',
  MATERIAL_CATEGORY = 'MATERIAL_CATEGORY',
  PRODUCT_CATEGORY = 'PRODUCT_CATEGORY',
  SUPPLIER = 'SUPPLIER',
}

@Entity('qc_template_assignments')
@Index('UQ_qc_template_assignments_target', ['target_type', 'target_id', 'target_key', 'supplier_id'], { unique: true })
@Check('CHK_qc_template_assignments_target_type', `"target_type" IN ('MATERIAL', 'PRODUCT', 'MATERIAL_CATEGORY', 'PRODUCT_CATEGORY', 'SUPPLIER')`)
@Check('CHK_qc_template_assignments_level', `"inspection_level_override" IN ('I', 'II', 'III', 'S-1', 'S-2', 'S-3', 'S-4')`)
export class QcTemplateAssignment {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_qc_template_assignments' })
  id: number;

  @Column({ type: 'varchar' })
  target_type: QcTemplateTargetType;

  /** 0 = không áp dụng (dùng 0 thay NULL để chỉ mục duy nhất hoạt động). */
  @Column({ type: 'int', default: 0 })
  target_id: number;

  /** '' = không áp dụng. */
  @Column({ type: 'varchar', default: '' })
  target_key: string;

  /** 0 = không gắn NCC. */
  @Column({ type: 'int', default: 0 })
  supplier_id: number;

  @Column()
  template_id: number;

  @ManyToOne(() => QcTemplate, { nullable: false })
  @JoinColumn({ name: 'template_id', foreignKeyConstraintName: 'FK_qc_template_assignments_template' })
  template: QcTemplate;

  @Column({ type: 'varchar', nullable: true })
  inspection_level_override: QcInspectionLevel | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn()
  created_at: Date;
}
