# Kịch bản dữ liệu demo

Chạy từ thư mục gốc của core, với cấu hình kết nối PostgreSQL trỏ vào database demo và schema đã migrate.

```sh
npm run demo:seed-scenarios -- --tenant demo --dry-run
npm run demo:seed-scenarios -- --tenant demo --only S01,S02
npm run demo:seed-scenarios -- --tenant demo --only S03,S04,S05
```

- `--tenant` là schema đích hoặc ID trùng tên schema. Lệnh chấp nhận `demo` và `tenant_demo` mặc định. Schema khác cần `--allow-non-demo`. Với `NODE_ENV=production`, cần thêm `--allow-production`.
- `--dry-run` báo các kịch bản sẽ chạy (`planned`) mà không mở kết nối database. Bỏ `--only` để chạy toàn bộ kịch bản đã triển khai.
- Khi ghi, từng kịch bản trả về `created`, `skipped (đã có)` hoặc `failed` kèm lý do. Lần chạy lại nhận diện chứng từ bằng mã, ghi chú hoặc liên kết với PFO mang mã `DEMO-Sxx`. Các bước đã lưu của luồng dở dang được dùng lại.
- S01–S05 lấy mốc nghiệp vụ cách lần chạy khoảng 45, 30, 25, 20 và 15 ngày. Ngày tạo, xác nhận và ghi sổ tự động do từng service xác định. Nếu mốc rơi vào kỳ đã khóa, lệnh chọn kỳ mở theo service kế toán. Kho ghi nhận nghiệp vụ xuất theo ngày xác nhận thực tế.
- Lệnh tạo tồn đầu tại `KHO_TP` và thu tiền vào `DEMO-TEST-CASH`. Các giao dịch này xuất hiện trong số liệu kho và quỹ của tenant. Dữ liệu danh mục, tài khoản thực hiện và chứng từ đều dùng thông tin Test.

| Mã | Kịch bản | Trạng thái |
| --- | --- | --- |
| S01 | Lead CRM → báo giá → đơn bán → kho xác nhận giao đủ → thu đủ → hoàn thành | Đã triển khai |
| S02 | Đơn bán 2 dòng → kho xác nhận giao 2 đợt → thu 50%, còn công nợ | Đã triển khai |
| S03 | Sản xuất nội bộ, QC, nhập thành phẩm và giao hàng | Đã triển khai |
| S04 | Gia công ngoài, nhận bán thành phẩm, QC và giao hàng | Đã triển khai |
| S05 | PO nguyên phụ liệu thủ công, nhận từng phần và chi nhà cung cấp | Đã triển khai |
| S06 | Khách trả hàng, nhập hoàn và ghi có hoặc hoàn tiền | Sắp làm |
| S07 | Trả hàng lỗi cho nhà cung cấp, nhận ghi có và cấn trừ | Sắp làm |
| S08 | Đối chiếu quỹ, cấn trừ số dư và khóa kỳ kế toán | Sắp làm |
| S09 | Chấm công, nghỉ phép, bảng lương nháp và đánh giá 360 | Sắp làm |
| S10 | Dự án nội bộ, thảo luận, ghi chú BOD, kho mẫu và nội dung CMS | Sắp làm |

- S03 dùng một công đoạn và định mức 2 nguyên phụ liệu cho mỗi sản phẩm. Bắt đầu lệnh tự xuất nguyên phụ liệu. Hoàn tất lệnh sau khi ghi QC và tiêu hao thực tế đồng thời ghi nhập 4 thành phẩm vào `KHO_TP`.
- S04 nhận 3 bán thành phẩm theo dòng PO vào `KHO_BTP` và giao trực tiếp từ kho này sau khi QC đạt.
- S05 dùng nhu cầu mua Test cố định 10 đơn vị. Mua hàng lập phiếu nhập nháp cho từng đợt, kho xác nhận lần lượt 4 và 6 đơn vị, sau đó tài chính lập phiếu chi.
