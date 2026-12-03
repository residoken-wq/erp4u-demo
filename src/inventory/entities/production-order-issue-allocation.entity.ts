import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { GoodsIssue } from './goods-issue.entity';
import { GoodsIssueItem } from './goods-issue-item.entity';

@Entity('production_order_issue_allocations')
@Index('UQ_prod_order_issue_alloc', ['production_order_id', 'goods_issue_item_id'], {
  unique: true,
})
@Index('IDX_prod_order_issue_alloc_order', ['production_order_id'])
@Index('IDX_prod_order_issue_alloc_issue', ['goods_issue_id'])
@Index('IDX_prod_order_issue_alloc_item', ['goods_issue_item_id'])
export class ProductionOrderIssueAllocation {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'integer' })
  production_order_id: number;

  @ManyToOne(() => GoodsIssue, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goods_issue_id' })
  issue: GoodsIssue;

  @Column({ type: 'integer' })
  goods_issue_id: number;

  @ManyToOne(() => GoodsIssueItem, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goods_issue_item_id' })
  issue_item: GoodsIssueItem;

  @Column({ type: 'integer' })
  goods_issue_item_id: number;

  @Column({ type: 'integer' })
  material_id: number;

  @Column({ type: 'integer', nullable: true })
  supplier_id: number | null;

  @Column('decimal', { precision: 15, scale: 2 })
  allocated_quantity: number;

  @CreateDateColumn()
  created_at: Date;
}
