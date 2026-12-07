# Đề xuất chỉ mục DB tối ưu hiệu năng truy vấn (PERF-IDX1)

Migration: `src/database/migrations/1795328650000-PerformanceListIndexes.ts` (draft, chờ Owner duyệt).

## 1. Bảng chỉ mục đề xuất (12 index)

| # | Bảng | Tên Index | Cột | Truy vấn hưởng lợi (`file:dòng`) | Lý do |
|---|------|-----------|-----|----------------------------------|-------|
| 1 | `sales_orders` | `IDX_sales_orders_status_order_date` | `(status, order_date)` | `src/sales/sales.service.ts:1045-1065` (`findOrdersByFilters`), `src/sales/sales.service.ts:3703-3715` (`calculateTopCustomersData`), `src/finance/finance.service.ts:898-910` (`getSOProfitList`), `src/finance/cash-flow.service.ts:105-126` | Hiện bảng chỉ có PK `id` và unique `order_code`; các truy vấn lọc `status` / khoảng `order_date` phải quét toàn bảng. |
| 2 | `sales_orders` | `IDX_sales_orders_customer_id` | `(customer_id)` | `src/customers/customers.service.ts:174` (`findAll` join `orders`), `src/sales/sales.service.ts:3728` (`customer_id IN (...)`) | Tăng tốc join/lọc đơn hàng theo khách hàng; tránh seq scan `sales_orders` khi tải danh sách khách hàng kèm công nợ. |
| 3 | `sales_deliveries` | `IDX_sales_deliveries_order_id_created_at` | `(order_id, created_at)` | `src/sales/sales.service.ts:1961` (`getDeliveryHistory`) | Lọc `order_id = ?` và sắp `created_at DESC` trực tiếp trên index; hiện chỉ có PK `id` và unique `code`. |
| 4 | `purchase_orders` | `IDX_purchase_orders_pfo_id` | `(pfo_id)` | `src/planning/planning.service.ts:387,439,520,1330`, `src/planning/gantt.service.ts:37`, `src/planning/pfo-demand.service.ts:272`, `src/planning/pfo-sourcing.service.ts:564,575` | Lookup PO theo `pfo_id` / `pfo_id IN (...)` từ màn hình Kế hoạch SX & Gantt; hiện chỉ có PK `id` và unique `po_code`. |
| 5 | `stock_history` | `IDX_stock_history_created_at` | `(created_at)` | `src/inventory/inventory.service.ts:169` (`getHistory`) | `ORDER BY created_at DESC LIMIT 100` đọc thẳng 100 bản ghi cuối thay vì sort toàn bộ bảng lịch sử kho. |
| 6 | `stock_history` | `IDX_stock_history_reference_code_type` | `(reference_code, type, item_type)` | `src/inventory/inventory.service.ts:2947-2954`, `src/inventory/inventory.service.ts:3204-3208` (`getExportStockHistoryByReferenceCodes`) | Lọc `reference_code IN (...)` kèm `type`, `item_type` khi đối soát nhập/xuất kho và hoàn trả hàng bán. |
| 7 | `transactions` | `IDX_transactions_status_date` | `(status, date)` | `src/finance/cash-flow.service.ts:79-96,154-157`, `src/finance/finance.service.ts:889,914`, `src/sales/sales.service.ts:3649-3656` | Hiện bảng mới có `IDX_transactions_cash_account_date (cash_account_id, date)`; tổng hợp thu/chi `COMPLETED` theo ngày/khoảng ngày không dùng được index theo tài khoản. |
| 8 | `transactions` | `IDX_transactions_reference_code` | `(reference_code)` | `src/finance/finance.service.ts:89-105,136` (`getTransactionsByRef`, `getTransactionsByRefCodes`), `src/finance/order-payment.ts:103-122` (`findOrderPayments`, `findPortalOrderPayments`) | Tra cứu thanh toán theo `reference_code` chạy trên mọi danh sách/chi tiết SO, PO, Portal và Khách hàng. |
| 9 | `production_orders` | `IDX_production_orders_pfo_id` | `(pfo_id)` | `src/production/production.service.ts:407,1387,1527` | Truy vấn các lệnh SX thuộc cùng PFO khi bắt đầu/hoàn thành sản xuất; hiện bảng chỉ có PK, `code`, `completion_idempotency_key`. |
| 10 | `customers` | `IDX_customers_type_created_at` | `(type, created_at)` | `src/customers/customers.service.ts:156-169` (`findAll`), `src/sales/sales.service.ts:3009-3031` (`calculateKPIs`) | Lọc `type` (`LEAD`/`CUSTOMER`) và khoảng `created_at` cho danh sách khách hàng và KPI CRM. |
| 11 | `tasks` | `IDX_tasks_is_reminded_due_date_status` | `(is_reminded, due_date, status)` | `src/tasks/tasks.service.ts:315-336` (`checkDeadlines` cron mỗi phút) | Cron chạy mỗi phút trên mọi tenant với `is_reminded = false AND due_date < :remindTime AND status < 'DONE'`; cột dẫn `is_reminded` loại nhanh phần lớn task đã nhắc/cũ. |
| 12 | `rbac_access_logs` | `IDX_rbac_access_logs_decision_created_at` | `(decision, created_at)` | `src/auth/rbac-access-log.service.ts:152-164,188-220,223-236` (`getReadiness`, `getReport`, `getUnclassifiedRoutes`) | Bảng đã có `IDX_1016a3cf8916d798de149c435d (created_at)` cho cron dọn log cũ (`L103-L117`) và `(route, decision)`. Index mới hỗ trợ lọc kết hợp `decision` + khoảng `created_at`. |

