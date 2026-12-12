import { purchasePayableSql, withPurchasePayable } from './purchase-payable.query';

function buildBalanceQuery() {
    const joins: string[] = [];
    const conditions: string[] = [];
    withPurchasePayable({
        leftJoin(source: string, alias: string, condition: string) {
            joins.push(`LEFT JOIN ${source} ${alias} ON ${condition}`);
            return this;
        },
        andWhere(condition: string) {
            conditions.push(condition);
            return this;
        },
    } as any);
    return `SELECT po.id, ${purchasePayableSql} AS remaining FROM purchase_orders po
        ${joins.join('\n')}
        WHERE po.status <> 'CANCELLED' AND (${conditions.join(' AND ')}) ORDER BY po.id`;
}

describe('Purchase payable query', () => {
    it('uses the recorded relief only after settlement and groups returns by the active pool', () => {
        const sql = buildBalanceQuery();
        expect(sql).toContain("WHERE pr.status = 'COMPLETED'");
        expect(sql).toContain('SUM(pr.debt_reduced_amount)');
        expect(sql).toContain("refund.reference_type = 'PURCHASE_RETURN_REFUND' AND refund.status = 'COMPLETED'");
        expect(sql).toContain('GROUP BY COALESCE(pool.id, source_po.id)');
        expect(sql).toContain('active_pool.id IS NULL');
    });

    const sqlite = process.getBuiltinModule?.('node:sqlite') as any;
    const testSql = sqlite ? it : it.skip;

    testSql('applies partial relief once, ignores draft and cancelled returns, and avoids counting pooled children twice', () => {
        const db = new sqlite.DatabaseSync(':memory:');
        try {
            db.function('greatest', { varargs: true }, (...values: number[]) => Math.max(...values));
            db.exec(`
                CREATE TABLE purchase_orders (id INT, parent_po_id INT, status TEXT, total_amount INT, paid_amount INT);
                CREATE TABLE purchase_returns (po_id INT, status TEXT, debt_reduced_amount INT,
                    refund_amount INT, finance_transaction_id INT);
                CREATE TABLE transactions (id INT, reference_type TEXT, status TEXT);
                INSERT INTO purchase_orders VALUES
                    (1, NULL, 'DELIVERED', 1100000, 0),
                    (2, NULL, 'CONFIRMED', 1100000, 0),
                    (3, 2, 'CONFIRMED', 800000, 100000),
                    (4, 2, 'CONFIRMED', 300000, 0),
                    (5, NULL, 'DELIVERED', 1100000, 880000),
                    (6, NULL, 'DRAFT', 500000, 0),
                    (7, 6, 'CONFIRMED', 500000, 0),
                    (8, NULL, 'DELIVERED', 1100000, 800000),
                    (9, NULL, 'DELIVERED', 100000, 110000);
                INSERT INTO transactions VALUES
                    (1, 'PURCHASE_RETURN_REFUND', 'COMPLETED'),
                    (2, 'PURCHASE_RETURN_REFUND', 'DRAFT');
                INSERT INTO purchase_returns VALUES
                    (1, 'COMPLETED', 220000, 0, NULL),
                    (1, 'DRAFT', 300000, 0, NULL),
                    (1, 'CANCELLED', 400000, 0, NULL),
                    (2, 'COMPLETED', 120000, 0, NULL),
                    (3, 'COMPLETED', 100000, 0, NULL),
                    (5, 'COMPLETED', 120000, 100000, 1),
                    (8, 'COMPLETED', 120000, 100000, 2);
            `);
            expect(db.prepare(buildBalanceQuery()).all()).toEqual([
                { id: 1, remaining: 880000 },
                { id: 2, remaining: 780000 },
                { id: 5, remaining: 0 },
                { id: 7, remaining: 500000 },
                { id: 8, remaining: 180000 },
                { id: 9, remaining: 0 },
            ]);
        } finally {
            db.close();
        }
    });
});
