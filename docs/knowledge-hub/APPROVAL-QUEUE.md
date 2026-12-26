# Danh sách duyệt bài Knowledge Hub

Lập ngày 07/12/2026 trên `main` sau v0.28.1. Có 294 bài (291 ban đầu, thêm GS-002, FAQ-036, FAQ-051 ngày 07/12), tất cả đang ở trạng thái `review`. Bài chỉ chuyển sang `approved` khi người duyệt xác nhận ([TEMPLATES.md](./TEMPLATES.md)). Agent không tự chuyển trạng thái.

## Cách duyệt một bài

1. Mở bài trong ERP (Trợ giúp → tìm theo ID) trên demo đang chạy v0.28.1 trở lên, đăng nhập bằng vai trò ghi trong bài.
2. Mở màn hình ở cột "Mở màn hình" và làm theo từng bước. Đối chiếu tên nút, nhãn, quyền và kết quả với bài.
3. Đánh dấu ô "Duyệt":
   - `[x]`: nội dung đúng, chấp nhận.
   - `[~]`: đúng nhưng cần sửa chữ nhỏ. Ghi cụ thể vào cột "Ghi chú".
   - `[!]`: sai so với màn hình. Ghi bước sai vào "Ghi chú".
4. Cột "Thiếu ảnh" là số chỗ còn đánh dấu chờ chụp màn hình. Bài vẫn duyệt được khi thiếu ảnh. Ảnh được bổ sung theo KH-014.
5. Cột "Xác minh code" là commit và ngày agent đối chiếu bài với mã nguồn. Sau mỗi bản phát hành, bài liên quan có thể được xác minh lại.

Sau mỗi lượt, gửi file đã đánh dấu cho Claude. Claude sẽ:
- chuyển bài `[x]` sang `approved`;
- giao agent sửa bài `[~]`;
- giao agent sửa bài `[!]` rồi đưa vào lượt sau.

Mỗi lượt khoảng 15–30 bài, mất khoảng 1–1,5 giờ. Thứ tự lượt ưu tiên những bài người dùng mới gặp trước go-live 05/01/2027.

| Lượt | Nhóm | Số bài |
| --- | --- | --- |
| 1 | Bắt đầu, Vai trò | 19 |
| 2 | Nền tảng chung | 29 |
| 3 | Bán hàng | 20 |
| 4 | Kho & mua hàng | 22 |
| 5 | Sản xuất | 19 |
| 6 | Quy trình nghiệp vụ | 16 |
| 7 | Tài chính | 13 |
| 8 | Câu hỏi thường gặp | 25 |
| 9 | Câu hỏi thường gặp | 22 |
| 10 | Quản trị & tích hợp | 13 |
| 11 | Nhân sự, Dự án | 24 |
| 12 | Thiết kế | 8 |
| 13 | AI, Marketing | 26 |
| 14 | Website & CMS, Ngành nghề | 21 |
| 15 | Thuật ngữ | 15 |