Ghi chú các bảng đã kiểm tra nhưng **không** thêm index trùng:
- `inventory_stocks`: đã có unique index `(item_type, item_id, warehouse_code)` (`IDX_85e30f1895fbad33705093cc8d`), đã bao phủ tra cứu tồn theo `(item_type, item_id)` và từng kho.
- `goods_receipts`, `goods_issues`, `customer_credits`, `inventory_vouchers`, `production_consumptions`: đã có các index cho `pfo_id` (`goods_receipts`), `production_order_id`, `sales_order_id`, `voucher_type/status`.

## 2. Lưu ý về `CONCURRENTLY` và schema tenant

- TypeORM `0.3.17` mặc định `migrationsTransactionMode = 'all'` trong `src/database/data-source.ts`, `src/erp4u-core.module.ts` (`migrationsRun: true`), và các runner theo schema tenant (`search_path`). Trong chế độ `'all'`, `MigrationExecutor` ném `ForbiddenTransactionModeOverrideError` nếu migration đặt `transaction = false`, đồng thời PostgreSQL không cho phép `CREATE INDEX CONCURRENTLY` bên trong transaction block.
- Vì vậy migration dùng `CREATE INDEX IF NOT EXISTS` với tên bảng/index không gắn prefix schema để chạy an toàn qua `search_path` trên cả `public` lẫn từng schema tenant, và khớp 100% với `@Index(...)` trên entity (đảm bảo CI Verify Migrations: parity `schema:sync` vs `migration:run`, drift check, revert/re-run).

## 3. Cách đo `EXPLAIN ANALYZE` trước / sau

Chạy trên DB staging hoặc bản clone dữ liệu lớn (thay `<schema>` bằng schema tenant cần đo):

```sql
SET search_path TO "<schema>", public;

-- Ví dụ 1: Cron nhắc hạn tasks mỗi phút
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, title, due_date, assignee_id
FROM tasks
WHERE is_reminded = false AND due_date < NOW() + INTERVAL '30 minutes' AND status < 'DONE';

-- Ví dụ 2: Tổng hợp thu chi COMPLETED theo ngày
EXPLAIN (ANALYZE, BUFFERS)
SELECT SUM(CASE WHEN type = 'INCOME' THEN amount ELSE 0 END),
       SUM(CASE WHEN type = 'EXPENSE' THEN amount ELSE 0 END)
FROM transactions
WHERE status = 'COMPLETED' AND date = CURRENT_DATE;

-- Ví dụ 3: Lịch sử kho 100 dòng mới nhất
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM stock_history ORDER BY created_at DESC LIMIT 100;

-- Ví dụ 4: Báo cáo RBAC access logs theo decision + ngày
EXPLAIN (ANALYZE, BUFFERS)
SELECT method, route, COUNT(*)
FROM rbac_access_logs
WHERE decision = 'UNCLASSIFIED' AND created_at >= NOW() - INTERVAL '7 days'
GROUP BY method, route;
```

So sánh `Execution Time`, `Buffers: shared hit/read`, và node plan chuyển từ `Seq Scan` / `Sort` sang `Index Scan` / `Index Only Scan` / `Bitmap Index Scan`.

## 4. Rủi ro khi chạy trên DB production lớn & khuyến nghị vận hành

- **Lock ghi tạm thời (`SHARE` lock):** Vì `CREATE INDEX IF NOT EXISTS` (không có `CONCURRENTLY`) giữ `SHARE` lock trên bảng trong lúc build index, các thao tác `INSERT`/`UPDATE`/`DELETE` trên bảng đó sẽ phải chờ cho đến khi index tạo xong. Với bảng phát sinh nhiều dòng như `stock_history`, `transactions`, `rbac_access_logs`, `sales_orders`:
  - Khuyến nghị chạy vào khung giờ thấp tải (ngoài giờ làm việc) hoặc tạo trước các index tương ứng bằng `CREATE INDEX CONCURRENTLY IF NOT EXISTS` trên từng schema tenant (ngoài transaction) trước khi deploy code chạy migration — vì migration dùng `IF NOT EXISTS`, bước migration sau đó sẽ bỏ qua ngay lập tức mà không lock bảng.
- **Chi phí ghi & dung lượng:** Mỗi index thêm làm tăng nhẹ chi phí ghi (`INSERT`/`UPDATE`) và dung lượng đĩa. Số lượng được giới hạn ở 12 index có tần suất lọc/join/cron cao nhất.
- **Rollback:** `down()` chạy `DROP INDEX IF EXISTS` cho toàn bộ 12 index.
