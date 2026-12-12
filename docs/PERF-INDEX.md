# Đề xuất chỉ mục DB tối ưu hiệu năng truy vấn (PERF-IDX1)

Migration: `src/database/migrations/1795328650000-PerformanceListIndexes.ts` (draft, chờ Owner duyệt).

## 1. Bảng chỉ mục đề xuất (12 index)

| # | Bảng | Tên Index | Cột | Truy vấn hưởng lợi (`file:dòng`) | Lý do |
|---|------|-----------|-----|----------------------------------|-------|
| 1 | `sales_orders` | `IDX_sales_orders_status_order_date` | `(status, order_date)` | `src/sales/sales.service.ts:1049-1065` (`findOrdersByFilters`) | Khi lọc đúng một `status`, index hỗ trợ lọc và quét ngược theo `order_date`. Lọc tháng/năm bằng `EXTRACT` không tạo điều kiện khoảng trực tiếp. Khi không cố định `status`, index không cung cấp thứ tự ngày toàn cục. Báo cáo top khách hàng dùng `status NOT IN`, khác với lọc bằng một trạng thái. |
| 2 | `sales_orders` | `IDX_sales_orders_customer_id` | `(customer_id)` | `src/customers/customers.service.ts:174` (`findAll` join `orders`), `src/sales/sales.service.ts:3728` (`customer_id IN (...)`) | Tăng tốc join/lọc đơn hàng theo khách hàng; tránh seq scan `sales_orders` khi tải danh sách khách hàng kèm công nợ. |
| 3 | `sales_deliveries` | `IDX_sales_deliveries_order_id_created_at` | `(order_id, created_at)` | `src/sales/sales.service.ts:1961` (`getDeliveryHistory`) | Lọc `order_id = ?` và sắp `created_at DESC` trực tiếp trên index; hiện chỉ có PK `id` và unique `code`. |
| 4 | `purchase_orders` | `IDX_purchase_orders_pfo_id` | `(pfo_id)` | `src/planning/planning.service.ts:387,439,520,1330`, `src/planning/gantt.service.ts:37`, `src/planning/pfo-demand.service.ts:272`, `src/planning/pfo-sourcing.service.ts:564,575` | Lookup PO theo `pfo_id` / `pfo_id IN (...)` từ màn hình Kế hoạch SX & Gantt; hiện chỉ có PK `id` và unique `po_code`. |
| 5 | `stock_history` | `IDX_stock_history_created_at` | `(created_at)` | `src/inventory/inventory.service.ts:169` (`getHistory`) | `ORDER BY created_at DESC LIMIT 100` đọc thẳng 100 bản ghi cuối thay vì sort toàn bộ bảng lịch sử kho. |
| 6 | `stock_history` | `IDX_stock_history_reference_code_type` | `(reference_code, type, item_type)` | `src/inventory/inventory.service.ts:2947-2954`, `src/inventory/inventory.service.ts:3204-3208` (`getExportStockHistoryByReferenceCodes`) | Lọc `reference_code IN (...)` kèm `type`, `item_type` khi đối soát nhập/xuất kho và hoàn trả hàng bán. |
| 7 | `transactions` | `IDX_transactions_status_date` | `(status, date)` | `src/finance/cash-flow.service.ts:79-96,154-157`, `src/finance/finance.service.ts:889,914`, `src/sales/sales.service.ts:3649-3656` | Hiện bảng mới có `IDX_transactions_cash_account_date (cash_account_id, date)`; tổng hợp thu/chi `COMPLETED` theo ngày/khoảng ngày không dùng được index theo tài khoản. |
| 8 | `transactions` | `IDX_transactions_reference_code` | `(reference_code)` | `src/finance/finance.service.ts:89-105,136` (`getTransactionsByRef`, `getTransactionsByRefCodes`), `src/finance/order-payment.ts:103-122` (`findOrderPayments`, `findPortalOrderPayments`) | Tra cứu thanh toán theo `reference_code` chạy trên mọi danh sách/chi tiết SO, PO, Portal và Khách hàng. |
| 9 | `production_orders` | `IDX_production_orders_pfo_id` | `(pfo_id)` | `src/production/production.service.ts:407,1387,1527` | Truy vấn các lệnh SX thuộc cùng PFO khi bắt đầu/hoàn thành sản xuất; hiện bảng chỉ có PK, `code`, `completion_idempotency_key`. |
| 10 | `customers` | `IDX_customers_type_created_at` | `(type, created_at)` | `src/customers/customers.service.ts:156-177` (`findAll`), `src/sales/sales.service.ts:3009-3031` (`calculateKPIs`) | Hỗ trợ KPI lọc bằng `type` và khoảng `created_at`. Với danh sách compact, index chỉ hỗ trợ lọc `type`. Danh sách sắp `id DESC` và mặc định lấy 10 dòng. |
| 11 | `tasks` | `IDX_tasks_is_reminded_due_date_status` | `(is_reminded, due_date, status)` | `src/tasks/tasks.service.ts:315-336` (`checkDeadlines` cron mỗi phút) | Cron chạy mỗi phút trên mọi tenant với `is_reminded = false AND due_date < :remindTime AND status < 'DONE'`; cột dẫn `is_reminded` loại nhanh phần lớn task đã nhắc/cũ. |
| 12 | `rbac_access_logs` | `IDX_rbac_access_logs_decision_created_at` | `(decision, created_at)` | `src/auth/rbac-access-log.service.ts:152-164,188-220,223-236` (`getReadiness`, `getReport`, `getUnclassifiedRoutes`) | Bảng đã có `IDX_1016a3cf8916d798de149c435d (created_at)` cho cron dọn log cũ (`L103-L117`) và `(route, decision)`. Index mới hỗ trợ lọc kết hợp `decision` + khoảng `created_at`. |

