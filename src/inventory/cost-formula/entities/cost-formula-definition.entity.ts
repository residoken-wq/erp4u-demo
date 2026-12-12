import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Category } from '../../../categories/category.entity';
import { CostFormulaScope } from '../cost-formula.types';
import { CostFormulaVersion } from './cost-formula-version.entity';

@Entity('cost_formula_definitions')
@Unique('UQ_cost_formula_definitions_code', ['code'])
@Check(
  'CHK_cost_formula_definitions_scope',
  `"target_scope" IN ('MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION')`,
)
@Index('IDX_cost_formula_definitions_scope_cat', ['target_scope', 'category_id'])
export class CostFormulaDefinition {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_cost_formula_definitions_id' })
  id: number;

  @Column({ type: 'varchar', length: 80 })
  code: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 40 })
  target_scope: CostFormulaScope;

  @Column({ type: 'integer', nullable: true })
  category_id: number | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'category_id',
    foreignKeyConstraintName: 'FK_cost_formula_definitions_category',
  })
  category?: Category | null;

  @Column({ type: 'integer', nullable: true })
  current_version_id: number | null;

  @ManyToOne(() => CostFormulaVersion, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'current_version_id',
    foreignKeyConstraintName: 'FK_cost_formula_definitions_current_version',
  })
  current_version?: CostFormulaVersion | null;

  @Column({ type: 'boolean', default: true })
  is_active: boolean;

  @OneToMany(() => CostFormulaVersion, (version) => version.formula)
  versions?: CostFormulaVersion[];

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
