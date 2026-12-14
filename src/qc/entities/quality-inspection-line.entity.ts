import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { QualityInspection } from '../quality-inspection.entity';

@Entity('quality_inspection_lines')
@Index('IDX_quality_inspection_lines_inspection', ['inspection_id'])
export class QualityInspectionLine {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_quality_inspection_lines' })
  id: number;

  @Column()
  inspection_id: number;

  @ManyToOne(() => QualityInspection, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'inspection_id', foreignKeyConstraintName: 'FK_quality_inspection_lines_inspection' })
  inspection: QualityInspection;

  @Column({ type: 'int', nullable: true })
  po_item_id: number | null;

  @Column({ type: 'int', nullable: true })
  material_id: number | null;

  @Column({ type: 'int', nullable: true })
  product_id: number | null;

  @Column({ type: 'varchar', nullable: true })
  uom: string | null;

  @Column('numeric', { precision: 14, scale: 3 })
  lot_qty: number;

  @Column({ type: 'int', nullable: true })
  sample_size: number | null;

  @Column({ default: 0 })
  defects_critical: number;

  @Column({ default: 0 })
  defects_major: number;

  @Column({ default: 0 })
  defects_minor: number;

  @Column('numeric', { precision: 14, scale: 3, nullable: true })
  accepted_qty: number | null;

  @Column('numeric', { precision: 14, scale: 3, nullable: true })
  rejected_qty: number | null;

  @Column({ type: 'varchar', nullable: true })
  line_result: string | null;
}
