# Đối soát xuất kho phiếu giao

Dùng tài khoản PostgreSQL có quyền đọc schema cần kiểm tra. Cấp cấu hình kết nối qua môi trường chạy bằng `DATABASE_URL`, `POSTGRES_URL` hoặc bộ `DB_HOST`, `DB_DATABASE`, `DB_USERNAME` cùng `DB_PORT` và `DB_PASSWORD` nếu cần.

```sh
npm run recon:delivery-stock -- --tenant public --from 2026-01-01 --format table
npm run --silent recon:delivery-stock -- --tenant public --format csv > delivery-stock.csv
```

`--tenant` là tên schema hoặc ID `default` của registry hiện hành, ánh xạ sang `public`. Schema phải có đủ bảng cần đọc. `--from` lọc theo ngày giao trên phiếu, bao gồm ngày được chọn. Mặc định quét mọi ngày và in dạng bảng. Với CSV, các dòng chi tiết ra stdout và tổng hợp JSON ra stderr. Chế độ `--silent` bỏ banner npm để giữ tệp CSV hợp lệ.

- `delivery_id`, `delivery_code`, `order_code`, `status`, `delivery_date` xác định phiếu, đơn bán, trạng thái và ngày giao. Phạm vi gồm `SHIPPED`, `DELIVERING`, `DELIVERED` và `COMPLETED`.
- `source_hint` là suy đoán dựa trên nhà vận chuyển, sự hiện diện của mã vận đơn và trạng thái vận chuyển. `UNKNOWN` là thiếu tín hiệu phù hợp. Báo cáo chỉ in nhãn suy đoán.
- `expected_quantity` là SL trên phiếu quy đổi theo SKU thực xuất. Với combo, script nhân SL phiếu với định mức thành phần trực tiếp hiện tại. `exported_quantity` cộng các bút `EXPORT` loại `PRODUCT` có cùng mã phiếu và ID sản phẩm. `missing_quantity` là phần thiếu. Báo cáo liệt kê cả trường hợp xuất thiếu một phần.
- `estimated_missing_cost` là SL thiếu nhân `cost_price` hiện tại của SKU thực xuất, làm tròn hai chữ số mỗi dòng. Tổng hợp đếm phiếu có phát hiện, đếm SKU có SL thiếu tính được, cộng SL thiếu theo SKU và cộng phần giá vốn ước tính tính được. `unknown_cost_rows` đếm các dòng chưa tính được chi phí.
- `SHORT_EXPORT` là thiếu SL xuất. `UNKNOWN_PRODUCT` cần xác minh SKU với danh mục. `UNRESOLVED_LINE` cần xác minh phiếu thiếu dòng hàng, dòng thiếu SKU hoặc thiếu sản phẩm thành phần. Ô trống biểu thị giá trị chưa xác định.

Script đọc một snapshot trong giao dịch `REPEATABLE READ READ ONLY`. Combo và giá vốn dựa trên danh mục hiện tại, nên thay đổi danh mục sau ngày giao có thể ảnh hưởng kết quả. Báo cáo đối chiếu bút xuất tồn kho, còn việc kiểm tra bút hoàn kho, booking và ghi nhận kế toán cần chứng từ riêng. Chuyển kết quả cho Owner duyệt phương án xử lý trước mọi điều chỉnh dữ liệu.
