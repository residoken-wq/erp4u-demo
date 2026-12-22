import { DataSource, QueryRunner } from 'typeorm';
import { ENTITIES, PREMIUM_ENTITIES } from '../entities';
import { AiFeedback } from '../../ai/ai-feedback.entity';
import { AiLearnedExample } from '../../ai/ai-learned-example.entity';
import { AiFeedbackTables1795918820000 } from '../migrations/1795918820000-AiFeedbackTables';

describe('AiFeedbackTables migration (1795918820000)', () => {
  it('registers AiFeedback and AiLearnedExample in entities', () => {
    expect(PREMIUM_ENTITIES).toContain(AiFeedback);
    expect(PREMIUM_ENTITIES).toContain(AiLearnedExample);
    expect(ENTITIES).toContain(AiFeedback);
    expect(ENTITIES).toContain(AiLearnedExample);
  });

  it('entity metadata matches the migration columns', async () => {
    const ds = new DataSource({ type: 'postgres', entities: ENTITIES });
    await (ds as any).buildMetadatas();
    const cols = (t: string) => ds.getMetadata(t).columns.map((c) => c.databaseName);
    expect(cols('ai_feedbacks')).toEqual([
      'id', 'user_id', 'message_id', 'rating', 'user_correction',
      'original_question', 'original_answer', 'tool_used', 'resolved', 'created_at',
    ]);
    expect(cols('ai_learned_examples')).toEqual([
      'id', 'question_pattern', 'expected_tool', 'expected_args', 'example_answer',
      'source', 'usage_count', 'effectiveness_score', 'created_at',
    ]);
  });

  it('creates idempotently and drops in order', async () => {
    const queries: string[] = [];
    const runner = {
      query: async (sql: string) => {
        queries.push(sql);
        return [];
      },
    } as unknown as QueryRunner;
    const m = new AiFeedbackTables1795918820000();
    await m.up(runner);
    await m.down(runner);
    expect(queries[0]).toContain('CREATE TABLE IF NOT EXISTS "ai_feedbacks"');
    expect(queries[0]).toContain('CONSTRAINT "PK_ai_feedbacks_id" PRIMARY KEY');
    expect(queries[1]).toContain('CREATE TABLE IF NOT EXISTS "ai_learned_examples"');
    expect(queries[1]).toContain('CONSTRAINT "PK_ai_learned_examples_id" PRIMARY KEY');
    expect(queries[2]).toContain('DROP TABLE IF EXISTS "ai_learned_examples"');
    expect(queries[3]).toContain('DROP TABLE IF EXISTS "ai_feedbacks"');
  });
});