## Lượt 1 — Bắt đầu, Vai trò (19 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | GS-003 | Thiết lập hồ sơ doanh nghiệp | `/system/settings` | 1 | 730bc11 2026-12-07 | |
| [ x] | GS-004 | Điều hướng giao diện ERP4U | `/help` | 1 | 730bc11 2026-12-07 | |
| [ x] | GS-005 | Tạo người dùng và gán nhóm quyền | `/users` | 1 | 730bc11 2026-12-07 | |
| [ x] | GS-006 | Thiết lập danh mục sản phẩm | `/categories` | 1 | 730bc11 2026-12-07 | |
| [ x] | GS-007 | Nhập sản phẩm từ file Excel | `/upload` | 1 | 730bc11 2026-12-07 | |
| [x ] | GS-008 | Tạo khách hàng đầu tiên | `/customers` | 1 | 730bc11 2026-12-07 | |
| [x ] | GS-009 | Tạo sản phẩm đầu tiên | `/products` | 1 | 730bc11 2026-12-07 | |
| [ ] | GS-002 | Kích hoạt tài khoản ERP4U | `/activate` qua liên kết email | 1 | 54c3f1f 2026-12-07 | Bài mới (#217, cloud #125). Kiểm tra OTP, liên kết và đăng nhập sau kích hoạt. |
| [x ] | GS-012 | Kiểm tra gói tính năng đang bật | `/subscription` | 1 | 730bc11 2026-12-07 | Nội dung bổ sung bước 4 (sau khi đổi gói, hết hạn dùng thử, max_users) ở #217 — xem lại phần mới. |
| [ x] | GS-011 | Theo dõi checklist triển khai | `/help` | 0 | 730bc11 2026-12-07 | |
| [ x] | ROLE-001 | Hướng dẫn theo vai trò · Điều hành doanh nghiệp | `/` | 0 | 362bb81 2026-12-07 | |
| [ x] | ROLE-002 | Hướng dẫn theo vai trò · Nhân viên bán hàng | `/sales` | 0 | f0614d9 2026-12-07 | Sửa theo #226 (menu Kho hàng & NCC) — xem lại. |
| [ x] | ROLE-003 | Hướng dẫn theo vai trò · Nhân viên mua hàng | `/purchasing` | 0 | f0614d9 2026-12-07 | Sửa theo #226 (menu Kho hàng & NCC) — xem lại. |
| [x ] | ROLE-004 | Hướng dẫn theo vai trò · Nhân viên kho | `/inventory` | 0 | 362bb81 2026-12-07 | |
| [x ] | ROLE-005 | Hướng dẫn theo vai trò · Điều độ sản xuất | `/planning` | 0 | 362bb81 2026-12-07 | |
| [ x] | ROLE-006 | Hướng dẫn theo vai trò · Kế toán | `/finance` | 0 | f0614d9 2026-12-07 | Sửa theo #226 (menu Kho hàng & NCC) — xem lại. |
| [x ] | ROLE-007 | Hướng dẫn theo vai trò · Nhân viên nhân sự | `/hr` | 0 | 362bb81 2026-12-07 | |
| [x ] | ROLE-008 | Hướng dẫn theo vai trò · Quản lý dự án | `/projects` | 0 | 730bc11 2026-12-07 | |
| [x ] | ROLE-009 | Hướng dẫn theo vai trò · Nhân viên marketing | `/marketing` | 0 | 730bc11 2026-12-07 | |
| [ x] | ROLE-010 | Hướng dẫn theo vai trò · Quản trị hệ thống | `/users` | 0 | 362bb81 2026-12-07 | |

## Lượt 2 — Nền tảng chung (29 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | COR-001 | Đăng nhập ERP4U | `/login` | 1 | 730bc11 2026-12-07 | |
| [ x] | COR-002 | Quên mật khẩu | `/login` | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-003 | Xem hồ sơ cá nhân | `/profile` | 1 | 730bc11 2026-12-07 | |
| [ x] | COR-004 | Tạo và vô hiệu hóa người dùng | `/users` | 1 | 730bc11 2026-12-07 | |
| [ x] | COR-005 | Tạo nhóm và thiết lập quyền theo nhóm | `/users/groups` | 1 | 362bb81 2026-12-07 | |
| [x ] | COR-007 | Kiểm tra tình trạng thực thi quyền RBAC | `/system/rbac` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-008 | Xem nhật ký hoạt động | `/system/logs` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-009 | Cấp và thu hồi API Key tích hợp | `/system/settings` | 1 | f0614d9 2026-12-07 | Sửa theo #226 (menu Kho hàng & NCC) — xem lại. |
| [x ] | COR-010 | Tạo lead mới từ CRM | `/sales` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-011 | Đổi phân loại lead và quản lý người liên hệ | `/customers` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-012 | Xem chân dung khách hàng 360° | `/customers` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-014 | Ghi khoản thu dư thành Credit khách hàng | `/orders` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-015 | Tạo nhà cung cấp nguyên phụ liệu | `/suppliers` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-016 | Thêm giá nguyên liệu cho nhà cung cấp | `/suppliers` | 1 | 4a4ed4f 2026-12-04 | |
| [x ] | COR-017 | Tạo sản phẩm lẻ | `/products` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-018 | Tạo biến thể từ sản phẩm có sẵn | `/products` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-019 | Tạo combo sản phẩm | `/combos` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-020 | Tạo danh mục sản phẩm | `/categories` | 1 | 4a4ed4f 2026-12-04 | |
| [x ] | COR-021 | Thêm nhà gia công hoặc xưởng phụ | `/manufacturers` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-022 | Tạo quy cách đóng gói | `/packing-specs` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-023 | Thêm khoản chi phí logistics cho sản phẩm | `/products` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-024 | Nhập khách hàng và nhà cung cấp từ Excel | `/upload` | 1 | 43ea40c 2026-12-04 | |
| [ x] | COR-025 | Nhập sản phẩm từ Excel | `/upload` | 1 | 43ea40c 2026-12-04 | |
| [ x] | COR-026 | Nhập nguyên liệu và định mức BOM từ Excel | `/upload` | 1 | 43ea40c 2026-12-04 | |
| [x ] | COR-027 | Tạo công việc và ghi thời gian làm | `/workspace` | 1 | 4a4ed4f 2026-12-04 | |
| [x ] | COR-028 | Tạo thảo luận trong Không gian làm việc | `/workspace?tab=discussions` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-029 | Đăng thông báo nội bộ lên bảng tin | `/announcements` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-030 | Đọc thông báo ở đầu trang | `/` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | COR-031 | Gửi bình luận trong một thảo luận | `/workspace/discussions/:id` | 1 | 4a4ed4f 2026-12-04 | |

## Lượt 3 — Bán hàng (20 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | SAL-001 | Tạo báo giá | `/sales` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-002 | Tạo và tra cứu phiên bản báo giá | `/sales` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-003 | Chia sẻ báo giá qua liên kết Portal | `/sales` | 1 | 730bc11 2026-12-07 | |
| [ x] | SAL-004 | Duyệt báo giá trên Portal | `/sales` | 1 | 730bc11 2026-12-07 | |
| [ x] | SAL-009 | Hủy đơn hàng bán | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | SAL-010 | Đọc trạng thái đơn hàng bán | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | SAL-011 | Theo dõi và cập nhật checklist đơn | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | SAL-012 | Theo dõi tiến độ qua lịch sử hoạt động | `/orders` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-013 | Tạo bảng giá và thiết lập mức giá theo số lượng | `/sales/pricelist` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-015 | Tạo chương trình khuyến mãi | `/sales/promotions` | 1 | 730bc11 2026-12-07 | |
| [ x] | SAL-018 | Nhập đơn bán từ Excel | `/upload` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-019 | Soạn hợp đồng từ mẫu trên đơn hàng | `/orders` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-020 | Ghi nhận khoản đặt cọc đã thu | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | SAL-021 | Giữ kho cho đơn hàng bán | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | SAL-022 | Tạo phiếu giao hàng từ đơn bán | `/orders` | 1 | bf85a0e 2026-12-07 | Sửa theo #229 (draft) — xem lại khi duyệt PR |
| [ x] | SAL-025 | Xem báo cáo bán hàng | `/sales/strategy` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-026 | Lọc báo cáo bán hàng trên BOD Dashboard | `/sales/bod` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-027 | Tra cứu tiến độ đơn hàng và lead trên BOD Follow Up | `/sales/bod-follow-up` | 1 | 730bc11 2026-12-07 | |
| [x ] | SAL-008 | Xác nhận đơn hàng bán đang chờ | `/orders` | 0 | f04046d 2026-12-07 | Đã sửa sau duyệt (KH-FIX3) — xem lại câu điều kiện quyền/gói. |
| [ x] | SAL-017 | Nhập chỉ tiêu bán hàng theo tháng | `/sales/strategy` | 0 | 730bc11 2026-12-07 | |

## Lượt 4 — Kho & mua hàng (22 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | INV-005 | Tra cứu tồn kho theo mã và đối chiếu nhật ký | `/inventory` | 1 | 730bc11 2026-12-07 | |
| [x ] | INV-006 | Đọc tồn khả dụng và các số liệu booking | `/inventory` | 1 | 730bc11 2026-12-07 | |
| [x ] | INV-007 | Giữ hàng cho đơn bán và duyệt booking | `/orders` | 1 | 730bc11 2026-12-07 | |
| [x ] | INV-009 | Gửi yêu cầu bổ sung NPL từ PO gia công | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [x ] | INV-010 | Tạo PO mua NPL từ lệnh sản xuất và gộp PO nháp | `/purchasing` | 2 | 730bc11 2026-12-07 | |
| [x ] | INV-011 | Xác nhận hoặc từ chối PO trên Portal NCC | `/purchasing` | 2 | 730bc11 2026-12-07 | |
| [x ] | INV-012 | Theo dõi PO và tiến độ giao hàng | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [ x] | INV-013 | Nhập kho NPL theo PO và nhận từng phần | `/purchasing` | 2 | 730bc11 2026-12-07 | |
| [x ] | INV-018 | Nhập thành phẩm từ PO gia công | `/purchasing` | 2 | 730bc11 2026-12-07 | |
| [ x] | INV-019 | Xác nhận xuất kho cho đơn bán | `/inventory` | 1 | 730bc11 2026-12-07 | |
| [ x] | INV-020 | Điều chuyển sản phẩm sang kho lỗi | `/inventory` | 1 | 730bc11 2026-12-07 | |
| [ x] | INV-022 | Ghi điều chỉnh tăng hoặc giảm tồn kho | `/inventory` | 1 | 730bc11 2026-12-07 | |
| [ x] | INV-025 | Tra cứu phiếu giao nhận và mã vận đơn | `/inventory/deliveries` | 1 | 730bc11 2026-12-07 | |
| [x ] | INV-026 | Tạo vận đơn GHTK từ phiếu giao | `/orders` | 1 | 730bc11 2026-12-07 | |
| [x ] | INV-027 | Đặt xe Lalamove từ phiếu giao | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | INV-023 | Trả hàng nhà cung cấp và nhập hoàn NPL gia công | `/inventory` | 0 | 730bc11 2026-12-07 | |
| [ x] | INV-029 | Tra cứu tồn kho và lịch sử hàng mẫu | `/inventory/samples` | 1 | 730bc11 2026-12-07 | |
| [x ] | INV-021 | Lập và chốt phiếu kiểm kê kho | `/inventory/stocktake` | 0 | 730bc11 2026-12-07 | |
| [ x] | INV-001 | Quản lý danh mục kho | `/inventory/warehouses` | 0 | 730bc11 2026-12-07 | |
| [ x] | INV-004 | Lập và chốt phiếu tồn đầu kỳ | `/inventory/opening-stock` | 0 | 730bc11 2026-12-07 | |
| [ x] | INV-008 | Hoàn tác booking đã duyệt | `/planning` | 0 | 730bc11 2026-12-07 | |
| [ x] | INV-024 | Xử lý khách trả hàng từ đơn bán đến quyết toán | `/orders` | 0 | 730bc11 2026-12-07 | |

## Lượt 5 — Sản xuất (19 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | PRD-002 | Bóc tách BOM và kiểm tra nhu cầu vật tư | `/planning` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-003 | Thiết lập bán thành phẩm và BOM đầu vào | `/products` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-006 | Sao chép BOM giữa hai sản phẩm | `/products` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-007 | Tính lại giá vốn theo định mức sản phẩm | `/products` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-008 | Thêm công đoạn gia công vào sản phẩm | `/products` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-009 | Tạo công đoạn trong danh mục sản xuất | `/processes` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-014 | Gửi yêu cầu bổ sung NPL cho PFO | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-016 | Phân công xưởng theo công đoạn trên PFO | `/planning` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-018 | Xuất và bàn giao NPL cho xưởng gia công | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-020 | Phát hành PO gia công từ PFO | `/planning` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-022 | Nhận hàng gia công và xác nhận nhập kho | `/purchasing` | 2 | 730bc11 2026-12-07 | |
| [ x] | PRD-026 | Ghi lỗi và hướng xử lý trên phiếu QC | `/qc` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-030 | Xem báo cáo tổng hợp sản xuất | `/production-dashboard` | 1 | 730bc11 2026-12-07 | |
| [ x] | PRD-031 | Xem công đoạn đã cấu hình cho sản phẩm | `/routes` | 1 | 730bc11 2026-12-07 | |
| [x ] | PRD-019 | Ghi tiêu hao thực tế theo lệnh sản xuất | `/planning` | 0 | 730bc11 2026-12-07 | |
| [ x] | PRD-028 | Hoàn tất lệnh sản xuất và chốt nhập thành phẩm | `/planning` | 0 | 730bc11 2026-12-07 | |
| [ x] | PRD-015 | Tạo lệnh sản xuất và theo dõi công đoạn | `/planning` | 0 | 42cab65 2026-12-07 | Sửa theo #228 (draft) — xem lại khi duyệt PR |
| [ x] | PRD-023 | Ghi QC đầu mẫu trên lệnh sản xuất | `/planning` | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | PRD-024 | Kiểm tra giữa công đoạn trên lệnh sản xuất | `/planning` | 0 | 4a4ed4f 2026-12-04 | |

## Lượt 6 — Quy trình nghiệp vụ (16 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | BP-001 | Từ báo giá đến xuất kho và thu tiền | `/sales` | 5 | 730bc11 2026-12-07 | |
| [ x] | BP-002 | Từ đơn mua đến nhập kho và trả nhà cung cấp | `/purchasing` | 4 | 730bc11 2026-12-07 | |
| [ x] | BP-003 | Từ định mức đến kế hoạch, kiểm tra chất lượng và nhập hàng | `/planning` | 4 | 730bc11 2026-12-07 | |
| [x ] | BP-004 | Đối chiếu và điều chỉnh chênh lệch tồn kho | `/inventory` | 2 | 730bc11 2026-12-07 | |
| [ x] | BP-005 | Đối chiếu công nợ và thu tiền khách hàng | `/finance` | 3 | 730bc11 2026-12-07 | |
| [ x] | BP-006 | Đối chiếu công nợ và thanh toán nhà cung cấp | `/finance` | 3 | 730bc11 2026-12-07 | |
| [ x] | BP-007 | Từ yêu cầu thiết kế đến duyệt mẫu và chuyển in | `/designs` | 4 | 4a4ed4f 2026-12-04 | Đã sửa sau duyệt (KH-FLOW-FIX1) — vai trò tạo/sửa đơn thiết kế. |
| [ x] | BP-008 | Gia công ngoài và quản lý cấp phát nguyên phụ liệu | `/planning` | 4 | 730bc11 2026-12-07 | |
| [x ] | BP-009 | Kiểm tra chất lượng sản phẩm và xử lý sau kiểm tra | `/qc` | 4 | 730bc11 2026-12-07 | |
| [ x] | BP-010 | Từ khách hàng tiềm năng đến khách hàng chính thức và đơn đầu tiên | `/customers` | 4 | 0b88fcb 2026-12-08 | Sửa đường dẫn theo KH-PATH1 — xem lại |
| [ x] | BP-011 | Quản lý hồ sơ nhân viên từ tiếp nhận đến thôi việc | `/hr` | 4 | 730bc11 2026-12-07 | |
| [ x] | BP-012 | Từ chấm công, xét duyệt nghỉ phép đến chốt lương và chi trả | `/hr` | 4 | 730bc11 2026-12-07 | |
| [ x] | BP-013 | Quản lý dự án từ khởi tạo đến phân công, theo dõi và hoàn thành | `/projects` | 4 | 730bc11 2026-12-07 | |
| [ x] | BP-014 | Từ chiến dịch marketing đến chuyển đổi cơ hội và đơn hàng | `/marketing` | 4 | 730bc11 2026-12-07 | |
| [x ] | BP-015 | Từ trải nghiệm website cửa hàng đến đồng bộ đơn và xử lý bán hàng | `/orders` | 4 | 730bc11 2026-12-07 | |
| [x ] | BP-016 | Vận hành tác nghiệp với sự hỗ trợ của trợ lý Copilot | `/` | 4 | 730bc11 2026-12-07 | |

## Lượt 7 — Tài chính (13 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | FIN-001 | Thêm danh mục thu chi | `/finance` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-006 | Ghi nhận đặt cọc và các đợt thu theo đơn | `/orders` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-009 | Đối chiếu các đợt thu trên đơn bán | `/orders` | 1 | 4a4ed4f 2026-12-04 | |
| [x ] | FIN-008 | Xem công nợ phải thu và phải trả | `/finance` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-011 | Ghi nhận hoàn tiền khi khách trả dư | `/orders` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-015 | Cập nhật thông tin và hạch toán giao dịch | `/finance` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-016 | Xóa phiếu nháp và kiểm tra số đã thanh toán | `/orders` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-017 | Theo dõi biểu đồ dòng tiền | `/finance` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-018 | Lập phiếu chi cước vận chuyển theo đơn | `/inventory/deliveries` | 1 | f0614d9 2026-12-07 | Sửa theo #226 (menu Kho hàng & NCC) — xem lại. |
| [ x] | FIN-021 | Xem báo cáo thu chi theo tháng hoặc năm | `/finance` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-002 | Tra sổ quỹ theo tài khoản | `/finance` | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | FIN-010 | Cấn trừ Credit khách hàng vào đơn bán | `/orders` | 0 | 4a4ed4f 2026-12-04 | |
| [x ] | FIN-022 | Đối chiếu số dư và khóa kỳ kế toán | `/finance` | 0 | 8547ec7 2026-12-07 | |

## Lượt 8 — Câu hỏi thường gặp (25 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [x ] | FAQ-001 | Đăng nhập bị từ chối | `/login` | 2 | 730bc11 2026-12-07 | |
| [x ] | FAQ-002 | Đặt lại mật khẩu quá ngắn | `/users` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-003 | Menu biến mất khi thiếu gói hoặc quyền | `/subscription` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-004 | Vì sao tôi không thấy menu/nút hoặc gặp thông báo không đủ quyền? | — | 0 | 362bb81 2026-12-07 | |
| [ x] | FAQ-005 | Mẫu Excel không đúng loại dữ liệu | `/upload` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-006 | Thiếu mã sản phẩm hoặc mã nguyên liệu trong Excel BOM | `/upload` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-007 | Trùng số điện thoại khi nhập khách hàng | `/upload` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-008 | Excel chỉ nhập được một phần | `/upload` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-009 | Không chốt được đơn từ báo giá | `/sales` | 1 | 730bc11 2026-12-07 | |
| [x ] | FAQ-011 | Portal không xác thực được người duyệt báo giá | `/sales` | 1 | 730bc11 2026-12-07 | |
| [x ] | FAQ-012 | Không hủy được đơn đã hoàn thành hoặc đã giao | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-013 | Tạo phiếu xuất kho bị chặn vì thiếu hàng | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-014 | Booking và tồn khả dụng chưa đủ để xuất hàng | `/planning` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-015 | Phiếu nhập báo lỗi khi xác nhận | `/inventory` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-016 | Điều chỉnh kho không lưu được | `/inventory` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-017 | Nháp đơn mua hàng thiếu mặt hàng | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-018 | Chưa nhập số lượng thực nhận cho đợt giao | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-019 | Không tải được chi tiết đơn mua | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-020 | Số tiền thanh toán PO không hợp lệ | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [x ] | FAQ-021 | Lệnh sản xuất chưa tính BOM | `/planning` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-022 | MRP có nguyên phụ liệu còn thiếu | `/planning` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-024 | Phiếu QC cho kết quả không đạt | `/qc` | 1 | 730bc11 2026-12-07 | |
| [x ] | FAQ-025 | Không lưu được đợt thu tiền trên đơn bán | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-026 | Đơn bán không còn trong bảng phải thu | `/finance` | 1 | 730bc11 2026-12-07 | |
| [x ] | FAQ-027 | Khoản hoàn thu dư báo lỗi khi lưu | `/orders` | 1 | 730bc11 2026-12-07 | |

## Lượt 9 — Câu hỏi thường gặp (22 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | FAQ-028 | Không tải được báo cáo tài chính | `/finance` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-037 | Không tìm thấy bài hướng dẫn | `/` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-039 | Không tải lên được tệp chứng từ của SO | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-040 | Yêu cầu bị chặn với mã PACKAGE_REQUIRED | `/subscription` | 2 | 730bc11 2026-12-07 | |
| [ x] | FAQ-029 | Thiếu bản ghi chấm công | `/hr` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-030 | Số dư phép năm khác số dự kiến | `/hr` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-031 | Số công trên phiếu lương khác dự kiến | `/hr` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-032 | Không mở được màn hình nhân sự | `/hr` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-033 | Gửi thử SMTP thất bại | `/system/settings` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-034 | Kiểm tra lỗi kết nối GHTK hoặc Lalamove | `/system/settings` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-035 | Thiếu nút hóa đơn VAT hoặc EasyInvoice từ chối tạo nháp | `/orders` | 2 | 730bc11 2026-12-07 | |
| [ ] | FAQ-036 | Gửi thử ZNS báo lỗi / xem nhật ký | `/system/settings` | 1 | 54c3f1f 2026-12-07 | Bài mới (#217, cloud #125). Kiểm tra dòng FAILED; demo không gửi thật. |
| [ ] | FAQ-051 | Nhóm Sản xuất có thể tạo, sửa và xóa thiết kế không? | `/designs` | 0 | 0b88fcb 2026-12-08 | Bài mới (#213). Kiểm tra theo quyền nhóm Sản xuất. · Sửa đường dẫn theo KH-PATH1 — xem lại |
| [ x] | FAQ-010 | Đơn giá trên báo giá khác bảng giá | `/sales/pricelist` | 1 | 730bc11 2026-12-07 | |
| [ x] | FAQ-023 | Không tìm thấy lệnh kế hoạch sản xuất | `/planning` | 1 | 730bc11 2026-12-07 | |
| [x ] | FAQ-041 | Khi nào điểm bài tuyển dụng trở thành điểm chính thức? | `/hr` | 0 | 730bc11 2026-12-07 | |
| [ x] | FAQ-042 | AI có gửi dữ liệu khách hàng ra ngoài không? | `/` | 0 | 730bc11 2026-12-07 | |
| [ x] | FAQ-049 | Vì sao không ghi được giao dịch vào kỳ đã khóa? | `/finance` | 0 | 730bc11 2026-12-07 | |
| [ x] | FAQ-047 | Vì sao không hoàn tất được lệnh sản xuất? | `/planning` | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | FAQ-048 | Vì sao không chọn được dòng xuất để ghi tiêu hao? | `/planning` | 0 | 4a4ed4f 2026-12-04 | |
| [x ] | FAQ-045 | Vì sao không chốt được dòng kiểm kê? | `/inventory/stocktake` | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | FAQ-050 | Vì sao số sổ quỹ khác tổng thu chi? | `/finance` | 0 | 730bc11 2026-12-07 | |
| [x ] | FAQ-043 | Vì sao không chốt được tồn đầu kỳ? | `/inventory/opening-stock` | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | FAQ-044 | Vì sao không ghi được QC trên PFO? | `/planning` | 0 | 4a4ed4f 2026-12-04 | |

## Lượt 10 — Quản trị & tích hợp (13 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | ADM-002 | Cấu hình banner, con dấu và màu mẫu in | `/system/settings` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | ADM-003 | Tạo mẫu hợp đồng dùng lại trên đơn bán | `/system/settings` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | ADM-004 | Tạo mẫu email gửi khách hàng | `/system/settings` | 2 | 4a4ed4f 2026-12-04 | |
| [x ] | ADM-005 | Cấu hình máy chủ SMTP | `/system/settings` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | ADM-012 | Kiểm tra quyền xem báo cáo thu chi | `/finance` | 2 | 4a4ed4f 2026-12-04 | |
| [x ] | ADM-014 | Đặt lại mật khẩu cho người dùng nội bộ | `/users` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | ADM-020 | Lấy URL webhook Lalamove | `/system/settings` | 2 | 8547ec7 2026-12-07 | |
| [ x] | ADM-021 | Lưu cấu hình hóa đơn điện tử EasyInvoice | `/system/settings` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | ADM-022 | Cấu hình GHTK và Lalamove | `/system/settings` | 2 | 8547ec7 2026-12-07 | |
| [ x] | ADM-024 | Kiểm tra kết nối đối tác vận chuyển | `/system/settings` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | ADM-018 | Tra cứu bộ lọc của API tích hợp | `/system/settings` | 2 | f0614d9 2026-12-07 | Sửa theo #226 (menu Kho hàng & NCC) — xem lại. |
| [ x] | ADM-019 | Phân biệt phân trang màn hình và lỗi truy cập API | `/orders` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | ADM-026 | Khôi phục mẫu thông báo giao hàng | `/system/settings` | 0 | 8547ec7 2026-12-07 | |

## Lượt 11 — Nhân sự, Dự án (24 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [x ] | HR-001 | Tạo và cập nhật hồ sơ nhân viên | `/hr` | 2 | 730bc11 2026-12-07 | |
| [ x] | HR-006 | Tạo ca và đặt số ngày làm mỗi tuần | `/hr` | 3 | 730bc11 2026-12-07 | |
| [ x] | HR-007 | Ghi giờ vào và giờ ra | `/hr` | 2 | 730bc11 2026-12-07 | |
| [ x] | HR-008 | Bổ sung bản ghi chấm công thiếu | `/hr` | 2 | 730bc11 2026-12-07 | |
| [ x] | HR-009 | Điều chỉnh bản ghi chấm công | `/hr` | 2 | 730bc11 2026-12-07 | |
| [ x] | HR-010 | Đăng ký nghỉ phép cho nhân viên | `/hr` | 2 | 730bc11 2026-12-07 | |
| [x ] | HR-011 | Duyệt hoặc từ chối đơn nghỉ phép | `/hr` | 2 | 730bc11 2026-12-07 | |
| [x ] | HR-012 | Xem số dư phép năm | `/hr` | 2 | 730bc11 2026-12-07 | |
| [x ] | HR-016 | Tạo phiếu và tính lương theo ngày hoặc giờ | `/hr` | 3 | 730bc11 2026-12-07 | |
| [ x] | HR-017 | Lọc và kiểm tra danh sách lương theo tháng | `/hr` | 2 | 730bc11 2026-12-07 | |
| [ x] | HR-019 | Xem chi tiết phiếu lương | `/hr` | 2 | 730bc11 2026-12-07 | |
| [x ] | HR-020 | Tạo tin tuyển dụng ở trạng thái nháp | `/hr` | 2 | 730bc11 2026-12-07 | |
| [ x] | HR-021 | Tra cứu hồ sơ ứng viên đã có | `/hr` | 2 | 730bc11 2026-12-07 | |
| [ x] | HR-023 | Tạo và công bố đợt đánh giá 360 | `/hr` | 2 | 730bc11 2026-12-07 | |
| [ x] | HR-026 | Duyệt bài đánh giá ứng viên và xác nhận điểm chính thức | `/hr` | 0 | 730bc11 2026-12-07 | |
| [ x] | PJT-001 | Tạo dự án chung | `/projects` | 1 | 730bc11 2026-12-07 | |
| [ x] | PJT-002 | Quản lý thành viên dự án | `/projects/:id` | 1 | 730bc11 2026-12-07 | |
| [ x] | PJT-003 | Kiểm tra quyền xem dự án | `/projects` | 1 | 730bc11 2026-12-07 | |
| [ x] | PJT-004 | Thêm mốc vào dự án | `/projects` | 1 | 730bc11 2026-12-07 | |
| [x] | PJT-006 | Phân công công việc trong dự án | `/projects` | 1 | 0d2aff2c 2026-12-25 | Rà lại theo v0.31.18 (#555, #557): người được giao chỉ sửa trạng thái/mô tả. |
| [x] | PJT-007 | Đặt mức độ ưu tiên cho công việc | `/tasks` | 1 | 0d2aff2c 2026-12-25 | Sửa nhãn Khẩn và Cao theo v0.31.18 (#555). |
| [x] | PJT-008 | Đổi trạng thái công việc dự án | `/projects` | 1 | 0d2aff2c 2026-12-25 | Rà lại theo v0.31.18 (#555, #557): chọn nhanh trạng thái trên bảng, giới hạn sửa của người được giao. |
| [x ] | PJT-011 | Theo dõi tiến độ dự án | `/projects` | 1 | 730bc11 2026-12-07 | |
| [x ] | PJT-012 | Đánh dấu dự án hoàn thành | `/projects` | 1 | 730bc11 2026-12-07 | |

## Lượt 12 — Thiết kế (8 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ ] | designs-guide | Phạm vi tính năng Thiết kế in/thêu | `/designs` | 0 | f04046d 2026-12-07 | Đã sửa sau duyệt (KH-FIX3) — xem lại câu điều kiện quyền/gói. |
| [ x] | DES-001 | Tạo yêu cầu thiết kế và liên kết đơn hàng | `/designs` | 3 | 4a4ed4f 2026-12-04 | Đã sửa sau duyệt (KH-FLOW-FIX1) — vai trò tạo/sửa đơn thiết kế. |
| [x ] | DES-003 | Tải tệp thiết kế lên đơn thiết kế | `/designs` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | DES-005 | Xếp sơ đồ thiết kế in và thêu đa mặt | `/designs` | 3 | f04046d 2026-12-07 | Đã sửa sau duyệt (KH-FIX3) — xem lại câu điều kiện quyền/gói. |
| [ x] | DES-007 | Gửi link demo thiết kế cho khách hàng duyệt | `/designs` | 2 | 4a4ed4f 2026-12-04 | Đã sửa sau duyệt (KH-FLOW-FIX1) — vai trò tạo/sửa đơn thiết kế. |
| [ x] | DES-010 | Duyệt và chốt mẫu thiết kế | `/designs` | 2 | 4a4ed4f 2026-12-04 | Đã sửa sau duyệt (KH-FLOW-FIX1) — vai trò tạo/sửa đơn thiết kế. |
| [ x] | DES-011 | Chuyển đơn thiết kế đã chốt sang xưởng in | `/designs` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | DES-012 | Tra cứu và theo dõi tiến độ đơn thiết kế | `/designs` | 2 | 4a4ed4f 2026-12-04 | Đã sửa sau duyệt (KH-FLOW-FIX1) — vai trò tạo/sửa đơn thiết kế. |

## Lượt 13 — AI, Marketing (26 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | AI-001 | Xác định các việc Copilot hỗ trợ | `/` | 1 | 730bc11 2026-12-07 | |
| [ x] | AI-002 | Kiểm tra gói và cấu hình AI trên Cloud | `/` | 1 | 730bc11 2026-12-07 | |
| [ x] | AI-003 | Kiểm tra phạm vi dữ liệu của Copilot | `/` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | AI-004 | Mở Copilot và quản lý hội thoại | `/` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | AI-005 | Gửi câu hỏi cho ERP4U Copilot | `/` | 1 | 4a4ed4f 2026-12-04 | |
| [x ] | AI-006 | Kiểm tra nguồn tham khảo trong phản hồi | `/` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | AI-007 | Yêu cầu Copilot soạn nháp đơn mua hàng | `/purchasing` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | AI-008 | Duyệt bản nháp đơn mua hàng | `/purchasing` | 2 | 730bc11 2026-12-07 | |
| [ x] | AI-009 | Bỏ bản nháp đang chờ | `/` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | AI-010 | Nhờ Copilot phân tích một cảnh báo | `/alerts` | 1 | 730bc11 2026-12-07 | |
| [ x] | AI-011 | Đính kèm chứng từ để Copilot đọc | `/purchasing` | 1 | 4a4ed4f 2026-12-04 | |
| [x ] | AI-012 | Đối chiếu dữ liệu đọc từ chứng từ mua hàng | `/purchasing` | 2 | 4a4ed4f 2026-12-04 | |
| [ x] | AI-013 | Nhập câu hỏi Copilot bằng giọng nói | `/` | 2 | 0b88fcb 2026-12-08 | Sửa đường dẫn theo KH-PATH1 — xem lại |
| [ x] | AI-014 | Tiếp quản hội thoại chatbot bán hàng | `/chatbot/inbox` | 2 | 730bc11 2026-12-07 | |
| [x ] | AI-015 | Nhận biết khi hết hạn mức AI | `/` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | AI-016 | Đối chiếu quyền nhóm khi dùng AI | `/` | 1 | 730bc11 2026-12-07 | |
| [ x] | AI-017 | Xử lý khi câu trả lời Copilot sai | `/` | 1 | 4a4ed4f 2026-12-04 | |
| [ x] | AI-018 | Quyền riêng tư khi dùng AI | `/` | 1 | 730bc11 2026-12-07 | |
| [ x] | AI-019 | Đọc lịch sử của một hội thoại chatbot | `/chatbot/inbox/:id` | 1 | 730bc11 2026-12-07 | |
| [x ] | AI-020 | Tìm yêu cầu tư vấn và báo giá từ chatbot | `/chatbot/requests` | 1 | 730bc11 2026-12-07 | |
| [x ] | AI-021 | Kiểm tra chi tiết yêu cầu tư vấn từ chatbot | `/chatbot/requests/:id` | 1 | 730bc11 2026-12-07 | |
| [ x] | AI-022 | Xem số liệu sử dụng trên AI Dashboard | `/ai-dashboard` | 1 | 730bc11 2026-12-07 | |
| [x ] | MKT-001 | Tạo bản nháp chiến dịch marketing | `/marketing` | 1 | 730bc11 2026-12-07 | |
| [ x] | MKT-003 | Xem phân khúc khách hàng | `/marketing` | 1 | 730bc11 2026-12-07 | |
| [ x] | MKT-019 | Kiểm tra các kênh bán hàng Social | `/social/channels` | 1 | 730bc11 2026-12-07 | |
| [ x] | MKT-020 | Lọc và xem đơn hàng từ kênh Social | `/social/orders` | 1 | 730bc11 2026-12-07 | |

## Lượt 14 — Website & CMS, Ngành nghề (21 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | WEB-001 | Kiểm tra cấu hình trang chủ website | — | 0 | 730bc11 2026-12-07 | |
| [ x] | WEB-002 | Cập nhật banner cửa hàng | — | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | WEB-003 | Kiểm tra nội dung giới thiệu và chính sách | — | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | WEB-004 | Kiểm tra thiết lập ẩn trang trên website | — | 0 | 730bc11 2026-12-07 | |
| [ x] | WEB-005 | Quản lý bản ghi bài blog | — | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | WEB-006 | Đọc và lưu danh mục blog | — | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | WEB-007 | Tra cứu tệp dùng cho nội dung website | — | 0 | 43ea40c 2026-12-04 | |
| [ x] | WEB-008 | Chọn sản phẩm hiển thị trên website | `/website-products` | 2 | 730bc11 2026-12-07 | |
| [ x] | WEB-009 | Đặt giá và thứ tự sản phẩm website | `/website-products` | 2 | 730bc11 2026-12-07 | |
| [ x] | WEB-010 | Kiểm tra dữ liệu SEO trả về cho website | — | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | WEB-011 | Mở trang sản phẩm từ màn hình quản trị | `/website-products` | 1 | 730bc11 2026-12-07 | |
| [ x] | WEB-012 | Xuất bản bài blog trên Cloud | — | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | WEB-013 | Gỡ bài blog khỏi danh sách công khai | — | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | WEB-014 | Tìm đơn hàng đến từ website | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | IND-001 | Playbook ERP4U cho ngành may mặc và đồng phục | — | 0 | 730bc11 2026-12-07 | |
| [ x] | IND-002 | Playbook ERP4U cho ngành thương mại và phân phối | — | 0 | 4a4ed4f 2026-12-04 | |
| [x ] | IND-003 | Playbook ERP4U cho ngành sản xuất SME | — | 0 | 4a4ed4f 2026-12-04 | |
| [ x] | IND-004 | Playbook ERP4U cho ngành giáo dục và đào tạo | — | 0 | 730bc11 2026-12-07 | |
| [x ] | IND-005 | Playbook ERP4U cho ngành dịch vụ chuyên nghiệp | — | 0 | 730bc11 2026-12-07 | |
| [x ] | IND-006 | Playbook ERP4U cho ngành bán lẻ | — | 0 | 730bc11 2026-12-07 | |
| [x ] | IND-007 | Playbook ERP4U cho ngành thương mại điện tử | — | 0 | 730bc11 2026-12-07 | |

## Lượt 15 — Thuật ngữ (15 bài)

| Duyệt | ID | Tiêu đề | Mở màn hình | Thiếu ảnh | Xác minh code | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| [ x] | GLO-001 | ERP4U và gói tính năng | `/subscription` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-002 | Môi trường triển khai và gói thuê bao | `/subscription` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-003 | RBAC và nhóm quyền | `/users/groups` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-004 | Dữ liệu danh mục | `/products` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-005 | Lead và khách hàng | `/sales` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-006 | Báo giá và đơn hàng bán (SO) | `/orders` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-007 | Đơn mua hàng (PO) và phiếu nhập kho (GRN) | `/purchasing` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-008 | Nguyên phụ liệu (NPL) và bán thành phẩm (BTP) | `/inventory` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-009 | Định mức nguyên phụ liệu (BOM) | `/products` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-010 | Quy trình công đoạn và hoạch định nhu cầu vật tư (MRP) | `/planning` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-011 | Giữ hàng (booking) và tồn khả dụng | `/planning` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-012 | Phiếu kiểm tra chất lượng (QC) | `/qc` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-013 | Công nợ phải thu (AR) và phải trả (AP) | `/finance` | 1 | 730bc11 2026-12-07 | |
| [x ] | GLO-014 | Lợi nhuận đơn bán và dòng tiền | `/finance` | 1 | 730bc11 2026-12-07 | |
| [ x] | GLO-015 | Lệnh sản xuất (PFO) và trạng thái chứng từ | `/planning` | 1 | 730bc11 2026-12-07 | |

## Đợt v0.31.14 — Bán hàng, POS, Tài chính

| ID | Tiêu đề | Thay đổi | Mở màn hình | Duyệt |
|---|---|---|---|---|
| SAL-016 | Thanh toán bán lẻ tại POS | Chiết khấu tay, người duyệt vượt hạn mức, xóa giảm giá khi giỏ trống và in bill tại quầy | `/sales/pos` | [x] |
| ADM-029 | Chọn mẫu in và khổ giấy cho báo giá, phiếu bán hàng, bill POS | Mẫu Bill POS mặc định dùng chung cho quầy và Portal | `/system/settings?tab=print_branding` | [x] |
| FIN-003 | Lập phiếu thu và phiếu chi | Kiểm tra tổng phân bổ theo SO trước khi lưu | `/finance` | [x] |
| FIN-006 | Ghi nhận đặt cọc và các đợt thu theo đơn | Tạo Credit hoặc hoàn tiền mặt khi thu vượt | `/orders` | [x] |
| FIN-020 | Xem chi phí dự kiến và lợi nhuận đơn bán | Trừ phiếu hoàn khỏi thực thu, tránh tính trùng vào thực chi | `/finance` | [x] |
| ADM-032 | Bật hoặc tắt kiểm tồn khi khách đặt đơn online | Bài mới về mặc định tắt, giữ chỗ 5 ngày và các ngoại lệ | `/system/settings?tab=operations` | [x] |

## Đợt v0.31.14 — Kho, Sản xuất, Nhân sự

| ID | Tiêu đề | Thay đổi | Mở màn hình | Duyệt |
| --- | --- | --- | --- | --- |
| INV-021 | Lập và chốt phiếu kiểm kê kho | Bổ sung điều kiện tách người lập/người đếm và người chốt (#504, #511, #513); đảo phiếu bắt buộc lý do, hiển thị lý do trên banner và không đảo lần hai (#521). | `/inventory/stocktake` | [x] |
| INV-023 | Trả hàng nhà cung cấp và nhập hoàn NPL gia công | Bổ sung hướng dẫn huỷ phiếu trả NCC và thông báo chặn khi phiếu đã tất toán hoặc phiếu thu hoàn tiền NCC đã hoàn tất (#521). | `/inventory` | [x] |
| PRD-015 | Tạo lệnh sản xuất và theo dõi công đoạn | Làm rõ xác nhận phiếu xuất kho NPL không tự chuyển lệnh SX sang Đang sản xuất; người dùng bấm Bắt đầu (#531). | `/planning` | [x] |
| INV-015 | Xuất NPL cho sản xuất hoặc gia công | Bổ sung lưu ý xác nhận phiếu xuất kho NPL không tự chuyển lệnh SX sang Đang sản xuất, vẫn cần bấm Bắt đầu (#531). | `/purchasing` | [x] |
| FAQ-023 | Không tìm thấy lệnh kế hoạch sản xuất | Bổ sung quy tắc đóng PFO: lệnh SX đã huỷ (và WorkOrder thuộc lệnh đó) không chặn đóng PFO (#539). | `/planning` | [x] |
| HR-016 | Tạo phiếu và tính lương theo ngày hoặc giờ | Bổ sung công thức BHXH theo ca giờ trên lương thô trước làm tròn, trừ giờ nghỉ giữa ca, phiếu cũ hiển thị Chưa có dữ liệu (#520), và xác nhận/sửa công chuẩn mặc định 26 (#507, #509). | `/hr` | [x] |
| HR-019 | Xem chi tiết phiếu lương | Bổ sung chi tiết dòng Giờ nghỉ đã trừ (phiếu cũ hiển thị Chưa có dữ liệu), Nguồn số công, BHXH và cảnh báo công chuẩn 26 (#520, #507, #509). | `/hr` | [x] |
| FAQ-031 | Số công trên phiếu lương khác dự kiến | Bổ sung giải thích phiếu cũ để trống giờ nghỉ (Chưa có dữ liệu), BHXH ca giờ và cảnh báo công chuẩn 26 (#520, #507, #509). | `/hr` | [x] |

## Đợt v0.31.14 — bổ sung

| ID | Tiêu đề | Thay đổi | Mở màn hình | Duyệt |
| --- | --- | --- | --- | --- |
| FAQ-045 | Vì sao không chốt được dòng kiểm kê? | Bổ sung quy tắc tách người lập/người đếm và người chốt (#504, #511, #513) và điều kiện đảo phiếu kiểm kê bắt buộc lý do, chỉ đảo một lần (#521). | `/inventory/stocktake` | [x] |
| PRD-033 | Huỷ lệnh sản xuất và hoàn nguyên phụ liệu chưa dùng | Bổ sung quy tắc lệnh SX đã huỷ (và WorkOrder thuộc lệnh đó) không chặn đóng PFO (#539) và chặn xác nhận PXK NPL gắn lệnh đã huỷ (#531). | `/planning` | [x] |
| HR-017 | Lọc và kiểm tra danh sách lương theo tháng | Bổ sung hướng dẫn xử lý banner cảnh báo công chuẩn mặc định 26 ngày trên danh sách lương và nút Xác nhận dùng 26 (#507, #509). | `/hr` | [x] |
| BP-002 | Từ đơn mua đến nhập kho và trả nhà cung cấp | Bổ sung bước trả hàng NCC, huỷ phiếu trả NCC cần lý do và thông báo chặn khi đã tất toán/hoàn tất (#521), dẫn chiếu kiểm kê (#504). | `/purchasing` | [x] |
| BP-008 | Gia công ngoài và quản lý cấp phát nguyên phụ liệu | Bổ sung lưu ý xác nhận PXK NPL không tự chuyển lệnh SX sang Đang sản xuất, cảnh báo vượt BOM, chặn xuất lệnh đã huỷ (#531), huỷ phiếu trả (#521) và đóng PFO (#539). | `/planning` | [x] |
| ROLE-004 | Hướng dẫn theo vai trò · Nhân viên kho | Cập nhật thao tác xuất NPL (#531), huỷ phiếu trả NCC (#521), tách người chốt và đảo phiếu kiểm kê (#504, #511, #513, #521); liên kết ADM-031. | `/inventory` | [x] |
| ROLE-005 | Hướng dẫn theo vai trò · Điều độ sản xuất | Cập nhật nút Bắt đầu sau PXK NPL, cảnh báo hoàn tất lệnh (#531), huỷ lệnh không chặn đóng PFO (#539); liên kết ADM-031. | `/planning` | [x] |
| ROLE-007 | Hướng dẫn theo vai trò · Nhân viên nhân sự | Cập nhật xử lý banner công chuẩn 26 (#507, #509), giờ nghỉ đã trừ và BHXH ca giờ (#520); liên kết ADM-031. | `/hr` | [x] |

## Đợt v0.31.17 — Giá vốn sản xuất & Lợi nhuận SO

| ID | Tiêu đề | Thay đổi | Mở màn hình | Duyệt |
| --- | --- | --- | --- | --- |
| FIN-020 | Xem chi phí dự kiến và lợi nhuận đơn bán | Bổ sung cột “Dự toán gốc” (chốt khi xác nhận SO/POS, không cộng dòng thêm sau xác nhận), nhãn “ước tính lại” trên “Tổng Chi Dự Kiến” và đổi tên cột “LN dự kiến (ước tính lại)”. | `/finance` | [x] |
| PRD-034 | Đọc giá thành đơn vị trên PFO và lệnh sản xuất | Bài mới hướng dẫn đọc “Giá thành / đơn vị” trên chi tiết PFO (kèm “đã có giá x/y TP”) và chi tiết lệnh SX, ý nghĩa nhãn nguồn giá và cách xử lý khi thiếu chứng từ/tạm tính. | `/planning` | [x] |
| PRD-035 | Đối chiếu định mức vật tư chốt khi phát hành lệnh sản xuất | Bài mới hướng dẫn định mức vật tư chốt khi phát hành lệnh (“lúc phát lệnh” / “tính lại”), nhãn “ước tính lại” và điều kiện ẩn “Chênh lệch”. | `/planning` | [x] |
## Đợt v0.31.18 — Kanban công việc & Dashboard dự án

| ID | Tiêu đề | Thay đổi | Mở màn hình | Duyệt |
| --- | --- | --- | --- | --- |
| PJT-013 | Theo dõi công việc bằng bảng Kanban | Bài mới hướng dẫn bật chế độ Kanban ở `/workspace` (`/tasks`) và tab Công việc của dự án, đọc thẻ 4 cột, kéo đổi trạng thái, lọc Việc của tôi/quá hạn và quy tắc quyền kéo/sửa theo PR #557, #558. | `/tasks` | [ ] |
| PJT-014 | Đọc dashboard dự án | Bài mới hướng dẫn đọc 4 ô chỉ số đầu trang Quản lý Dự án, khối lượng theo người, bảng Dự án cần chú ý và khối Ngân sách so với thực tế (chỉ hiện khi có quyền `PROJECTS:view_cost_price`). | `/projects` | [ ] |
| PJT-008 | Đổi trạng thái công việc dự án | Bổ sung cách chuyển sang chế độ Kanban và kéo thả thẻ sang cột trạng thái mong muốn; đổi trạng thái bài về `review`. | `/projects` | [ ] |
| PJT-011 | Theo dõi tiến độ dự án | Bổ sung hướng dẫn xem tổng quan và bảng “Dự án cần chú ý” trên dashboard đầu trang Quản lý Dự án; đổi trạng thái bài về `review`. | `/projects` | [ ] |
| PJT-006 | Phân công công việc trong dự án | Sửa câu về quyền người được giao việc theo PR #557 (chỉ đổi được trạng thái và mô tả, không đổi được người phụ trách); đổi trạng thái bài về `review`. | `/projects` | [ ] |
