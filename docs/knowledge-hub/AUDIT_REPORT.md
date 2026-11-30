# G0 — Kiểm kê Knowledge Hub

Repo `erp4u-demo`, edition Core công khai, baseline nhiệm vụ `884d359` (v0.20.1), branch `docs/knowledge-hub-p0`. Bằng chứng lấy từ worktree giao nhiệm vụ. SHA triển khai và hành vi theo vai trò còn pending. Node v24.18.0, npm 11.16.0.

| Gói | Có bằng chứng mã nguồn | Trong đó hành động API | Unknown |
| --- | ---: | ---: | ---: |
| CORE | 214 | 193 | 7 |
| SALES | 59 | 58 | 7 |
| INVENTORY | 94 | 89 | 1 |
| PRODUCTION | 64 | 59 | 2 |
| FINANCE | 26 | 24 | 0 |
| DESIGN | 0 | 0 | 1 |
| HR | 2 | 0 | 0 |
| PROJECTS | 2 | 0 | 2 |
| MARKETING | 2 | 0 | 2 |
| WEBSITE | 0 | 0 | 1 |
| AI | 0 | 0 | 7 |
| **Tổng** | **463** | **423** | **30** |

Registry có 493 bản ghi gồm module, endpoint và ứng viên. `verified` xác nhận cấu trúc mã nguồn. Cột hành động API đếm cả endpoint đọc và nội bộ, nên một bài có thể bao phủ nhiều hành động. Route cấp module chỉ là nơi tra cứu liên quan. Chỉ những nhãn trong `ui_actions` đã có trích dẫn màn hình. Quyền giữ nguyên khóa và action trong decorator, kèm tên decorator để phân biệt `@Perm` với `@RequirePermission`. Mảng quyền rỗng cần đọc guard và kiểm quyền runtime trước khi đưa vào bài. Phụ thuộc gói dựa trên decorator và bảng gói. Với điều kiện thực tế, xem `src/common/packages/entitlement.guard.ts:23`, `src/auth/permissions.guard.ts:21`, `docs/RBAC-MATRIX.md:127` và `docs/RBAC-ROUTES.md:19`. Một phần registry được trích từ decorator HTTP dạng literal. Các hành động UI không có ánh xạ rõ và các route add-on còn pending. Client AI và billing Cloud cần đối chiếu riêng. `src/erp4u-core.module.ts:95`, `src/erp4u-core.module.ts:100`.

Có **33 mục hiện hữu** gồm 20 bài, 8 mục media, 5 mục changelog. Đề xuất keep 4, update 21, merge 0, archive 0, unknown 8. Keep là quyết định kiểm kê sơ bộ. Tất cả đang ở `existing-unverified`.

| Nhóm | Có bằng chứng tính năng | Có nội dung liên quan | Thiếu nội dung | Unsupported/unknown |
| --- | ---: | ---: | ---: | ---: |
| GS | 9 | 1 | 8 | 3 |
| COR | 25 | 0 | 25 | 5 |
| SAL | 20 | 4 | 16 | 5 |
| INV | 21 | 0 | 21 | 7 |
| PRD | 23 | 3 | 20 | 7 |
| FIN | 18 | 5 | 13 | 4 |
| BP | 6 | 2 | 4 | 0 |
| FAQ | 29 | 0 | 29 | 7 |
| **Tổng** | **151** | **15** | **136** | **38** |

FAQ P0 tạm gồm 36 slot theo nhóm nghiệp vụ và nền tảng, để nhóm HR FAQ-029–032 sang phạm vi tiếp theo, chờ Owner xác nhận. Chỉ đánh dấu nội dung liên quan khi có liên kết cụ thể đến ứng viên. Nội dung tổng quan và media được tính là độ phủ sơ bộ ở các slot đã ánh xạ. Chưa có slot QA chấp nhận. Backlog chỉ lấy các hàng có bằng chứng, sau khi Owner duyệt phạm vi.

