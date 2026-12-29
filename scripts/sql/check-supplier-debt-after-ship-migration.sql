BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ;
-- Chạy bằng psql -X -v ON_ERROR_STOP=1. Chỉ dùng schema đầu tiên có hiệu lực,
-- tránh lấy nhầm backup hoặc dữ liệu từ public khi tenant thiếu bảng.
SELECT current_schema AS target_schema \gset
SET LOCAL search_path TO :"target_schema";
SELECT to_regclass('po_ship_legacy_backup') IS NOT NULL AS has_backup \gset
\if :has_backup
-- Giữ chung định nghĩa cho hai bảng kết quả trong cùng snapshot.
SELECT $report$
WITH affected AS (
    SELECT record_id AS supplier_id, skipped, old_value - new_value AS deducted
    FROM po_ship_legacy_backup
    WHERE table_name = 'suppliers' AND column_name = 'debt'
), orders AS (
    SELECT * FROM purchase_orders
    WHERE type <> 'POOLED' AND status NOT IN ('DRAFT', 'CANCELLED')
), children AS (
    SELECT i.id AS item_id, p.id, p.parent_po_id
    FROM orders p JOIN purchase_order_items i ON i.po_id = p.id
    WHERE p.parent_po_id IS NOT NULL
), receipt_lines AS (
    SELECT i.receipt_id, i.id, coalesce(i.po_item_id, 0) AS item_id,
           i.quantity * (i.return_snapshot->>'unit_price')::numeric AS weight,
           (i.return_snapshot->>'vat_rate')::numeric AS rate
    FROM goods_receipt_items i
    WHERE i.po_item_id IS NOT NULL OR i.return_snapshot->>'unit_price' IS NOT NULL
), receipt_totals AS (
    SELECT receipt_id, round(sum(weight)) AS subtotal, bool_or(weight IS NULL) AS invalid,
           (array_agg(rate ORDER BY id DESC) FILTER (WHERE rate IS NOT NULL))[1] AS rate
    FROM receipt_lines GROUP BY receipt_id
), receipts AS (
    SELECT g.id, g.po_id, t.invalid,
           coalesce(g.payable_amount, CASE WHEN NOT coalesce(t.invalid, false) THEN
               coalesce(t.subtotal, 0) + CASE WHEN coalesce(g.vat_basis, p.vat_basis, 'POST_VAT') = 'POST_VAT'
                   THEN round(coalesce(t.subtotal, 0) *
                        greatest(0, CASE WHEN p.type = 'POOLED' THEN t.rate ELSE p.vat_rate END) / 100)
                   ELSE 0 END END) AS amount
    FROM goods_receipts g JOIN purchase_orders p ON p.id = g.po_id
    LEFT JOIN receipt_totals t ON t.receipt_id = g.id
    WHERE g.status = 'COMPLETED'
), return_lines AS (
    SELECT r.id, coalesce(c.id, i.child_po_id, r.po_id) AS po_id,
           round(coalesce(i.subtotal, i.quantity * i.unit_price, 0), 2) AS base,
           coalesce(i.source_vat_rate, 0) AS rate
    FROM purchase_returns r LEFT JOIN purchase_return_items i ON i.return_id = r.id
    LEFT JOIN children c ON c.item_id = i.po_item_id AND c.parent_po_id = r.po_id
        AND (i.child_po_id IS NULL OR i.child_po_id = r.po_id)
    WHERE r.status = 'COMPLETED' AND r.return_type = 'VENDOR_RETURN'
), return_weights AS (
    SELECT id, po_id, sum(base) AS base, sum(round(base * rate / 100, 2)) AS vat
    FROM return_lines GROUP BY id, po_id
), return_totals AS (
    SELECT *, sum(base) OVER (PARTITION BY id) AS pre,
           sum(base + vat) OVER (PARTITION BY id) AS post
    FROM return_weights
), returns AS (
    SELECT w.*, coalesce(r.shipping_fee_refund, 0) AS shipping, r.total_amount, r.total_goods_amount,
           CASE WHEN pre <> post AND r.total_goods_amount IN (pre, post)
                THEN r.total_goods_amount = post ELSE coalesce(r.vat_basis, 'POST_VAT') = 'POST_VAT' END AS taxed
    FROM return_totals w JOIN purchase_returns r USING (id)
), weights AS (
    -- Phiếu nhập cha phân bổ theo dòng PO; hàng trả và phí hoàn có trọng số riêng.
    SELECT 'receipt' AS kind, g.id, l.item_id AS position, c.id AS po_id,
           CASE WHEN NOT g.invalid THEN g.amount END AS amount, sum(l.weight) AS weight
    FROM receipts g JOIN receipt_lines l ON l.receipt_id = g.id
    LEFT JOIN children c ON c.item_id = l.item_id AND c.parent_po_id = g.po_id
    GROUP BY g.id, l.item_id, c.id, g.invalid, g.amount
    UNION ALL
    SELECT 'goods', id, po_id, po_id,
           coalesce(total_amount - shipping, total_goods_amount, CASE WHEN taxed THEN post ELSE pre END),
           CASE WHEN taxed THEN base + vat ELSE base END FROM returns
    UNION ALL
    SELECT 'shipping', id, po_id, po_id, shipping, base FROM returns
), portions AS (
    SELECT *, sum(greatest(0, weight)) OVER part AS denominator,
           count(*) OVER part AS n, row_number() OVER (part ORDER BY position) AS seq
    FROM weights WINDOW part AS (PARTITION BY kind, id)
), shares AS (
    SELECT *, round(CASE WHEN denominator > 0
                    THEN greatest(0, amount) * greatest(0, weight) / denominator
                    ELSE greatest(0, amount) / n END, 2) AS share
    FROM portions
), distributed AS (
    -- Dòng cuối nhận số dư làm tròn, không phân bổ vượt tổng.
    SELECT kind, po_id, CASE WHEN amount IS NOT NULL THEN
           least(CASE WHEN seq < n THEN share ELSE amount END,
                 greatest(0, amount - coalesce(sum(share) OVER (
                     PARTITION BY kind, id ORDER BY seq ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)))
           END AS amount
    FROM shares
), flows AS (
    SELECT po_id, 'receipt' AS kind, amount FROM receipts
    UNION ALL
    SELECT po_id, kind, amount FROM distributed
    UNION ALL
    -- PO nguồn đã được giảm qua phiếu trả.
    SELECT a.po_id, 'allocation', a.amount
    FROM purchase_return_debt_allocations a JOIN purchase_returns r ON r.id = a.purchase_return_id
    WHERE r.status = 'COMPLETED' AND r.po_id IS DISTINCT FROM a.po_id
      AND NOT EXISTS (SELECT FROM purchase_return_items i
                      WHERE i.return_id = r.id AND i.child_po_id = a.po_id)
), balances AS (
    SELECT po_id, bool_or(kind = 'receipt' AND amount IS NULL) AS invalid,
           sum(amount) FILTER (WHERE kind = 'receipt') AS received,
           sum(amount) FILTER (WHERE kind <> 'receipt') AS reduced
    FROM flows GROUP BY po_id
), remaining AS (
    -- calculatePurchasePayable: làm tròn và chặn ở 0 trên từng PO trước khi cộng.
    SELECT p.supplier_id, b.old_value - b.new_value AS removed,
           round(least(coalesce(p.total_amount, 0), coalesce(CASE WHEN f.invalid
                 THEN (p.delivery_info #>> '{short_close,received_payable_amount}')::numeric
                 ELSE f.received END, 0)) - coalesce(p.paid_amount, 0) - coalesce(f.reduced, 0), 2) AS net,
           coalesce(p.paid_amount, 0) AS paid
    FROM orders p JOIN affected a USING (supplier_id)
    LEFT JOIN balances f ON f.po_id = p.id
    LEFT JOIN po_ship_legacy_backup b ON b.table_name = 'purchase_orders'
        AND b.column_name = 'total_amount' AND b.record_id = p.id AND NOT b.skipped
), totals AS (
    SELECT supplier_id, sum(greatest(0, net)) AS payable,
           sum(greatest(0, least(-net, coalesce(removed, 0), paid))) AS excess
    FROM remaining GROUP BY supplier_id
), gaps AS (
    SELECT a.*, coalesce(s.debt, 0) AS stored_debt, coalesce(t.payable, 0) AS po_payable,
           coalesce(t.payable, 0) - coalesce(s.debt, 0) AS gap, coalesce(t.excess, 0) AS excess
    FROM affected a JOIN suppliers s ON s.id = a.supplier_id LEFT JOIN totals t USING (supplier_id)
), report AS (
    SELECT *, CASE WHEN skipped THEN 0 ELSE greatest(0, least(gap, deducted, excess)) END AS explained
    FROM gaps
)
$report$ AS debt_query \gset

:debt_query
SELECT (SELECT count(*) FROM affected WHERE NOT skipped) AS deducted_count,
       (SELECT count(*) FROM affected WHERE skipped) AS skipped_count,
       count(*) FILTER (WHERE gap <> 0) AS mismatch_count,
       coalesce(sum(gap), 0) AS total_gap
FROM report;

:debt_query
SELECT supplier_id, stored_debt, po_payable, explained, gap - explained AS unexplained
FROM report WHERE gap <> 0 ORDER BY supplier_id;
\else
\echo Không có bảng po_ship_legacy_backup trong schema :target_schema - bỏ qua kiểm tra.
\endif
ROLLBACK;
