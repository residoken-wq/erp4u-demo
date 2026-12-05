# Kịch bản dữ liệu demo

Chạy từ thư mục gốc của core, với cấu hình kết nối PostgreSQL trỏ vào database demo và schema đã migrate.

```sh
npm run demo:seed-scenarios -- --tenant demo --dry-run
npm run demo:seed-scenarios -- --tenant demo
npm run demo:seed-scenarios -- --tenant demo --only S08 --dry-run
npm run demo:seed-scenarios -- --tenant demo --only S08
```

- `--tenant` là schema đích hoặc ID trùng tên schema. Lệnh chấp nhận `demo` và `tenant_demo` mặc định. Schema khác cần `--allow-non-demo`. Với `NODE_ENV=production`, cần thêm `--allow-production`.
- `--dry-run` báo các kịch bản sẽ chạy (`planned`) mà không mở kết nối database. Lần chạy mặc định chọn S01–S07, S09 và S10. Chạy S08 riêng sau cùng khi đã sẵn sàng khóa kỳ.
- Khi ghi, từng kịch bản trả về `created`, `skipped (đã có)` hoặc `failed` kèm lý do. Lần chạy lại nhận diện chứng từ bằng mã, ghi chú hoặc liên kết với PFO mang mã `DEMO-Sxx`. Các bước đã lưu của luồng dở dang được dùng lại.
- S01–S07 lấy mốc nghiệp vụ cách lần chạy khoảng 45, 30, 25, 20, 15, 12 và 10 ngày. Ngày tạo, xác nhận và ghi sổ tự động do từng service xác định. Nếu mốc rơi vào kỳ đã khóa, lệnh chọn kỳ mở theo service kế toán. Kho ghi nhận nghiệp vụ xuất theo ngày xác nhận thực tế.
- Lệnh tạo tồn đầu tại `KHO_TP` và thu tiền vào `DEMO-TEST-CASH`. Các giao dịch này xuất hiện trong số liệu kho và quỹ của tenant. Dữ liệu danh mục, tài khoản thực hiện và chứng từ đều dùng thông tin Test.

| Mã | Kịch bản | Trạng thái |
| --- | --- | --- |
| S01 | Lead CRM → báo giá → đơn bán → kho xác nhận giao đủ → thu đủ → hoàn thành | Đã triển khai |
| S02 | Đơn bán 2 dòng → kho xác nhận giao 2 đợt → thu 50%, còn công nợ | Đã triển khai |
| S03 | Sản xuất nội bộ, QC, nhập thành phẩm và giao hàng | Đã triển khai |
| S04 | Gia công ngoài, nhận bán thành phẩm, QC và giao hàng | Đã triển khai |
| S05 | PO nguyên phụ liệu thủ công, nhận từng phần và chi nhà cung cấp | Đã triển khai |
| S06 | Khách trả một phần hàng đã thu đủ, nhập hoàn và ghi có | Đã triển khai |
| S07 | Xuất trả nguyên phụ liệu lỗi và cấn trừ công nợ nhà cung cấp | Đã triển khai |
| S08 | Đối chiếu quỹ Test và khóa kỳ kế toán tháng trước | Đã triển khai, chạy tường minh |
| S09 | Chấm công, nghỉ phép, bảng lương nháp và đánh giá 360 | Đã triển khai |
| S10 | Dự án nội bộ, thảo luận, ghi chú BOD và kho mẫu | Đã triển khai phần core. CMS cần mô-đun website |

- S03 dùng một công đoạn và định mức 2 nguyên phụ liệu cho mỗi sản phẩm. Bắt đầu lệnh tự xuất nguyên phụ liệu. Hoàn tất lệnh sau khi ghi QC và tiêu hao thực tế đồng thời ghi nhập 4 thành phẩm vào `KHO_TP`.
- S04 nhận 3 bán thành phẩm theo dòng PO vào `KHO_BTP` và giao trực tiếp từ kho này sau khi QC đạt.
- S05 dùng nhu cầu mua Test cố định 10 đơn vị. Mua hàng lập phiếu nhập nháp cho từng đợt, kho xác nhận lần lượt 4 và 6 đơn vị, sau đó tài chính lập phiếu chi.

- S06 giao 4 sản phẩm và thu đủ, sau đó duyệt trả 1 sản phẩm nguyên vẹn, nhập lại vào kho thành phẩm và ghi có theo thỏa thuận giả lập. Đơn Test không phát hành hóa đơn VAT.
- S07 nhập đủ 10 đơn vị NPL, xuất trả 2 đơn vị lỗi và dùng phương thức cấn trừ công nợ nhà cung cấp. PO còn số dư phải trả sau cấn trừ.
- S08 luôn chạy cuối, kể cả khi đứng đầu trong giá trị `--only`. Kịch bản dùng số dư sổ của `DEMO-TEST-CASH` làm số kiểm quỹ giả lập khi chưa có số kiểm. Chứng từ Test dở dang chặn bước khóa vì ngày đơn và ngày ghi sổ có thể thuộc các kỳ khác nhau. Service kế toán vẫn kiểm tra kỳ cũ, tài khoản chưa đối chiếu, chênh lệch và dòng tiền chưa phân loại.
- **S08 là opt-in.** Khóa kỳ áp dụng cho toàn bộ schema đích. Trên demo dùng chung, chạy S08 khi đã hoàn tất các luồng cần ghi vào tháng trước.
- S09 tạo ba hồ sơ Test, chấm công trong 30 ngày tính từ ngày tạo hồ sơ đầu tiên, duyệt một đơn nghỉ và lập ba phiếu lương tháng trước ở trạng thái chưa chi. Đợt 360 mở có ba phiếu nhập điểm Test thủ công và các phiếu còn lại chờ trả lời.
- S10 tạo một dự án nội bộ có ba công việc, một thảo luận có hai trả lời Test, ghi chú Media và Khác trên lead Test, cùng ba phiếu nhập, mượn và trả trong `KHO_MAU`. Bài viết và sản phẩm website nháp cần service CMS của mô-đun website.

Khi dọn dữ liệu demo, tìm các bản ghi mang mã hoặc ghi chú `DEMO-S01` đến `DEMO-S10`, danh mục `DEMO-TEST-*` và các bản ghi con liên kết qua chúng. Nhóm và tài khoản thao tác S09/S10 có mã kịch bản trong tên nhóm hoặc tên đăng nhập. Tài khoản Test dùng cho các thao tác này đều bị vô hiệu hóa. Với chứng từ đã ghi sổ, dùng chức năng đảo nghiệp vụ hoặc quy trình đặt lại schema demo để giữ nhất quán tồn kho và sổ kế toán.
