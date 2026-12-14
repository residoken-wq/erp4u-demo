import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { QcTemplateCriterion } from './qc-template-criterion.entity';
import { QualityInspectionLine } from './quality-inspection-line.entity';

export enum QcCheckResult {
  PASS = 'PASS',
  FAIL = 'FAIL',
  NA = 'NA',
}

@Entity('quality_inspection_checks')
@Index('IDX_quality_inspection_checks_line', ['line_id'])
@Check('CHK_quality_inspection_checks_result', `"result" IN ('PASS', 'FAIL', 'NA')`)
export class QualityInspectionCheck {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_quality_inspection_checks' })
  id: number;

  @Column()
  line_id: number;

  @ManyToOne(() => QualityInspectionLine, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'line_id', foreignKeyConstraintName: 'FK_quality_inspection_checks_line' })
  line: QualityInspectionLine;

  @Column()
  criterion_id: number;

  @ManyToOne(() => QcTemplateCriterion, { nullable: false })
  @JoinColumn({ name: 'criterion_id', foreignKeyConstraintName: 'FK_quality_inspection_checks_criterion' })
  criterion: QcTemplateCriterion;

  @Column({ type: 'varchar' })
  result: QcCheckResult;

  @Column({ type: 'varchar', nullable: true })
  measured_value: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;
}