Ghi chú các bảng đã kiểm tra nhưng **không** thêm index trùng:
- `inventory_stocks`: đã có unique index `(item_type, item_id, warehouse_code)` (`IDX_85e30f1895fbad33705093cc8d`), đã bao phủ tra cứu tồn theo `(item_type, item_id)` và từng kho.
- `goods_receipts`, `goods_issues`, `customer_credits`, `inventory_vouchers`, `production_consumptions`: đã có các index cho `pfo_id` (`goods_receipts`), `production_order_id`, `sales_order_id`, `voucher_type/status`.

## 2. Lưu ý về `CONCURRENTLY` và schema tenant

- TypeORM `0.3.17` mặc định `migrationsTransactionMode = 'all'` trong `src/database/data-source.ts`, `src/erp4u-core.module.ts` (`migrationsRun: true`), và các runner theo schema tenant (`search_path`). Trong chế độ `'all'`, `MigrationExecutor` ném `ForbiddenTransactionModeOverrideError` nếu migration đặt `transaction = false`, đồng thời PostgreSQL không cho phép `CREATE INDEX CONCURRENTLY` bên trong transaction block.
- Migration dùng `CREATE INDEX IF NOT EXISTS` và kiểm tra bảng trong `current_schema()` trước mỗi lệnh tạo. Tên bảng khi tạo và tên index khi rollback đều được định danh theo schema. Tên và thứ tự cột khớp với `@Index(...)` trên entity.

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

### Phương án cần đo trước khi đổi index

- `sales_orders`: so sánh bộ lọc tháng/năm hiện tại với khoảng nửa mở `order_date >= :from AND order_date < :to`. Đo phương án dẫn đầu bằng `order_date` cho truy vấn chỉ lọc theo ngày, và so sánh với index hiện tại khi lọc một trạng thái cụ thể hoặc khi báo cáo dùng `status NOT IN`.
- `customers`: đo lợi ích của `(type, created_at)` trên KPI và so sánh với `(type, id)` cho danh sách compact lọc `type`, sắp `id DESC` và lấy 10 dòng. Chờ kết quả đo trước khi đổi hai index.
- `rbac_access_logs`: đo trên schema mặc định sau khi ứng dụng đã khởi động. `RbacAccessLogService.onModuleInit` tạo index `(created_at)` và `(route, decision)` có thể trùng cột với baseline, cùng index readiness `(created_at, decision, method, route)`. Index mới dẫn bằng `decision`, phù hợp khi lọc bằng một giá trị decision. Đo cả báo cáo với một decision cụ thể và với lựa chọn `ALL`.

## 4. Chạy trên production

1. Đo trên từng schema trước khi triển khai. Bắt đầu với `stock_history` vì bảng có hai index cần tạo, rồi so với `transactions`, `sales_orders` và `rbac_access_logs`. Dùng `pg_relation_size` và `pg_total_relation_size` để đo heap và tổng dung lượng. Đối chiếu số dòng ước tính và tần suất ghi qua `pg_stat_user_tables`, rồi đo truy vấn trên staging với tenant lớn.
2. Kiểm tra toàn bộ index cùng tên trong mỗi schema. Dùng `pg_index` để kiểm tra `indisvalid` và `indisready`, và `pg_get_indexdef` để đối chiếu bảng đích, định nghĩa và thứ tự cột. Cả hai cờ phải là `true`. `IF NOT EXISTS` có thể bỏ qua một index trùng tên dù index sai định nghĩa hoặc còn INVALID sau lần tạo bị gián đoạn.
3. Điều phối một runner và tắt auto-migrate trong lúc chuẩn bị. Nếu cần duy trì ghi trong khi xây index, dùng `CREATE INDEX CONCURRENTLY` trên bảng được định danh đầy đủ trong từng schema đã xác thực, ngoài transaction. Xử lý index INVALID đã xác nhận bằng `DROP INDEX CONCURRENTLY` ngoài transaction, rồi tạo lại và kiểm tra lại cả hai cờ trước khi chạy migration.
4. Chạy migration lúc thấp tải và theo dõi chờ khóa. Ngay cả khi index đã được tạo trước, `CREATE INDEX IF NOT EXISTS` vẫn có thể lấy khóa `SHARE` trên bảng trước khi kiểm tra tên. Khóa đã lấy có thể giữ tới cuối transaction và chặn ghi. `lock_timeout` là 5 giây cho mỗi lần chờ khóa (trả về mặc định cuối migration). Không đặt `statement_timeout` để việc dựng index trên bảng lớn không bị hủy giữa chừng.
5. Lập lịch rollback lúc thấp tải. `down()` dùng `DROP INDEX IF EXISTS` theo schema hiện hành và có thể chặn truy cập bảng. Nếu cần duy trì ghi khi gỡ index, xác nhận schema và tên rồi gỡ trước bằng `DROP INDEX CONCURRENTLY` ngoài transaction. Sau đó chạy revert để cập nhật lịch sử migration.
