import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

export const purchasePaidSql =
    'GREATEST(COALESCE(po.paid_amount, 0), COALESCE(pooled_children.paid_amount, 0))';

export const purchasePayableSql = `GREATEST(0, po.total_amount - ${purchasePaidSql}
    - COALESCE(settled_returns.debt_reduced_amount, 0)
    - COALESCE(settled_returns.posted_refund_amount, 0))`;

export function withPurchasePayable<T extends ObjectLiteral>(query: SelectQueryBuilder<T>) {
    return query
        .leftJoin('purchase_orders', 'active_pool',
            "active_pool.id = po.parent_po_id AND active_pool.status NOT IN ('DRAFT', 'CANCELLED')")
        .leftJoin(`(
            SELECT parent_po_id, SUM(paid_amount) AS paid_amount
            FROM purchase_orders
            WHERE parent_po_id IS NOT NULL
            GROUP BY parent_po_id
        )`, 'pooled_children', 'pooled_children.parent_po_id = po.id')
        // Posting a cash refund decreases paid_amount. Neutralize that change in the payable.
        .leftJoin(`(
            SELECT COALESCE(pool.id, source_po.id) AS po_id,
                   SUM(pr.debt_reduced_amount) AS debt_reduced_amount,
                   SUM(CASE WHEN refund.id IS NOT NULL THEN pr.refund_amount ELSE 0 END) AS posted_refund_amount
            FROM purchase_returns pr
            JOIN purchase_orders source_po ON source_po.id = pr.po_id
            LEFT JOIN purchase_orders pool ON pool.id = source_po.parent_po_id
                AND pool.status NOT IN ('DRAFT', 'CANCELLED')
            LEFT JOIN transactions refund ON refund.id = pr.finance_transaction_id
                AND refund.reference_type = 'PURCHASE_RETURN_REFUND' AND refund.status = 'COMPLETED'
            WHERE pr.status = 'COMPLETED'
            GROUP BY COALESCE(pool.id, source_po.id)
        )`, 'settled_returns', 'settled_returns.po_id = po.id')
        // A draft pool is a rollup of its children before it becomes an active order.
        .andWhere(`active_pool.id IS NULL
            AND (po.status <> 'DRAFT' OR pooled_children.parent_po_id IS NULL)`);
}
