import { Entity, Column, PrimaryColumn, Check } from 'typeorm';

@Entity('help_article_feedback_daily')
@Check(`"kind" IN ('up', 'down')`)
export class HelpArticleFeedbackDaily {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  article_id: string;

  @PrimaryColumn({ type: 'date' })
  day: string;

  @PrimaryColumn({ type: 'varchar', length: 8 })
  kind: 'up' | 'down';

  @Column({ type: 'integer', default: 0 })
  count: number;
}
