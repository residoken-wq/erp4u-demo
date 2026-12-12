import { MigrationInterface, QueryRunner } from 'typeorm';
import { LEGACY_WAC_TEMPLATES } from '../../inventory/cost-formula/cost-formula.catalog';
import { formatFormula } from '../../inventory/cost-formula/cost-formula.evaluator';

export class VersionWeightedAverageCost1795378820000 implements MigrationInterface {
  name = 'VersionWeightedAverageCost1795378820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE cost_formula_versions ADD COLUMN supersedes_version_id integer',
    );

    for (const { oldAst, ast } of LEGACY_WAC_TEMPLATES) {
      await queryRunner.query(
        `WITH replacements AS (
          INSERT INTO cost_formula_versions
            (formula_id, version_no, ast_json, expression_text, rounding_mode,
             zero_div_policy, effective_from, status, supersedes_version_id)
          SELECT d.id,
                 (SELECT MAX(v.version_no) FROM cost_formula_versions v WHERE v.formula_id = d.id) + 1,
                 $2::jsonb, $3, old.rounding_mode, old.zero_div_policy,
                 GREATEST(transaction_timestamp(), old.effective_from), 'ACTIVE', old.id
          FROM cost_formula_definitions d
          JOIN cost_formula_versions old ON old.id = d.current_version_id
          WHERE old.status = 'ACTIVE'
            AND old.effective_from IS NOT NULL
            AND old.ast_json = $1::jsonb
          RETURNING id, formula_id, supersedes_version_id
        ), updated_definitions AS (
          UPDATE cost_formula_definitions d
          SET current_version_id = r.id, updated_at = transaction_timestamp()
          FROM replacements r
          WHERE d.id = r.formula_id
          RETURNING r.supersedes_version_id
        )
        UPDATE cost_formula_versions old
        SET status = 'ARCHIVED'
        FROM updated_definitions d
        WHERE old.id = d.supersedes_version_id`,
        [JSON.stringify(oldAst), JSON.stringify(ast), formatFormula(ast)],
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [dependency] = await queryRunner.query(
      `SELECT 1 FROM cost_formula_versions v
       JOIN cost_formula_definitions d ON d.id = v.formula_id
       WHERE v.supersedes_version_id IS NOT NULL
         AND (d.current_version_id IS DISTINCT FROM v.id OR EXISTS (
           SELECT 1 FROM stock_history h WHERE h.formula_version_id = v.id
         ))
       LIMIT 1`,
    );
    if (dependency) {
      throw new Error('Cannot revert WAC versions after they have been used or superseded.');
    }

    await queryRunner.query(
      `UPDATE cost_formula_definitions d
       SET current_version_id = v.supersedes_version_id, updated_at = transaction_timestamp()
       FROM cost_formula_versions v
       WHERE d.current_version_id = v.id AND v.supersedes_version_id IS NOT NULL`,
    );
    await queryRunner.query(
      `UPDATE cost_formula_versions old
       SET status = 'ACTIVE'
       FROM cost_formula_versions v
       WHERE old.id = v.supersedes_version_id`,
    );
    await queryRunner.query('DELETE FROM cost_formula_versions WHERE supersedes_version_id IS NOT NULL');
    await queryRunner.query('ALTER TABLE cost_formula_versions DROP COLUMN supersedes_version_id');
  }
}
