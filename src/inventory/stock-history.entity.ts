import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { CostFormulaVersion } from './cost-formula/entities/cost-formula-version.entity';

@Entity('stock_history')
@Index('IDX_stock_history_formula_version_id', ['formula_version_id'])
@Index('UQ_stock_history_client_request_id', ['client_request_id'], {
  unique: true,
  where: '"client_request_id" IS NOT NULL',
})
@Index('IDX_stock_history_created_at', ['created_at'])
@Index('IDX_stock_history_reference_code_type', ['reference_code', 'type', 'item_type'])
export class StockHistory {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  type: 'IMPORT' | 'EXPORT' | 'OPENING'; 

  @Column()
  item_type: 'PRODUCT' | 'MATERIAL'; 

  @Column()
  item_id: number; 

  @Column({ nullable: true })
  item_code: string; 

  // --- MỚI: GHI NHẬN KHO NÀO ---
  @Column({ default: 'KHO_TONG' })
  warehouse: string;
  // ----------------------------

  @Column('decimal', { precision: 15, scale: 2 })
  quantity: number; 

  @Column('decimal', { precision: 15, scale: 2 })
  balance_after: number; // Tồn của KHO ĐÓ sau giao dịch

  @Column({ nullable: true })
  reference_code: string; 

  @Column({ nullable: true })
  note: string;

  // --- MỚI: NGƯỜI CẬP NHẬT ---
  @Column({ nullable: true })
  updated_by: string;

  @CreateDateColumn()
  created_at: Date;

  @Column({ type: 'numeric', precision: 18, scale: 4, nullable: true })
  unit_cost: number | null;

  @Column({ type: 'numeric', precision: 18, scale: 4, nullable: true })
  cost_before: number | null;

  @Column({ type: 'numeric', precision: 18, scale: 4, nullable: true })
  cost_after: number | null;

  @Column({ type: 'integer', nullable: true })
  formula_version_id: number | null;

  @ManyToOne(() => CostFormulaVersion, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'formula_version_id',
    foreignKeyConstraintName: 'FK_stock_history_formula_version',
  })
  formula_version?: CostFormulaVersion | null;

  @Column({ type: 'jsonb', nullable: true })
  cost_inputs_snapshot: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  client_request_id: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  client_request_fingerprint: string | null;

  @Column({ type: 'jsonb', nullable: true })
  production_cost_snapshot: Record<string, unknown> | null;
}
