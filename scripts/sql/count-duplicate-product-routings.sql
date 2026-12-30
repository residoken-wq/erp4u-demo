-- CHỈ ĐỌC. Chạy TRƯỚC khi deploy bản có migration ProductRoutingsUnique: sau migration các dòng trùng đã bị xoá,
-- không còn liệt kê được. Cùng điều kiện với migration (giữ id lớn nhất), bỏ qua các khóa có NULL.

-- 1. Số nhóm trùng và số dòng sẽ bị xoá
SELECT count(*) AS duplicate_groups, coalesce(sum(row_count - 1), 0) AS rows_to_remove
FROM (
    SELECT count(*) AS row_count
    FROM product_routings
    WHERE product_id IS NOT NULL AND process_id IS NOT NULL
    GROUP BY product_id, process_id
    HAVING count(*) > 1
) AS duplicates;

-- 2. Từng dòng sẽ bị xoá, so với dòng được giữ
SELECT r.product_id, r.process_id, k.id AS kept_id, r.id AS id_to_remove,
       k.cost AS kept_cost, r.cost AS removed_cost,
       k.supplier_id AS kept_supplier_id, r.supplier_id AS removed_supplier_id,
       k.valid_from AS kept_valid_from, r.valid_from AS removed_valid_from,
       k.valid_to AS kept_valid_to, r.valid_to AS removed_valid_to,
       k.cost IS DISTINCT FROM r.cost AS cost_differs,
       k.supplier_id IS DISTINCT FROM r.supplier_id AS supplier_differs,
       (k.valid_from, k.valid_to) IS DISTINCT FROM (r.valid_from, r.valid_to) AS validity_differs
FROM (
    SELECT product_id, process_id, max(id) AS kept_id
    FROM product_routings
    GROUP BY product_id, process_id
    HAVING count(*) > 1
) AS d
JOIN product_routings k ON k.id = d.kept_id
JOIN product_routings r ON r.product_id = d.product_id AND r.process_id = d.process_id
WHERE r.id < k.id
ORDER BY r.product_id, r.process_id, r.id;

-- 3. Sản phẩm cần xem lại giá vốn sau deploy (lưu kết quả; kế toán mở từng sản phẩm và bấm Tính giá vốn)
SELECT p.id AS product_id, p.sku, p.cost_price AS current_cost_price,
       count(*) AS rows_to_remove,
       bool_or(k.cost IS DISTINCT FROM r.cost) AS cost_differs,
       bool_or(k.supplier_id IS DISTINCT FROM r.supplier_id) AS supplier_differs
FROM (
    SELECT product_id, process_id, max(id) AS kept_id
    FROM product_routings
    GROUP BY product_id, process_id
    HAVING count(*) > 1
) AS d
JOIN product_routings k ON k.id = d.kept_id
JOIN product_routings r ON r.product_id = d.product_id AND r.process_id = d.process_id AND r.id < k.id
JOIN products p ON p.id = r.product_id
GROUP BY p.id, p.sku, p.cost_price
ORDER BY cost_differs DESC, p.sku;
