import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import {
  CostFormulaAstNode,
  RoundingMode,
  ZeroDivisionPolicy,
} from '../cost-formula.types';
import { CostFormulaDefinition } from './cost-formula-definition.entity';

export type CostFormulaVersionStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';

@Entity('cost_formula_versions')
@Unique('UQ_cost_formula_versions_formula_ver', ['formula_id', 'version_no'])
@Check(
  'CHK_cost_formula_versions_rounding',
  `"rounding_mode" IN ('ROUND_VND', 'NONE')`,
)
@Check(
  'CHK_cost_formula_versions_zero_div',
  `"zero_div_policy" IN ('FALLBACK_CURRENT', 'ERROR')`,
)
@Check(
  'CHK_cost_formula_versions_status',
  `"status" IN ('DRAFT', 'ACTIVE', 'ARCHIVED')`,
)
@Index('IDX_cost_formula_versions_formula_status_eff', [
  'formula_id',
  'status',
  'effective_from',
])
export class CostFormulaVersion {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_cost_formula_versions_id' })
  id: number;

  @Column({ type: 'integer' })
  formula_id: number;

  @ManyToOne(() => CostFormulaDefinition, (def) => def.versions, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'formula_id',
    foreignKeyConstraintName: 'FK_cost_formula_versions_formula',
  })
  formula?: CostFormulaDefinition;

  @Column({ type: 'integer' })
  version_no: number;

  @Column({ type: 'jsonb' })
  ast_json: CostFormulaAstNode;

  @Column({ type: 'text' })
  expression_text: string;

  @Column({ type: 'varchar', length: 20, default: 'ROUND_VND' })
  rounding_mode: RoundingMode;

  @Column({ type: 'varchar', length: 24, default: 'FALLBACK_CURRENT' })
  zero_div_policy: ZeroDivisionPolicy;

  @Column({ type: 'timestamptz', nullable: true })
  effective_from: Date | null;

  @Column({ type: 'varchar', length: 16, default: 'DRAFT' })
  status: CostFormulaVersionStatus;

  @Column({ type: 'varchar', length: 120, nullable: true })
  created_by: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @Column({ type: 'integer', nullable: true })
  supersedes_version_id: number | null;
}
