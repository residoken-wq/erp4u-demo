import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { DefectSeverity } from '../qc-defect-item.entity';
import { QcTemplate } from './qc-template.entity';

export enum QcCriterionCheckType {
  VISUAL = 'VISUAL',
  MEASURE = 'MEASURE',
  PASS_FAIL = 'PASS_FAIL',
}

@Entity('qc_template_criteria')
@Check('CHK_qc_template_criteria_check_type', `"check_type" IN ('VISUAL', 'MEASURE', 'PASS_FAIL')`)
@Check('CHK_qc_template_criteria_severity', `"default_severity" IN ('CRITICAL', 'MAJOR', 'MINOR')`)
export class QcTemplateCriterion {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_qc_template_criteria' })
  id: number;

  @Column()
  template_id: number;

  @ManyToOne(() => QcTemplate, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'template_id', foreignKeyConstraintName: 'FK_qc_template_criteria_template' })
  template: QcTemplate;

  @Column()
  name: string;

  @Column({ type: 'varchar' })
  check_type: QcCriterionCheckType;

  @Column({ type: 'text', nullable: true })
  spec: string | null;

  @Column({ type: 'varchar', nullable: true })
  tolerance: string | null;

  @Column({ type: 'varchar' })
  default_severity: DefectSeverity;

  @Column({ default: true })
  is_required: boolean;

  @Column({ default: 0 })
  sort_order: number;
}