**Batch KH-015 đề xuất.** GS-001 cập nhật `intro`, SAL-006 cập nhật `sales-create`, PRD-001 biên soạn pilot BOM sau G0. Kịch bản nguồn gồm thông tin gói, nút `Tạo Đơn Mới`, biểu mẫu `Thêm NPL` và nút `Thêm` gọi lưu BOM. `frontend/src/data/help/helpTopicsData.ts:7`, `frontend/src/pages/SalesPage.tsx:477`, `frontend/src/components/products/ProductBOMTab.tsx:61`, `:144`, `:153`. Bằng chứng gói/quyền/nút, tenant tổng hợp, ảnh đúng SHA và QA độc lập là điều kiện chấp nhận.

**Baseline.** Backend build, Jest offline, frontend build và RBAC inventory đều exit 1 trước khi tải công cụ. Lệnh frontend nối bằng `&&` nên test frontend chưa khởi chạy. Lỗi thật dùng chung:

```text
Error: EPERM: operation not permitted, lstat 'C:\Users\admin\Documents'
```

Validator chạy thành công với cờ `--preserve-symlinks-main` trên worktree này (493 tính năng, 3.013 tham chiếu nguồn, 33 mục nội dung, 189 slot). Quét grep exit 1 và không có dòng khớp. Chạy lại baseline trong worktree mà Node có thể phân giải. Xem BLOCKERS.md về QA theo vai trò và DECISIONS.md về phạm vi, kiến trúc, quyền hiển thị và người duyệt.

## KH-001 — Cơ chế hiện tại

- `/help` nằm trong nhánh đã đăng nhập và được bọc bởi `renderRoute` kiểm package/add-on phía client. Các topic, video, changelog là ba mảng TS tĩnh, dùng các kiểu tại `frontend/src/data/help/types.ts:1`. Bản phát hành của help tự lưu trong changelog, cần đối chiếu phiên bản sản phẩm trước khi dùng làm thông tin tương thích. `frontend/src/App.tsx:157`, `:510`, `:644`, `frontend/src/pages/HelpPage.tsx:20`, `:25`, `frontend/src/components/help/WhatsNewChangelog.tsx:11`.
- Cột mục lục và tab đổi bằng state; chọn chủ đề cuộn lên đầu và mở tab tài liệu. Reader hiển thị bước dưới dạng JSX React, gọi `contentRenderer()` khi có, và dùng `navigate` cho deep link. Corpus hiện tại không khai báo callback `contentRenderer`. Không tìm thấy `dangerouslySetInnerHTML` trong HelpPage và cụm components/data help đã kiểm. `frontend/src/pages/HelpPage.tsx:33`, `:54`, `:108`, `frontend/src/components/help/HelpDocReader.tsx:254`, `:286`.
- Tìm theo chuỗi con, chuyển chữ thường, giữ dấu tiếng Việt. Tài liệu tìm qua tiêu đề/tóm tắt/tag. Media tìm qua tiêu đề/mô tả/bước. Bộ lọc vai trò là category do tác giả gán, dùng để khám phá nội dung. `frontend/src/pages/HelpPage.tsx:40`, `frontend/src/components/help/KnowledgeMediaCenter.tsx:34`.
- Kiểm quyền và gói ở router/app không lọc từng mục của corpus. Nội dung nhúng trong chunk JS có thể đọc được khi truy cập được tài nguyên tĩnh. Xác minh riêng chính sách phục vụ asset trên môi trường chạy. Backend áp dụng guard endpoint theo cấu hình và decorator của module. `frontend/src/App.tsx:72`, `:157`, `frontend/src/pages/HelpPage.tsx:41`, `src/common/packages/entitlement.guard.ts:23`.
- Media có thumbnail Unsplash từ dữ liệu tĩnh. Modal dùng ảnh dự phòng hoặc iframe, hỗ trợ YouTube no-cookie và URL video. Tám mục media hiện tại cung cấp thumbnail và danh sách bước, trường URL/video ID còn trống. Nhãn video và duration cần QA xác minh khi duyệt. `frontend/src/data/help/knowledgeMediaData.ts:3`, `frontend/src/components/help/KnowledgeMediaCenter.tsx:144`, `:325`, `frontend/src/components/help/MediaViewerModal.tsx:35`, `:57`.
- Dev Docs xuất hiện trong nhánh đăng nhập khi `currentUser.username === 'admin'` tại cả menu và đăng ký route, sau đó qua kiểm gói. Đây là điều kiện UI theo username, cần xác minh chính sách xuất bản nội dung kỹ thuật. `frontend/src/App.tsx:392`, `:398`, `:645`.
- Tab trợ lý dựng client tại HelpPage. Client gửi `POST /ai/chat-stream` với token phiên, câu hỏi và ngữ cảnh `/help`, rồi xử lý stream. Cần đối chiếu handler, quyền, lưu trữ truy vấn và nguồn trích dẫn ở Cloud. `frontend/src/pages/HelpPage.tsx:322`, `frontend/src/components/help/HelpAiAssistant.tsx:117`, `:127`, `:138`.

