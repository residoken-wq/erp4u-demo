import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { ProductionConsumption } from './production-consumption.entity';

@Entity('production_consumption_items')
@Index(['consumption_id'])
@Index(['production_order_id'])
@Index(['goods_issue_item_id'])
export class ProductionConsumptionItem {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => ProductionConsumption, (c) => c.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'consumption_id' })
  consumption: ProductionConsumption;

  @Column()
  consumption_id: number;

  @Column()
  production_order_id: number;

  @Column()
  goods_issue_id: number;

  @Column()
  goods_issue_item_id: number;

  @Column({ type: 'integer', nullable: true })
  material_id: number | null;

  @Column({ type: 'integer', nullable: true })
  product_id: number | null;

  @Column({ type: 'varchar', length: 100 })
  item_code: string;

  @Column({ type: 'varchar', length: 255 })
  item_name: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  unit: string | null;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  bom_quantity: number;

  @Column('decimal', { precision: 15, scale: 2, default: 0 })
  issued_quantity: number;

  @Column('decimal', { precision: 15, scale: 2 })
  quantity: number;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn()
  created_at: Date;
}
