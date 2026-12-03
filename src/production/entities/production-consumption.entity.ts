import {
  Unique,
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { ProductionOrder } from './production-order.entity';
import { ProductionConsumptionItem } from './production-consumption-item.entity';

@Entity('production_consumptions')
@Unique('UQ_production_consumptions_code', ['code'])
@Unique('UQ_production_consumptions_idempotency_key', ['idempotency_key'])
@Index('IDX_production_consumptions_order', ['production_order_id'])
export class ProductionConsumption {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_production_consumptions_id' })
  id: number;

  @Column({ length: 64 })
  code: string;

  @ManyToOne(() => ProductionOrder, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'production_order_id', foreignKeyConstraintName: 'FK_production_consumptions_order' })
  production_order: ProductionOrder;

  @Column()
  production_order_id: number;

  @Column({ type: 'integer', nullable: true })
  pfo_id: number | null;

  @Column({ type: 'date' })
  consumption_date: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  idempotency_key: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'varchar', nullable: true })
  recorded_by: string | null;

  @Column({ type: 'integer', nullable: true })
  recorded_by_id: number | null;

  @OneToMany(() => ProductionConsumptionItem, (item) => item.consumption, { cascade: true })
  items: ProductionConsumptionItem[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