## KH-004 — Trạng thái và bàn giao từ mã nguồn

### BP-001 · Bán hàng đến thu tiền

- SO có `QUOTATION`, `SO_PENDING`, `SAMPLE_APPROVED`, `DEPOSITED`, `IN_PRODUCTION`, `PLANNED`, `PARTIAL_DELIVERY`, `DELIVERED`, `COMPLETED`, `CANCELLED`. Danh sách enum mô tả tập trạng thái. `src/sales/sales-order.entity.ts:8`.
- Thao tác tạo chọn báo giá hoặc SO mới theo `is_quotation`. Thao tác chuyển báo giá dùng `accepted` và ghi `SO_PENDING` hoặc `CANCELLED`. Duyệt mẫu chuyển từ `SO_PENDING` sang `SAMPLE_APPROVED` khi thỏa điều kiện. Hoàn tất và hủy có handler riêng. `src/sales/sales.controller.ts:292`, `:318`, `:322`, `src/sales/sales.service.ts:192`, `:879`, `:903`, `:625`, `:272`.
- Tạo phiếu giao mặc định `PENDING_EXPORT`. Kho xác nhận theo endpoint giao hàng và cập nhật `SHIPPED`. Trạng thái phiếu giao lưu kiểu chuỗi. Theo dõi tiền riêng theo BP-005. `src/sales/sales.service.ts:1198`, `src/inventory/inventory.controller.ts:117`, `src/inventory/inventory.service.ts:654`, `src/sales/sales-delivery.entity.ts:30`.

### BP-002 · Mua hàng đến thanh toán

- PO có `DRAFT`, `SENT`, `CONFIRMED`, `ORDERED`, `PARTIAL_DELIVERED`, `DELIVERED`, `COMPLETED`, `CANCELLED`. Tạo PO mặc định nháp. Ở portal, NCC xác nhận từ `DRAFT/SENT`, cập nhật tiến độ có thể tự đặt `ORDERED`, báo xong đặt `DELIVERED`. `src/purchasing/entities/purchase-order.entity.ts:6`, `src/purchasing/purchasing.service.ts:34`, `:661`, `:670`, `:704`, `:710`, `:757`.
- GRN có `DRAFT`, `COMPLETED`, `CANCELLED`. Xác nhận GRN cập nhật tồn và hoàn tất phiếu. Từ các GRN đã hoàn tất, service tính `PARTIAL_DELIVERED` hay `DELIVERED`, với ngưỡng đủ 95% mỗi dòng PO. Một nhánh nhận trực tiếp PO ghi `COMPLETED`. Thanh toán theo BP-006. `src/inventory/entities/goods-receipt.entity.ts:5`, `src/inventory/inventory.service.ts:499`, `:518`, `:539`, `src/purchasing/purchasing.service.ts:640`.

### BP-003 · Kế hoạch đến sản xuất

