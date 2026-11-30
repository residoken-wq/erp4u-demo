# Quyết định chờ Owner tại G0

| ID | Cần quyết | Đề xuất |
| --- | --- | --- |
| G0-01 | Phạm vi Core và điều kiện mở phạm vi Cloud | Duyệt năm gói P0 và xác nhận phạm vi FAQ. Đối chiếu Cloud bằng baseline riêng trước khi thêm nội dung |
| G0-02 | Giữ TS hay chuyển Markdown có metadata | Giữ TS cho pilot và đánh giá lại sau KH-015 |
| G0-03 | Chính sách nội dung công khai, nội dung hạn chế và Dev Docs | Duyệt corpus công khai trước khi build. Định nghĩa quyền server đối với nội dung hạn chế và vai trò xem Dev Docs |
| G0-04 | Tenant, fixture, vai trò thử và người duyệt | Chỉ định đầu mối QA, BA và kỹ thuật độc lập. Xác nhận SHA demo, môi trường tổng hợp, người duyệt và quyền phát hành |
| G0-05 | Ba pilot và thời điểm bắt đầu | Duyệt GS-001, SAL-006, PRD-001 sau khi xác nhận evidence và tenant. Giữ CI cho quyết định G1 |

## Discrepancies

- BP-001. Bài hiện hữu nhìn trạng thái SO như tuyến duy nhất. Tạo trực tiếp có thể bắt đầu ở `SO_PENDING`, chuyển báo giá có nhánh hủy, thanh toán dùng enum riêng, và xuất kho là state của phiếu giao. Cần BA xác nhận sơ đồ phân nhánh. `frontend/src/data/help/helpTopicsData.ts:270`, `src/sales/sales.service.ts:192`, `:879`, `:1198`, `src/sales/sales-order.entity.ts:21`.
- BP-002. Nhận trực tiếp PO đặt `COMPLETED`; xác nhận GRN suy ra `PARTIAL_DELIVERED/DELIVERED`. Portal cũng có hành động ghi `DELIVERED` khi NCC báo xong. Cần xác định đường dẫn chuẩn theo loại PO và cách nhận hàng. `src/purchasing/purchasing.service.ts:648`, `:710`, `src/inventory/inventory.service.ts:539`.
- BP-003. Phân biệt PFO, work order và QC. QC còn có kết quả `CONDITIONAL`. Duyệt sơ đồ với BA trước khi gộp trạng thái các chứng từ. `src/planning/pfo.entity.ts:7`, `src/production/work-order.entity.ts:5`, `src/qc/quality-inspection.entity.ts:6`.
- SAL-006. Bước mở đơn ghi `Thêm Mới` và deep link tới CRM. Màn hình đơn tại `/orders` dùng nút `Tạo Đơn Mới`. `frontend/src/data/help/helpTopicsData.ts:380`, `:387`, `frontend/src/App.tsx:602`, `:607`, `frontend/src/pages/SalesPage.tsx:477`.
- PRD-001. Form BOM gọi endpoint sản phẩm với `PRODUCT:update`. Cần trình bày tách điều kiện của sản phẩm và lập kế hoạch. `frontend/src/components/products/ProductBOMTab.tsx:61`, `src/products/products.controller.ts:233`, `src/planning/planning.controller.ts:13`.

## Kết quả G0 (Owner duyệt 2026-11-30)

Owner duyệt toàn bộ 5 quyết định **theo đề xuất**:

- **G0-01:** phạm vi đợt đầu là 5 gói P0 của Core: Bắt đầu, Bán hàng, Mua hàng, Kho, Sản xuất. Cloud (AI, billing, add-on) làm sau, cần baseline riêng.
- **G0-02:** giữ dữ liệu TypeScript (`frontend/src/data/help`) cho pilot. Đánh giá lại Markdown sau KH-015.
- **G0-03:**
  - Hướng dẫn người dùng là công khai.
  - Nội dung kỹ thuật và Dev Docs chỉ dành cho quản trị, kiểm ở server.
  - SEC2 đưa Dev Docs ra khỏi bundle production.
- **G0-04:**
  - Owner chưa chỉ định tên người duyệt. Tạm thời Owner duyệt nghiệp vụ, Planning Manager (Claude) QA kỹ thuật.
  - Ảnh chụp dùng tenant demo với dữ liệu giả rõ ràng.
- **G0-05:** pilot gồm GS-001, SAL-006 và PRD-001.

Các mục BP-001…003 vẫn chờ BA xác nhận. Pilot lấy code tại `c04cac5` (v0.21.0) làm nguồn sự thật.
