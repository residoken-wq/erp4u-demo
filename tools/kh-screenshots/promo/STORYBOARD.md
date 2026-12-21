# Kịch bản video giới thiệu ERP4U (KH-PROMO-VIDEO1)

Thời gian tính theo video cuối (đã tăng tốc 1,25 lần). Tổng kịch bản: 99.5s (giới hạn 120s); thực tế đo sau khi dựng nằm ở báo cáo.
Mọi chữ chỉ mô tả điều đang hiện trên màn hình đoạn đó. Chân trang cố định: "Dữ liệu minh hoạ trên bản demo".
Nguồn đúng một: `promo-plan.mjs` (file này được sinh từ đó). Chỉ xem/điều hướng, mọi request ghi bị chặn.
Không có: trợ lý AI/Copilot (nút và mục menu AI bị ẩn khi quay), số liệu hiệu quả, lời chứng thực, tên khách hàng thật, so sánh sản phẩm khác.

| # | Giây | Nhóm tính năng | Route demo | Thao tác hiển thị | Chữ trên màn hình | Minh chứng (route + mã bài KH) |
|---|------|----------------|------------|-------------------|--------------------|-------------------------------|
| 1 | 0–3 | Intro CONIX | - | Intro thương hiệu có sẵn (branding.mjs) | (logo CONIX) | - |
| 2 | 3–7 | Mở đầu | / | Thẻ chữ phủ lên trang tổng quan đang tải | Đơn hàng, kho, công nợ nằm rải rác trong nhiều file? / ERP4U gom dữ liệu về một hệ thống. | Thẻ chữ, không phải tính năng; KH: - |
| 3 | 7–12.5 | Tổng quan | / | di chuột tới "Doanh thu tháng này"; di chuột tới "Cảnh báo tồn kho"; di chuột tới "Công việc của tôi" | Tổng quan điều hành: đơn hôm nay, doanh thu tháng / Cảnh báo tồn kho và công việc cần xử lý | /; KH: ROLE-001 |
| 4 | 12.5–18 | Bán hàng & CRM | /sales | di chuột tới "Khách hàng Test S10"; bấm "Báo Giá (" | CRM: theo dõi lead và báo giá của khách hàng | /sales; KH: SAL-001 |
| 5 | 18–23.5 | Bán hàng & CRM | /orders | di chuột tới "Công Nợ"; bấm "Chờ Duyệt" | Đơn hàng: tổng giá trị, đã thu và còn phải thu / Lọc đơn theo trạng thái xử lý | /orders; KH: SAL-010, FIN-008 |
| 6 | 23.5–28.5 | Kho | /inventory | di chuột tới "Kho Thành Phẩm"; bấm "Kho Nguyên Phụ Liệu" | Tồn kho theo từng kho và từng mã hàng | /inventory; KH: INV-005 |
| 7 | 28.5–32 | Kho | /inventory/stocktake | di chuột tới "Quy trình kiểm kê chuẩn"; di chuột tới "Đã chốt" | Kiểm kê kho theo phiếu, ghi người đếm và người chốt | /inventory/stocktake; KH: INV-021 |
| 8 | 32–35.5 | Mua hàng & NCC | /purchasing | di chuột tới "Mua NPL"; bấm "Gia Công" | Mua hàng: theo dõi đơn mua nguyên liệu và gia công | /purchasing; KH: INV-012 |
| 9 | 35.5–39 | Mua hàng & NCC | /suppliers | di chuột tới "Tổng Công Nợ"; bấm "Quản Lý Công Nợ" | Công nợ nhà cung cấp trên một màn hình | /suppliers; KH: FIN-008 |
| 10 | 39–42.5 | Kế hoạch & Sản xuất | /planning | di chuột tới "Khởi tạo / Tính BOM"; di chuột tới "Chờ Giao Gia Công" | Lệnh sản xuất theo dõi theo từng công đoạn | /planning; KH: PRD-016 |
| 11 | 42.5–46.5 | Kế hoạch & Sản xuất | /planning | bấm "Nhu cầu NPL"; di chuột tới "Còn Thiếu" | Nhu cầu nguyên liệu: cần đặt, đã nhập, còn thiếu | /planning (tab Nhu cầu NPL); KH: PRD-002 |
| 12 | 46.5–50 | Kho | /planning | bấm "Booking giữ hàng"; di chuột tới "DEMO-TEST-SP-01" | Giữ hàng (booking) cho đơn bán, theo mã hàng | /planning (tab Booking giữ hàng); KH: INV-007 |
| 13 | 50–53 | Kế hoạch & Sản xuất | /qc | di chuột tới "Tổng phiếu"; di chuột tới "Danh sách PO GC Cần QC" | Kiểm tra chất lượng (QC) theo phiếu | /qc; KH: PRD-026 |
| 14 | 53–57 | Tài chính | /finance | di chuột tới "Tổng Thu"; di chuột tới "Số Dư Quỹ TM" | Tài chính: tổng thu, chi thực tế và số dư quỹ | /finance; KH: FIN-002, FIN-017 |
| 15 | 57–61 | Tài chính | /finance | bấm "Hàng Khách Trả"; di chuột tới "RT-261221-001" | Phiếu trả hàng của khách và quyết toán tiền | /finance (tab Hàng Khách Trả); KH: FIN-011 |
| 16 | 61–65 | Nhân sự | /hr | bấm "Nghỉ phép"; di chuột tới "Đã duyệt" | Nhân sự: đơn nghỉ phép và trạng thái duyệt | /hr (tab Nghỉ phép); KH: HR-011 |
| 17 | 65–69 | Nhân sự | /hr | bấm "Lương"; di chuột tới "Chờ duyệt" | Phiếu lương theo tháng, có trạng thái duyệt | /hr (tab Lương); KH: HR-017 |
| 18 | 69–72.5 | Dự án & cộng tác | /projects | di chuột tới "Tổng số dự án"; di chuột tới "Tiến độ" | Dự án: theo dõi tiến độ và trạng thái từng dự án | /projects; KH: PJT-011 |
| 19 | 72.5–76 | Dự án & cộng tác | /workspace | bấm "Thảo luận"; di chuột tới "DEMO-S10 Thảo luận dự án Test" | Thảo luận nội bộ ngay trong không gian làm việc | /workspace (tab Thảo luận); KH: COR-028 |
| 20 | 76–79.5 | Marketing | /marketing | di chuột tới "Chiến dịch Test 01" | Marketing: chiến dịch email ở trạng thái nháp | /marketing; KH: MKT-001 |
| 21 | 79.5–84 | Phân quyền | /users/groups | di chuột tới "Kinh doanh"; di chuột tới "Kế toán"; di chuột tới "Nhân sự" | Phân quyền theo nhóm người dùng / Kinh doanh, kho, kế toán, nhân sự | /users/groups; KH: GS-005, GLO-003 |
| 22 | 84–88.5 | Knowledge Hub | /help | cuộn xuống; di chuột tới "Danh Mục Hướng Dẫn" | Knowledge Hub: hướng dẫn theo quy trình / ngay trong hệ thống | /help; KH: ROLE-001 |
| 23 | 88.5–92 | Kết | / | di chuột tới "Kho hàng & NCC"; di chuột tới "Sản xuất (MRP)"; di chuột tới "Tài chính (Thu/Chi)" | Một hệ thống cho bán hàng, kho, / sản xuất, tài chính và nhân sự | / (thanh menu các nhóm chức năng); KH: - |
| 24 | 92–96 | Kết | / | Thẻ mời dùng thử | Dùng thử bản demo / erp4u-demo.conix.cloud | Thẻ chữ mời dùng thử; KH: - |
| 25 | 96–99.5 | Outro CONIX | - | Outro thương hiệu có sẵn | (logo CONIX) | - |

## Tính năng bỏ qua
- Cổng báo giá cho khách (/portal/quote/:uuid): cần mã liên kết cụ thể, không mở được nếu không tạo dữ liệu.
- Khoá kỳ kế toán, sổ quỹ chi tiết, báo cáo thu chi: màn hình trên demo rỗng/số 0, không minh chứng được.
- Sản phẩm trên website: demo hiển thị 0 sản phẩm, giá 0đ.
- Chấm công: màn hình chờ chọn nhân viên, không có dữ liệu.
- Trợ lý AI/Copilot: cấu hình AI trên demo lỗi (theo yêu cầu task).