- Tạo PFO đặt `DRAFT` và cập nhật SO thành `PLANNED`. Nguồn cung và xử lý routing ghi `WAITING_VENDOR` hoặc `MATERIAL_PREP`. Xuất vật tư và các xử lý nhận hàng có đường cập nhật `IN_PRODUCTION` và `RECEIVING`. Enum còn khai báo `PENDING_APPROVAL`, `QC`, `READY_TO_SHIP`, `RECONCILIATION`, `CLOSED`. Xác minh từng nhánh trước khi trình bày vòng đời tuyến tính. `src/planning/pfo.entity.ts:7`, `src/planning/pfo-demand.service.ts:185`, `:195`, `src/planning/pfo-sourcing.service.ts:37`, `:548`, `src/planning/pfo-execution.service.ts:41`, `:107`, `src/planning/planning.service.ts:464`.
- Work order có `PENDING`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`. Sau thao tác cập nhật bước, service tự tổng hợp `COMPLETED` hoặc `IN_PROGRESS`. QC tạo `PENDING`, bắt đầu `IN_PROGRESS`, hoàn tất tự tính `PASSED`, `CONDITIONAL` hoặc `FAILED`. `src/production/work-order.entity.ts:5`, `src/production/production.controller.ts:55`, `src/production/production.service.ts:121`, `src/qc/quality-inspection.entity.ts:6`, `src/qc/qc.service.ts:21`, `:67`, `:126`.

### BP-004 · Đối chiếu tồn

- Đối chiếu chức năng lịch sử và tồn, cùng các hành động điều chỉnh/chuyển kho. Phiếu xuất có `DRAFT`, `CONFIRMED`, `DELIVERED`. Nhánh xác nhận cập nhật phiếu và booking tạm thành xác nhận trong điều kiện liên quan PFO. Phiếu nhập theo BP-002. Mô hình kiểm kê riêng còn pending. `src/inventory/inventory.controller.ts:19`, `:25`, `:30`, `:56`, `src/inventory/inventory.service.ts:103`, `:925`, `:935`, `:950`, `src/inventory/entities/goods-issue.entity.ts:17`.
- Booking là enum riêng tại `src/sales/sales-order-item.entity.ts:5`. Đặt giữ tạm và nhánh hết hạn ở `src/sales/sales.service.ts:1435`, `:1513`. Kiểm tra tồn khả dụng, tồn thực tế và thời điểm phát sinh bút toán kho ở bước QA.

### BP-005 · Công nợ khách hàng

- Ghi thu theo mã SO, mặc định giao dịch `COMPLETED`. Service tự tổng hợp phiếu `INCOME` hoàn tất và đặt SO `UNPAID`, `PARTIAL_PAID` hoặc `PAID` theo số thu so với tổng đơn. Có nhánh tính lại sau sửa hoặc xóa. Trạng thái chứng từ tiền gồm `DRAFT`, `COMPLETED`, `CANCELLED`. `src/finance/finance.service.ts:63`, `:177`, `:189`, `:211`, `src/sales/sales-order.entity.ts:21`, `src/finance/transaction.entity.ts:15`. Đối chiếu báo cáo với `src/finance/cash-flow.service.ts:200`.

### BP-006 · Công nợ nhà cung cấp

- Thanh toán PO ghi `EXPENSE` tham chiếu `PURCHASE`; schema mặc định `COMPLETED`. Service cập nhật `paid_amount` qua từng phân bổ PO. Kiểm tra lịch sử theo PO và báo cáo phải trả. Trạng thái giao nhận PO và số tiền đã trả là hai trường cần đối chiếu độc lập. `src/finance/finance.service.ts:87`, `:120`, `:140`, `src/finance/transaction.entity.ts:15`, `src/purchasing/purchasing.service.ts:354`, `:373`, `src/purchasing/purchasing.controller.ts:46`, `src/finance/cash-flow.service.ts:249`.

## KH-005 — Đề xuất kiến trúc tối thiểu

| Phương án | Lợi ích | Chi phí và rủi ro |
| --- | --- | --- |
| Giữ corpus TS, bổ sung metadata ở G1 | Dùng lại ID, tìm kiếm, reader và media; ưu tiên sửa nội dung sớm | Công duy trì schema và link checker; người viết vẫn đi qua repo; nội dung import client có thể xuất hiện trong chunk |
| Markdown với metadata kiểm lúc build | Review nội dung dễ hơn, hỗ trợ cấu trúc bài và validation độc lập | Cần migrate corpus, giữ tương thích ID/link, thêm trình render và kiểm HTML/link/asset; Markdown build vào client vẫn có rủi ro lộ nội dung |

Đề xuất giữ TS cho pilot ở phạm vi nội dung đã được Owner cho phép công bố. Thêm metadata về ID, phiên bản, gói, quyền và bằng chứng sau phê duyệt. Nội dung hạn chế cần cơ chế phân phối, tìm kiếm và asset có kiểm quyền server trước khi xuất bản. Owner quyết định chính sách và format tại G0, sau đó mới giao KH-010–016.
