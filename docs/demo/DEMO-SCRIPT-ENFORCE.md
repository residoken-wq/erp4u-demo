# Kịch bản Demo 16/12 dưới RBAC ENFORCE theo 7 nhóm mẫu

- **Phạm vi**: Luồng end-to-end `Báo giá → Đơn bán → Kế hoạch/Sản xuất → Mua hàng/PO → Nhập/Xuất kho → Giao hàng → Hoá đơn VAT → Thu tiền` trên core `erp4u-demo` khi bật `RBAC_MODE = ENFORCE`.
- **Nguồn đối chiếu**:
  - 7 nhóm mẫu: [default-group-templates.ts](../../src/auth/default-group-templates.ts)
  - Quyết định Owner đã chốt: [ENFORCE-DECIDE1.md](../../.agent/ref/ENFORCE-DECIDE1.md) (`Q01 = A`, `Q10 = A`, `Q11 = C`, `Q14 = A`)
  - Quy tắc trạng thái chứng từ đã chốt 02/12/2026: **S1–S7, G1, G2** (kiểm tra trạng thái cha/con, quyền Kho xác nhận xuất kho, tự động cập nhật trạng thái đơn bán)
  - Ma trận rủi ro & trạng thái UI: [ENFORCE-READINESS.md](../ENFORCE-READINESS.md)
- **Nguyên tắc demo**: Mỗi nhóm chuyên môn chỉ dùng đúng tài khoản thuộc nhóm mẫu tương ứng; không cấp quyền vượt mẫu, không dùng dữ liệu người/khách hàng thật, không ghi mật khẩu vào tài liệu.

---

## 1. Chuẩn bị trước buổi demo

### 1.1. Danh sách tài khoản demo cần tạo (không ghi mật khẩu)

| Nhóm mẫu | Tên hiển thị giả | Email / Username mẫu | Quyền trong mẫu (`src/auth/default-group-templates.ts`) | Vai trò trong kịch bản |
| --- | --- | --- | --- | --- |
| `Quản trị` | `Quản trị Test 01` | `quantri.test01@example.com` | Toàn bộ catalog (`:31-42`), `view_cost_price: true` | Thiết lập dữ liệu chuẩn bị; thực hiện thao tác giao thoa ở **Bước 05** (lưu định tuyến nếu chưa có sẵn) và **Bước 09** (tạo phiếu nhập kho nháp từ PO nếu chưa chuẩn bị sẵn) |
| `Kinh doanh` | `Kinh doanh Test 01` | `kinhdoanh.test01@example.com` | `DASHBOARD:view` (`:47`), `SALES:CRUD` (`:48`), `PROJECTS:CRUD` (`:49`) | Tạo Lead/Khách hàng, Báo giá, chốt Đơn bán (SO), tạo Phiếu giao hàng chờ xuất và kiểm tra trạng thái đơn tự cập nhật sau khi Kho xuất |
| `Sản xuất` | `Sản xuất Test 01` | `sanxuat.test01@example.com` | `DASHBOARD:view` (`:73`), `PRODUCTION:CRUD` (`:74`), `PRODUCT:view` (`:75`), `INVENTORY:view` (`:76`) | Xem định tuyến, lập KHSX (PFO), tính BOM, phân công gia công, sinh PO nháp, tạo & hoàn tất QC, cập nhật tiến độ Kanban PFO |
| `Mua hàng` | `Mua hàng Test 01` | `muahang.test01@example.com` | `DASHBOARD:view` (`:64`), `PURCHASE:CRUD` (`:65`), `PRODUCT:view` (`:66`) | Kiểm tra, gộp và xác nhận đặt Đơn mua hàng / Gia công (PO) |
| `Kho` | `Kho Test 01` | `kho.test01@example.com` | `DASHBOARD:view` (`:56`), `INVENTORY:CRUD` (`:57`) | Xác nhận nhập kho NPL/BTP, xuất kho NPL đi gia công, xác nhận xuất kho thành phẩm giao khách |
| `Kế toán` | `Kế toán Test 01` | `ketoan.test01@example.com` | `DASHBOARD:view` (`:83`), `FINANCE:CRUD` (`:84`), `SALES:view` (`:85`), `PURCHASE:view` (`:86`), `view_cost_price: true` | Xuất hoá đơn VAT nháp trên SO (`FINANCE:update`), ghi nhận thu tiền đơn bán, hạch toán sổ Thu/Chi |
| `Nhân sự` *(ngoài luồng chính)* | `Nhân sự Test 01` | `nhansu.test01@example.com` | `DASHBOARD:view` (`:93`), `HR:CRUD` (`:94`) | Không tham gia luồng đơn hàng chính; nếu demo bổ sung HR lưu ý quy tắc **S7** (phiếu lương đã trả không sửa/xóa và khóa chấm công/đơn nghỉ cùng tháng; đơn nghỉ đã duyệt/từ chối không đảo ngược; bài đánh giá 360 chỉ nộp khi đợt `ACTIVE` và chưa nộp) |

### 1.2. Dữ liệu mẫu & cấu hình cần chuẩn bị sẵn

Tất cả dữ liệu tạo trước bằng `Quản trị Test 01` (hoặc script seed demo) với tên giả hoàn toàn:

1. **Cấu hình hệ thống & gói tính năng *(bước thủ công riêng, cần Owner duyệt)***:
   - **Bật `RBAC_MODE = ENFORCE`** là **bước thủ công riêng, bắt buộc phải được Owner duyệt** (thực hiện qua màn hình quản trị RBAC / `PUT /rbac/mode` bởi tài khoản có quyền `SYSTEM:update`). Script `demo:seed-enforce` **không bao giờ tự ghi** `RBAC_MODE`, chỉ đọc và in cảnh báo nếu chưa là `ENFORCE`.
   - **Cấp/bật các gói tính năng** (`CORE`, `SALES`, `PRODUCTION`, `INVENTORY`, `FINANCE`, `PROJECTS`, `HR` trong `tenant_entitlements`): cấp gói làm thay đổi quyền truy cập của tenant nên **cần Owner duyệt riêng**; thực hiện thủ công trong quản trị gói hoặc chỉ chạy script với cờ riêng `--grant-packages --yes` sau khi đã được duyệt.
   - Cấu hình thông tin doanh nghiệp mặc định (chỉ thêm các khóa công ty còn thiếu, không ghi đè khóa đã có) + EasyInvoice test/sandbox (hoặc ghi chú trước nếu môi trường demo dùng mock/sandbox cho Bước 16).
2. **Danh mục đối tác giả**:
   - Khách hàng mẫu (hoặc để Kinh doanh tạo mới ở Bước 01): `Khách hàng Demo 01` (`khachhang.demo01@example.com`, SĐT `0900000001`, mã số thuế giả `0300000001`, có sẵn địa chỉ chi nhánh giao hàng).
   - Nhà cung cấp NPL mẫu: `NCC Demo NPL 01` (`ncc.npl01@example.com`, SĐT `0900000002`), kèm bảng giá NPL mặc định.
   - Nhà gia công mẫu: `Xưởng Gia Công Demo 01` (`xuong.gc01@example.com`, SĐT `0900000003`).
3. **Danh mục vật tư & sản phẩm mẫu**:
   - Nguyên phụ liệu mẫu (`NPL-DEMO-01`, `NPL-DEMO-02`) có sẵn tồn kho ban đầu ở `KHO_NPL` (để minh họa phương án dùng tồn kho sinh PXK tự động ở Bước 07 & Bước 11) và đơn giá để tạo PO mua thêm.
   - Sản phẩm thành phẩm mẫu (`SP-DEMO-01 — Sản phẩm Demo 01`) có sẵn:
     - **Định mức BOM** gắn với `NPL-DEMO-01`, `NPL-DEMO-02` (vì `Sản xuất` và `Mua hàng` không có `PRODUCT:update` theo Q04).
     - **Định tuyến sản phẩm (Routing)** đã cấu hình sẵn các công đoạn và xưởng mặc định (vì `Sản xuất` chỉ xem theo **Q01 = A**).
     - **Quy cách đóng gói** mẫu trong `/packing-specs` (để Kinh doanh chọn ở Bước 13 nếu cần).
   - Tồn kho thành phẩm mẫu (tùy chọn): có thể để sẵn một ít tồn hoặc để Kho nhập từ PO gia công/điều chỉnh kho trước khi giao ở Bước 14.
4. **Phiếu nhập kho nháp dự phòng (cho Bước 09–10)**:
   - Chuẩn bị sẵn 01 PO đã `ORDERED` kèm 01 Phiếu nhập kho `DRAFT` (hoặc để `Quản trị Test 01` bấm `Tạo Phiếu Kho` ở Bước 09) để `Kho Test 01` thao tác xác nhận nhập kho thông suốt tại `/inventory`.

### 1.3. Chạy nhanh bằng script tự động (`demo:seed-enforce`)

Có thể chuẩn bị 7 tài khoản (gán đúng nhóm mẫu sẵn có trong tenant, không sửa quyền nhóm), các cấu hình công ty mặc định còn thiếu và dữ liệu mẫu tối thiểu ở Mục 1.1–1.2 bằng lệnh idempotent (`src/database/seeds/demo-enforce-runner.ts`). **Mặc định script không đổi `RBAC_MODE` và không cấp gói (`TenantEntitlement`)** — hai thao tác này là bước riêng cần Owner duyệt:

1. **Xem trước kế hoạch (`--dry-run`, không ghi DB)**:
   ```bash
   DEMO_USER_PASSWORD="<mat-khau-demo>" npm run demo:seed-enforce -- --tenant <schema|id> --dry-run
   ```
   *(Kiểm tra xem `RBAC_MODE` hiện tại có đang là `SHADOW` hay chưa, và xem danh sách các gói còn thiếu.)*
2. **Thực thi ghi tài khoản & dữ liệu mẫu vào tenant đã chỉ định (bắt buộc `--tenant` và `--yes`)**:
   ```bash
   DEMO_USER_PASSWORD="<mat-khau-demo>" npm run demo:seed-enforce -- --tenant <schema|id> --yes
   ```
   *(Lệnh mặc định **không** ghi `RBAC_MODE` và **không** ghi `TenantEntitlement`; chỉ in cảnh báo nếu `RBAC_MODE` chưa là `ENFORCE` và liệt kê gói còn thiếu.)*
3. **Cấp gói còn thiếu *(tùy chọn, chỉ chạy sau khi Owner đã duyệt)***:
   - Cờ `--grant-packages` **bắt buộc** phải đi kèm `--yes` (có thể thêm `--dry-run` để xem danh sách gói sẽ cấp trước khi ghi):
   ```bash
   DEMO_USER_PASSWORD="<mat-khau-demo>" npm run demo:seed-enforce -- --tenant <schema|id> --grant-packages --yes
   ```
4. **Bật `RBAC_MODE = ENFORCE` *(bước thủ công riêng, cần Owner duyệt)***:
   - Thực hiện riêng sau khi Owner duyệt và đã xác nhận tenant sẵn sàng (qua màn hình quản trị hoặc API `PUT /rbac/mode`). Script seed không hỗ trợ tự bật `ENFORCE`.
5. **Lưu ý an toàn**:
   - Không ghi slug tenant thật hay mật khẩu vào tài liệu/lệnh mẫu; biến môi trường `DEMO_USER_PASSWORD` là bắt buộc và không được in ra log.
   - Script từ chối chạy khi `NODE_ENV=production` trừ khi truyền thêm `--allow-production`.
   - Có thể chạy lại nhiều lần mà không nhân bản dữ liệu (tra theo mã / email `@example.com`).

---

## 2. Kịch bản chi tiết theo người diễn (18 bước)

> **Quy ước ký hiệu**:
> - **Đổi người diễn**: chuyển đăng nhập sang tài khoản nhóm khác tại điểm bàn giao.
> - **⚠**: bước có ràng buộc/giới hạn quyền theo `ENFORCE-READINESS` hoặc quyết định Owner cần lưu ý cách thao tác khi trình diễn.

### Giai đoạn 1 — Báo giá & Đơn bán (`Kinh doanh Test 01` · nhóm `Kinh doanh`)

#### Bước 01: Tạo Lead / Khách hàng mẫu
- **Người diễn**: `Kinh doanh Test 01` (nhóm `Kinh doanh`)
- **Màn hình (route)**: `/sales` ([App.tsx:612](../../frontend/src/App.tsx#L612)) → tab `Leads` ([CrmPage.tsx:696](../../frontend/src/pages/CrmPage.tsx#L696))
- **Nút bấm**: `Tạo Lead Mới` ([CrmPage.tsx:700](../../frontend/src/pages/CrmPage.tsx#L700)) → nhập `Khách hàng Demo 01`, SĐT `0900000001` → lưu
- **API ghi**: `POST /customers` ([CrmPage.tsx:340](../../frontend/src/pages/CrmPage.tsx#L340))
- **Quyền decorator controller**: `@Perm('SALES', 'create')` & `@RequirePermission('SALES', 'can_create')` ([customers.controller.ts:15](../../src/customers/customers.controller.ts#L15))
- **Đối chiếu template**: **CÓ** — nhóm `Kinh doanh` có `SALES: can_create: true` ([default-group-templates.ts:48](../../src/auth/default-group-templates.ts#L48)). *(Có thể bỏ qua nếu đã chuẩn bị sẵn `Khách hàng Demo 01`.)*

#### Bước 02: Tạo Báo giá cho khách hàng
- **Người diễn**: `Kinh doanh Test 01` (nhóm `Kinh doanh`)
- **Màn hình (route)**: `/sales` ([App.tsx:612](../../frontend/src/App.tsx#L612)) → tab `Báo Giá` ([CrmPage.tsx:806](../../frontend/src/pages/CrmPage.tsx#L806))
- **Nút bấm**: `Tạo Báo Giá` ([CrmPage.tsx:810](../../frontend/src/pages/CrmPage.tsx#L810)) → chọn `Khách hàng Demo 01`, thêm sản phẩm `SP-DEMO-01` → `Lưu Thông Tin` ([SalesOrderDetail.tsx:1203-1204](../../frontend/src/components/SalesOrderDetail.tsx#L1203-L1204))
- **API ghi**: `POST /sales` ([SalesOrderDetail.tsx:1048](../../frontend/src/components/SalesOrderDetail.tsx#L1048))
- **Quyền decorator controller**: `@Perm('SALES', 'create')` & `@RequirePermission('SALES', 'can_create')` ([sales.controller.ts:273-275](../../src/sales/sales.controller.ts#L273-L275))
- **Đối chiếu template**: **CÓ** — nhóm `Kinh doanh` có `SALES: can_create: true` ([default-group-templates.ts:48](../../src/auth/default-group-templates.ts#L48)).

#### Bước 03: Chuyển Báo giá thành Đơn bán (Chốt đơn SO)
- **Người diễn**: `Kinh doanh Test 01` (nhóm `Kinh doanh`)
- **Màn hình (route)**: `/sales` ([App.tsx:612](../../frontend/src/App.tsx#L612)) → tab `Báo Giá`
- **Nút bấm**: Nút `Chốt` (icon check, Popconfirm `Xác nhận chốt đơn?`) trên dòng báo giá ([CrmPage.tsx:574](../../frontend/src/pages/CrmPage.tsx#L574) desktop / [CrmPage.tsx:880-881](../../frontend/src/pages/CrmPage.tsx#L880-L881) mobile)
- **API ghi**: `POST /sales/:id/convert` ([CrmPage.tsx:388](../../frontend/src/pages/CrmPage.tsx#L388))
- **Quyền decorator controller**: `@Perm('SALES', 'create')` ([sales.controller.ts:301-302](../../src/sales/sales.controller.ts#L301-L302))
- **Đối chiếu template**: **CÓ** — nhóm `Kinh doanh` có `SALES: can_create: true` ([default-group-templates.ts:48](../../src/auth/default-group-templates.ts#L48)).
- **Lưu ý Q10 = A**: Kế toán chỉ đọc bán hàng (`SALES:view`), không có nút tạo/chuyển đơn; thao tác này bắt buộc do `Kinh doanh` thực hiện.

#### Bước 04: Kiểm tra / cập nhật Đơn hàng (SO) trước khi chuyển Sản xuất
- **Người diễn**: `Kinh doanh Test 01` (nhóm `Kinh doanh`)
- **Màn hình (route)**: `/orders` ([App.tsx:617](../../frontend/src/App.tsx#L617)) → bấm `Xem/Sửa` ([SalesPage.tsx:350](../../frontend/src/pages/SalesPage.tsx#L350)) mở drawer `SalesOrderDetail`
- **Nút bấm**: Kiểm tra thông tin xuất hoá đơn VAT, người liên hệ, địa chỉ giao hàng → bấm `Lưu Thông Tin` ([SalesOrderDetail.tsx:1203-1204](../../frontend/src/components/SalesOrderDetail.tsx#L1203-L1204)) *(tùy chọn: nếu có sẵn thành phẩm trong kho muốn giữ hàng, bấm `Giữ Kho (Book)` tại [SalesOrderDetail.tsx:1306](../../frontend/src/components/SalesOrderDetail.tsx#L1306) gọi `POST /sales/:id/book-items` tại [sales.controller.ts:360-361](../../src/sales/sales.controller.ts#L360-L361))*
- **API ghi**: `PUT /sales/:id` ([SalesOrderDetail.tsx:1045](../../frontend/src/components/SalesOrderDetail.tsx#L1045))
- **Quyền decorator controller**: `@Perm('SALES', 'update')` & `@RequirePermission('SALES', 'can_update')` ([sales.controller.ts:293-295](../../src/sales/sales.controller.ts#L293-L295))
- **Đối chiếu template**: **CÓ** — nhóm `Kinh doanh` có `SALES: can_update: true` ([default-group-templates.ts:48](../../src/auth/default-group-templates.ts#L48)).
- **Lưu ý Q02 & Q12**: Trên drawer SO lúc này, `Kinh doanh Test 01` không thấy nút `Thêm thanh toán` ở tab `3. Thanh toán` ([SalesPayments.tsx:27, 327](../../frontend/src/components/sales/SalesPayments.tsx#L27)) vì thiếu `FINANCE:create`. Việc ghi nhận cọc/thu tiền giao cho `Kế toán Test 01` ở Bước 17.

---

### Giai đoạn 2 — Kế hoạch & Sản xuất (`Sản xuất Test 01` · nhóm `Sản xuất`, kèm điểm bàn giao `Quản trị`)

#### Bước 05: ⚠ Kiểm tra / Lưu Định tuyến sản phẩm (Routing) — *Đổi người diễn theo Q01 = A*
- **Người diễn**:
  - **Xem định tuyến**: `Sản xuất Test 01` (nhóm `Sản xuất`, đổi từ `Kinh doanh`)
  - **⚠ Nếu cần lưu/sửa định tuyến trên `/routes`**: **đổi người diễn sang `Quản trị Test 01`** (nhóm `Quản trị`)
- **Màn hình (route)**: `/routes` ([App.tsx:638](../../frontend/src/App.tsx#L638)) — [ProductionRoutePage.tsx](../../frontend/src/pages/ProductionRoutePage.tsx)
- **Nút bấm**:
  - Với `Sản xuất Test 01`: bấm `Xem` ([ProductionRoutePage.tsx:104](../../frontend/src/pages/ProductionRoutePage.tsx#L104)) để trình bày quy trình gia công chuẩn của `SP-DEMO-01` (modal mở ở chế độ chỉ đọc `disabled={!canUpdate}` tại `:115-116`, hiển thị nhắc `Cần quyền PRODUCT:update để sửa quy trình.` tại `:111`).
  - Với `Quản trị Test 01` (nếu cấu hình mới): bấm `Cấu hình` (`:104`) → `OK` (`:115`).
- **API ghi**: `POST /products/:id/routings` ([ProductionRoutePage.tsx:79](../../frontend/src/pages/ProductionRoutePage.tsx#L79))
- **Quyền decorator controller**: `@Perm('PRODUCT', 'update')` ([products.controller.ts:180-181](../../src/products/products.controller.ts#L180-L181))
- **Đối chiếu template**:
  - Nhóm `Sản xuất`: **KHÔNG CÓ** `PRODUCT:update` — chỉ có `PRODUCT: can_view: true, can_update: false` ([default-group-templates.ts:75](../../src/auth/default-group-templates.ts#L75)).
  - Nhóm `Quản trị`: **CÓ** `PRODUCT: can_update: true` ([default-group-templates.ts:34-41](../../src/auth/default-group-templates.ts#L34-L41)).
- **⚠ Lý do & cách diễn (Q01 = A)**: Owner đã chốt `Q01 = A` — `Sản xuất` chỉ xem định tuyến, nút lưu khóa theo `PRODUCT:update` (`ProductionRoutePage.tsx:10, 70, 104, 115-116`). Để demo liền mạch không cần đổi sang Quản trị giữa chừng, nên chuẩn bị sẵn định tuyến của `SP-DEMO-01` trước buổi demo.

#### Bước 06: Phát hành Lệnh Sản xuất (PFO) từ Đơn bán
- **Người diễn**: `Sản xuất Test 01` (nhóm `Sản xuất`)
- **Màn hình (route)**: `/planning` ([App.tsx:637](../../frontend/src/App.tsx#L637)) → tab `Danh sách cần lập KHSX` ([PlanningPage.tsx:286-288](../../frontend/src/pages/PlanningPage.tsx#L286-L288))
- **Nút bấm**: Chọn SO vừa chốt → bấm `Lập KHSX` ([PlanningPage.tsx:278](../../frontend/src/pages/PlanningPage.tsx#L278)) / nút tạo kế hoạch trong `PendingOrdersTab` → trong modal `Phát hành Lệnh SX (PFO)` ([PlanningPage.tsx:339](../../frontend/src/pages/PlanningPage.tsx#L339)) nhập khoảng thời gian → `OK`
- **API ghi**: `POST /planning/pfo/generate` ([PlanningPage.tsx:100](../../frontend/src/pages/PlanningPage.tsx#L100))
- **Quyền decorator controller**: `@Perm('PRODUCTION', 'create')` ([planning.controller.ts:67-68](../../src/planning/planning.controller.ts#L67-L68))
- **Đối chiếu template**: **CÓ** — nhóm `Sản xuất` có `PRODUCTION: can_create: true` ([default-group-templates.ts:74](../../src/auth/default-group-templates.ts#L74)).

#### Bước 07: Tính BOM, phân công xưởng gia công & phát hành PO nháp từ PFO
- **Người diễn**: `Sản xuất Test 01` (nhóm `Sản xuất`)
- **Màn hình (route)**: `/planning` ([App.tsx:637](../../frontend/src/App.tsx#L637)) → tab `Kanban Theo Dõi (PFO)` ([PlanningPage.tsx:315-318](../../frontend/src/pages/PlanningPage.tsx#L315-L318)) → mở drawer `Chi Tiết Lệnh SX` ([PlanningPage.tsx:348](../../frontend/src/pages/PlanningPage.tsx#L348))
- **Nút bấm & API ghi tuần tự**:
  1. Bấm `Tính BOM theo SO` ([PlanningPage.tsx:376-383](../../frontend/src/pages/PlanningPage.tsx#L376-L383)) → API `POST /planning/pfo/:id/calculate-bom` ([PlanningPage.tsx:164](../../frontend/src/pages/PlanningPage.tsx#L164)) — quyền `@Perm('PRODUCTION', 'view')` ([planning.controller.ts:126-127](../../src/planning/planning.controller.ts#L126-L127)).
  2. Tab `Quy trình gia công` ([PfoDetailTabs.tsx:539-540](../../frontend/src/components/planning/PfoDetailTabs.tsx#L539-L540)): chọn `Xưởng Gia Công Demo 01`, bấm `Lưu Phân Công` ([PfoProcessRouting.tsx:262-269](../../frontend/src/components/planning/PfoProcessRouting.tsx#L262-L269)) → API `POST /planning/pfo/:id/process-routing` ([PlanningPage.tsx:186](../../frontend/src/pages/PlanningPage.tsx#L186)) — quyền `@Perm('PRODUCTION', 'create')` ([planning.controller.ts:155-156](../../src/planning/planning.controller.ts#L155-L156)).
  3. Tab `Nhu cầu NPL` ([PfoDetailTabs.tsx:569-570](../../frontend/src/components/planning/PfoDetailTabs.tsx#L569-L570)): chọn dùng một phần tồn kho + mua thêm từ `NCC Demo NPL 01`, bấm `Lưu Cấu Hình` ([MaterialMatrix.tsx:247-252](../../frontend/src/components/planning/MaterialMatrix.tsx#L247-L252)) → API `POST /planning/pfo/:id/save-requirements` ([PlanningPage.tsx:204](../../frontend/src/pages/PlanningPage.tsx#L204)) — quyền `@Perm('PRODUCTION', 'create')` ([planning.controller.ts:136-137](../../src/planning/planning.controller.ts#L136-L137)).
  4. Bấm `Phát Hành Các PO (Gate 4)` ([PlanningPage.tsx:393-401](../../frontend/src/pages/PlanningPage.tsx#L393-L401)) (hoặc `Tạo PO Vật Tư` tại [MaterialMatrix.tsx:253-259](../../frontend/src/components/planning/MaterialMatrix.tsx#L253-L259) / `Lưu & Phát Hành PO (Gate 4)` tại [PfoProcessRouting.tsx:271-282](../../frontend/src/components/planning/PfoProcessRouting.tsx#L271-L282)) → API `POST /planning/pfo/:id/generate-pos` ([PlanningPage.tsx:220](../../frontend/src/pages/PlanningPage.tsx#L220)) — quyền `@Perm('PRODUCTION', 'create')` ([planning.controller.ts:162-163](../../src/planning/planning.controller.ts#L162-L163)). Backend đồng thời tự sinh `GoodsIssue` trạng thái `DRAFT` cho phần NPL dùng từ tồn kho ([pfo-sourcing.service.ts:186-206](../../src/planning/pfo-sourcing.service.ts#L186-L206)).
- **Đối chiếu template**: **CÓ** — nhóm `Sản xuất` có `PRODUCTION: can_view: true, can_create: true, can_update: true` ([default-group-templates.ts:74](../../src/auth/default-group-templates.ts#L74)).
- **Lưu ý Q09**: Với `Sản xuất Test 01`, nút `Xuất Kho` nhanh trên `PendingOrdersTab` (`POST /sales/:id/delivery`, [PendingOrdersTab.tsx:26, 143](../../frontend/src/components/planning/PendingOrdersTab.tsx#L26)) và nút `Xóa` PXK trên `PfoDetailTabs` (`DELETE /inventory/goods-issue/:id`, [PfoDetailTabs.tsx:35, 380](../../frontend/src/components/planning/PfoDetailTabs.tsx#L35)) đều bị ẩn.

---

### Giai đoạn 3 — Mua hàng / PO (`Mua hàng Test 01` · nhóm `Mua hàng`)

#### Bước 08: Kiểm tra, gộp / cập nhật và đặt Đơn mua hàng & Gia công (PO)
- **Người diễn**: `Mua hàng Test 01` (nhóm `Mua hàng`) — **đổi người diễn** từ `Sản xuất` sang `Mua hàng` (theo **Q14 = A** và vì `Sản xuất` không có quyền `PURCHASE`)
- **Màn hình (route)**: `/purchasing` ([App.tsx:625](../../frontend/src/App.tsx#L625)) — [PurchasingPage.tsx](../../frontend/src/pages/PurchasingPage.tsx)
- **Nút bấm**:
  - *(Tùy chọn gộp PO nháp)*: Chọn các PO `DRAFT` cùng NCC → bấm `Gộp PO` / `+ Tạo PO Gộp` ([PurchasingPage.tsx:965-966](../../frontend/src/pages/PurchasingPage.tsx#L965-L966)) → API `POST /purchasing/create-pooled` ([PurchasingPage.tsx:761](../../frontend/src/pages/PurchasingPage.tsx#L761), quyền `@Perm('PURCHASE', 'create')` tại [purchasing.controller.ts:38-39](../../src/purchasing/purchasing.controller.ts#L38-L39)).
  - Mở chi tiết PO (icon `Xem` tại [PurchasingPage.tsx:660](../../frontend/src/pages/PurchasingPage.tsx#L660)) → kiểm tra NCC, đơn giá, đổi `Trạng thái` sang `Đã đặt hàng` (`ORDERED`, [PurchasingPage.tsx:1179-1187](../../frontend/src/pages/PurchasingPage.tsx#L1179-L1187)) → bấm `Lưu Thay Đổi` ([PurchasingPage.tsx:1158](../../frontend/src/pages/PurchasingPage.tsx#L1158)).
  - *(Nếu tạo PO lẻ bằng scan chứng từ NCC: dùng nút Scan gọi `POST /purchasing`, quyền `@Perm('PURCHASE', 'create')` tại [purchasing.controller.ts:21-22](../../src/purchasing/purchasing.controller.ts#L21-L22).)*
- **API ghi**: `PUT /purchasing/:id` ([PurchasingPage.tsx:777](../../frontend/src/pages/PurchasingPage.tsx#L777))
- **Quyền decorator controller**: `@Perm('PURCHASE', 'update')` ([purchasing.controller.ts:52-53](../../src/purchasing/purchasing.controller.ts#L52-L53))
- **Đối chiếu template**: **CÓ** — nhóm `Mua hàng` có `PURCHASE: can_create: true, can_update: true` ([default-group-templates.ts:65](../../src/auth/default-group-templates.ts#L65)).
- **Lưu ý S4**: Theo quy tắc trạng thái nhập kho (**S4**), PO bắt buộc phải được chuyển sang `CONFIRMED`, `ORDERED` hoặc `PARTIAL_DELIVERED` ở bước này thì Kho mới xác nhận nhập kho được ở Bước 10 (PO còn `DRAFT` hoặc `SENT` sẽ bị chặn xác nhận nhập).
- **Lưu ý quan trọng**: Trên `/purchasing`, `Mua hàng Test 01` **không thấy** các nút `Tạo Phiếu Kho` ([PurchasingPage.tsx:1157](../../frontend/src/pages/PurchasingPage.tsx#L1157)), `+ Tạo Phiếu Kho (Theo Form)` ([PurchasingPage.tsx:1670](../../frontend/src/pages/PurchasingPage.tsx#L1670)) và `Xuất Kho NPL` ([PurchasingPage.tsx:659](../../frontend/src/pages/PurchasingPage.tsx#L659)) vì các nút này được gate theo `canCreateInventory` / `canViewInventory` (`INVENTORY:create/view` tại [PurchasingPage.tsx:31](../../frontend/src/pages/PurchasingPage.tsx#L31)).

---

### Giai đoạn 4 — Nhập / Xuất kho (`Kho Test 01` · nhóm `Kho`, kèm ⚠ điểm giao thoa)

#### Bước 09: ⚠ Tạo Phiếu Nhập Kho nháp (Draft) từ PO — *Đổi người diễn sang `Quản trị Test 01` (hoặc dùng dữ liệu chuẩn bị)*
- **Người diễn**: `Quản trị Test 01` (nhóm `Quản trị`) — **đổi người diễn** từ `Mua hàng` sang `Quản trị` *(nếu chưa tạo sẵn phiếu nháp ở khâu chuẩn bị)*
- **Màn hình (route)**: `/purchasing` ([App.tsx:625](../../frontend/src/App.tsx#L625)) → mở chi tiết PO → tab giao hàng/phiếu kho
- **Nút bấm**: Bấm `Tạo Phiếu Kho` ([PurchasingPage.tsx:1157](../../frontend/src/pages/PurchasingPage.tsx#L1157)) hoặc `+ Tạo Phiếu Kho (Theo Form)` ([PurchasingPage.tsx:1670](../../frontend/src/pages/PurchasingPage.tsx#L1670))
- **API ghi**: `POST /inventory/goods-receipt/draft` ([PurchasingPage.tsx:586, 862](../../frontend/src/pages/PurchasingPage.tsx#L586))
- **Quyền decorator controller**: `@Perm('INVENTORY', 'create')` ([inventory.controller.ts:76-77](../../src/inventory/inventory.controller.ts#L76-L77)), đồng thời mở route `/purchasing` yêu cầu `PURCHASE:view` ([App.tsx:364, 624](../../frontend/src/App.tsx#L364))
- **Đối chiếu template**:
  - Nhóm `Mua hàng`: **KHÔNG CÓ** `INVENTORY:create` ([default-group-templates.ts:61-68](../../src/auth/default-group-templates.ts#L61-L68)).
  - Nhóm `Kho`: **KHÔNG CÓ** `PURCHASE:view` ([default-group-templates.ts:53-59](../../src/auth/default-group-templates.ts#L53-L59)) nên không vào được `/purchasing`.
  - Nhóm `Quản trị`: **CÓ CẢ** `PURCHASE:view` và `INVENTORY:create` ([default-group-templates.ts:34-41](../../src/auth/default-group-templates.ts#L34-L41)).
- **⚠ Lý do & cách diễn**: Khoảng trống quyền giao thoa giữa `PURCHASE` và `INVENTORY` đã được ghi nhận trong [ENFORCE-READINESS.md:32, 110](../ENFORCE-READINESS.md#L32). Để buổi demo không phải chuyển qua `Quản trị`, hãy chuẩn bị sẵn 01 Phiếu nhập kho `DRAFT` gắn với PO mẫu; nếu thao tác trực tiếp từ PO mới tạo, dùng `Quản trị Test 01` bấm tạo phiếu nháp rồi bàn giao ngay sang `Kho Test 01` ở Bước 10. *(Ghi chú: nút `Quét Phiếu Giao Hàng` trên `/inventory` tại [InventoryPage.tsx:831-839](../../frontend/src/pages/InventoryPage.tsx#L831-L839) cũng gọi `POST /inventory/goods-receipt/draft` nhưng dropdown chọn PO trong [ScanReviewGoodsReceiptModal.tsx:48, 59-67](../../frontend/src/components/documents/ScanReviewGoodsReceiptModal.tsx#L48) cần `PURCHASE:view` và phụ thuộc add-on AI Scan.)*

#### Bước 10: Xác nhận Nhập kho (NPL / BTP / Thành phẩm từ PO)
- **Người diễn**: `Kho Test 01` (nhóm `Kho`) — **đổi người diễn** sang `Kho`
- **Màn hình (route)**: `/inventory` ([App.tsx:604](../../frontend/src/App.tsx#L604)) → tab `Nhập Kho Chờ Duyệt` ([InventoryPage.tsx:1065](../../frontend/src/pages/InventoryPage.tsx#L1065))
- **Nút bấm**: Bấm `Nhập Kho` ([InventoryPage.tsx:1404](../../frontend/src/pages/InventoryPage.tsx#L1404)) → kiểm tra ngày nhận & số lượng thực nhận → bấm `Xác nhận Nhập Kho` ([InventoryPage.tsx:1636](../../frontend/src/pages/InventoryPage.tsx#L1636))
- **API ghi**: `POST /inventory/goods-receipt/:id/confirm` ([InventoryPage.tsx:314](../../frontend/src/pages/InventoryPage.tsx#L314))
- **Quyền decorator controller**: `@Perm('INVENTORY', 'create')` ([inventory.controller.ts:91-92](../../src/inventory/inventory.controller.ts#L91-L92))
- **Đối chiếu template**: **CÓ** — nhóm `Kho` có `INVENTORY: can_create: true` ([default-group-templates.ts:57](../../src/auth/default-group-templates.ts#L57)).
- **Lưu ý S4**: Chỉ xác nhận nhập kho được khi PO gắn kèm ở `CONFIRMED`, `ORDERED` hoặc `PARTIAL_DELIVERED` (chặn `DRAFT`, `SENT`, `DELIVERED`, `COMPLETED`, `CANCELLED`). Riêng phiếu nhập nháp (`DRAFT`) vẫn xóa được kể cả khi PO đã đóng hoặc hủy.

#### Bước 11: Xác nhận Xuất kho NPL đi sản xuất / gia công
- **Người diễn**: `Kho Test 01` (nhóm `Kho`)
- **Màn hình (route)**: `/inventory` ([App.tsx:604](../../frontend/src/App.tsx#L604)) → tab `Phiếu Xuất NPL (Gia Công)` ([InventoryPage.tsx:970](../../frontend/src/pages/InventoryPage.tsx#L970))
- **Nút bấm & API ghi**:
  1. Trên PXK trạng thái `Nháp` (được sinh từ PFO ở Bước 07), bấm `Xác nhận xuất` ([InventoryPage.tsx:1024](../../frontend/src/pages/InventoryPage.tsx#L1024)) → chọn nhà gia công `Xưởng Gia Công Demo 01` → bấm `Xác nhận` ([InventoryPage.tsx:1750](../../frontend/src/pages/InventoryPage.tsx#L1750)) → API `POST /inventory/goods-issue/:id/confirm` ([InventoryPage.tsx:537](../../frontend/src/pages/InventoryPage.tsx#L537)) — quyền `@Perm('INVENTORY', 'create')` ([inventory.controller.ts:196-197](../../src/inventory/inventory.controller.ts#L196-L197)).
  2. Trên phiếu `Đã duyệt (Chờ giao)`, bấm `Đã giao NCC` ([InventoryPage.tsx:1037](../../frontend/src/pages/InventoryPage.tsx#L1037)) → API `POST /inventory/goods-issue/:id/delivered` ([InventoryPage.tsx:1030](../../frontend/src/pages/InventoryPage.tsx#L1030)) — quyền `@Perm('INVENTORY', 'create')` ([inventory.controller.ts:202-203](../../src/inventory/inventory.controller.ts#L202-L203)).
- **Đối chiếu template**: **CÓ** — nhóm `Kho` có `INVENTORY: can_create: true` ([default-group-templates.ts:57](../../src/auth/default-group-templates.ts#L57)).
- **Lưu ý S5**: Thao tác xác nhận xuất và đánh dấu đã giao chỉ hợp lệ khi PFO chưa qua giai đoạn sản xuất (chưa sang `READY_TO_SHIP`/`RECEIVING`/`RECONCILIATION`/`CLOSED`) và PO liên kết không ở `DRAFT`/`COMPLETED`/`CANCELLED`. Sau khi đã `CONFIRMED`/`DELIVERED`, không thể đổi PFO/PO/NCC hoặc xóa PXK NPL (nếu xuất sai phải lập phiếu nhập hoàn trả NPL; chỉ phiếu `DRAFT` mới xóa được).
- **Ghi chú nhanh**: Nếu cần bổ sung nhanh tồn kho thành phẩm `SP-DEMO-01` để trình diễn xuất giao khách ở Bước 14, `Kho Test 01` bấm `Điều Chỉnh Kho` ([InventoryPage.tsx:840](../../frontend/src/pages/InventoryPage.tsx#L840)) gọi `POST /inventory/adjust` ([InventoryPage.tsx:177](../../frontend/src/pages/InventoryPage.tsx#L177), `@Perm('INVENTORY', 'create')` tại [inventory.controller.ts:29-31](../../src/inventory/inventory.controller.ts#L29-L31)).

---

### Giai đoạn 5 — Kiểm tra chất lượng (QC) & Hoàn thành Lệnh SX (`Sản xuất Test 01` · nhóm `Sản xuất`)

#### Bước 12: ⚠ Tạo & Hoàn thành Phiếu QC và chốt trạng thái Lệnh SX (PFO)
- **Người diễn**: `Sản xuất Test 01` (nhóm `Sản xuất`) — **đổi người diễn** từ `Kho` sang `Sản xuất`
- **Màn hình (route)**: `/qc` ([App.tsx:640](../../frontend/src/App.tsx#L640)) và `/planning` ([App.tsx:637](../../frontend/src/App.tsx#L637))
- **Nút bấm & API ghi**:
  1. Tại `/qc`: bấm `Tạo Phiếu QC` ([QCPage.tsx:221](../../frontend/src/pages/QCPage.tsx#L221)) → chọn Loại (`Gia công` / `Thành phẩm`), chọn `Xưởng Gia Công Demo 01` ở ô `NCC / Nhà gia công`, nhập Tổng SL kiểm → bấm `Tạo Phiếu` ([QCPage.tsx:346](../../frontend/src/pages/QCPage.tsx#L346)) → API `POST /qc` ([QCPage.tsx:96](../../frontend/src/pages/QCPage.tsx#L96), `@Perm('PRODUCTION', 'create')` tại [qc.controller.ts:15-16](../../src/qc/qc.controller.ts#L15-L16)).
  2. Mở chi tiết phiếu QC → bấm `🔍 Bắt đầu Kiểm Tra` ([QCPage.tsx:437](../../frontend/src/pages/QCPage.tsx#L437)) → API `POST /qc/:id/start` ([QCPage.tsx:110](../../frontend/src/pages/QCPage.tsx#L110), `@Perm('PRODUCTION', 'create')` tại [qc.controller.ts:56-57](../../src/qc/qc.controller.ts#L56-L57)) → bấm `✅ Hoàn thành` ([QCPage.tsx:442](../../frontend/src/pages/QCPage.tsx#L442)) → API `POST /qc/:id/complete` ([QCPage.tsx:171](../../frontend/src/pages/QCPage.tsx#L171), `@Perm('PRODUCTION', 'create')` tại [qc.controller.ts:62-63](../../src/qc/qc.controller.ts#L62-L63)).
  3. Tại `/planning` tab `Kanban Theo Dõi (PFO)` ([PlanningPage.tsx:315-318](../../frontend/src/pages/PlanningPage.tsx#L315-L318)): kéo thẻ PFO sang cột `Hoàn thành` và xác nhận → API `PUT /planning/pfo/:id/status` ([PfoKanbanBoard.tsx:170](../../frontend/src/components/planning/PfoKanbanBoard.tsx#L170), `@Perm('PRODUCTION', 'update')` tại [planning.controller.ts:101-102](../../src/planning/planning.controller.ts#L101-L102)).
- **Đối chiếu template**: **CÓ** — nhóm `Sản xuất` có `PRODUCTION: can_create: true, can_update: true` ([default-group-templates.ts:74](../../src/auth/default-group-templates.ts#L74)).
- **Lưu ý S5**: Chỉ kéo thẻ PFO sang `Hoàn thành` (`CLOSED`) **sau khi** Kho đã hoàn tất xuất NPL ở Bước 11; khi PFO đã sang giai đoạn sau sản xuất (`READY_TO_SHIP`/`RECEIVING`/`RECONCILIATION`/`CLOSED`), mọi thao tác xác nhận xuất NPL còn lại trên PFO sẽ bị khóa.
- **⚠ Lý do & cách diễn tại `/qc`**: Nhóm `Sản xuất` **không có** `PURCHASE:view` ([default-group-templates.ts:70-78](../../src/auth/default-group-templates.ts#L70-L78)), nên tab `🛒 Danh sách PO GC Cần QC` ẩn đi, ô `Liên kết Đơn Mua / Gia công (PO)` bị khóa (`disabled={!!selectedPO || poUnavailable}`, [QCPage.tsx:32, 91-92, 236-263, 376](../../frontend/src/pages/QCPage.tsx#L32)). Khi demo, dùng nút `Tạo Phiếu QC` và chọn NCC từ lookup (`/lookups/suppliers`) thay vì liên kết PO.

---

### Giai đoạn 6 — Giao hàng & Xuất kho thành phẩm (`Kinh doanh Test 01` ↔ `Kho Test 01`)

#### Bước 13: Tạo Phiếu Giao Hàng (Phiếu xuất kho bán hàng) trên SO
- **Người diễn**: `Kinh doanh Test 01` (nhóm `Kinh doanh`) — **đổi người diễn** từ `Sản xuất` sang `Kinh doanh` *(vì Sản xuất ở `/planning` không có `SALES:create`, theo Q09)*
- **Màn hình (route)**: `/orders` ([App.tsx:617](../../frontend/src/App.tsx#L617)) → mở chi tiết SO → tab `4. Giao hàng` ([SalesOrderDetail.tsx:1954](../../frontend/src/components/SalesOrderDetail.tsx#L1954))
- **Nút bấm**: Bấm `Tạo Phiếu Xuất Kho` ([SalesDeliveries.tsx:2240, 2254](../../frontend/src/components/sales/SalesDeliveries.tsx#L2240)) → chọn loại phiếu `Chính thức (Xuất kho)` (`PENDING_EXPORT`, [SalesDeliveries.tsx:2714](../../frontend/src/components/sales/SalesDeliveries.tsx#L2714)), kiểm tra địa chỉ & số lượng giao → bấm `OK` ([SalesDeliveries.tsx:2667](../../frontend/src/components/sales/SalesDeliveries.tsx#L2667))
- **API ghi**: `POST /sales/:id/delivery` ([SalesDeliveries.tsx:1818](../../frontend/src/components/sales/SalesDeliveries.tsx#L1818))
- **Quyền decorator controller**: `@Perm('SALES', 'create')` ([sales.controller.ts:173-174](../../src/sales/sales.controller.ts#L173-L174))
- **Đối chiếu template**: **CÓ** — nhóm `Kinh doanh` có `SALES: can_create: true` ([default-group-templates.ts:48](../../src/auth/default-group-templates.ts#L48)).
- **Lưu ý G1 & S1**: Kinh doanh chỉ tạo phiếu `DRAFT` hoặc `PENDING_EXPORT` (và duyệt phiếu `DRAFT` sang `PENDING_EXPORT` khi cần), không thể đặt trực tiếp sang `SHIPPED`. Sau khi Kho xuất ở Bước 14, phiếu giao không còn xóa hoặc sửa danh sách/số lượng hàng được.
- **Lưu ý Q04 / Q05**: Khi tạo phiếu giao, ô chọn `Mẫu quy cách có sẵn` bị khóa nếu thiếu `PRODUCT:view` (`SalesDeliveries.tsx:107, 3085-3086`); có thể bỏ qua bước chọn mẫu hoặc nhập tay kích thước kiện nếu cần. Không cần bấm đẩy đơn GHTK/Lalamove thật nếu không có sandbox/token hãng vận chuyển.

#### Bước 14: Xác nhận Xuất kho Thành phẩm theo Phiếu giao hàng *(chuyển `SHIPPED` theo G1 & tự cập nhật SO theo G2)*
- **Người diễn**: `Kho Test 01` (nhóm `Kho`) — **đổi người diễn** từ `Kinh doanh` sang `Kho`
- **Màn hình (route)**: `/inventory` ([App.tsx:604](../../frontend/src/App.tsx#L604)) → tab `Yêu cầu Xuất kho` ([InventoryPage.tsx:872](../../frontend/src/pages/InventoryPage.tsx#L872))
- **Nút bấm**: Bấm `Xuất Kho` ([InventoryPage.tsx:930](../../frontend/src/pages/InventoryPage.tsx#L930)) trên dòng PXK của SO → xác nhận `Xác nhận đủ hàng và xuất kho?` ([InventoryPage.tsx:929](../../frontend/src/pages/InventoryPage.tsx#L929))
- **API ghi**: `POST /inventory/deliveries/:id/confirm` ([InventoryPage.tsx:336](../../frontend/src/pages/InventoryPage.tsx#L336))
- **Quyền decorator controller**: `@Perm('INVENTORY', 'create')` ([inventory.controller.ts:116-117](../../src/inventory/inventory.controller.ts#L116-L117))
- **Đối chiếu template**: **CÓ** — nhóm `Kho` có `INVENTORY: can_create: true` ([default-group-templates.ts:57](../../src/auth/default-group-templates.ts#L57)).
- **Hiệu lực G1 & G2**: Đây là thao tác **duy nhất** chuyển phiếu giao từ `PENDING_EXPORT` sang `SHIPPED` (Đã xuất/Đã giao), đồng thời trừ tồn kho thành phẩm, giải phóng `booking_stock`/`approved_booking_stock`, ghi giao dịch giá vốn (`GOODS_ISSUE_PRODUCT`) và **tự động cập nhật trạng thái đơn bán (SO)** sang `PARTIAL_DELIVERY` (nếu xuất một phần) hoặc `DELIVERED` (nếu đã xuất đủ theo tổng số lượng đặt). Hãng vận chuyển (GHTK/Lalamove) không tự chuyển phiếu chưa xuất kho sang `SHIPPED`.

#### Bước 15: Kiểm tra trạng thái Đơn hàng & Phiếu giao tự cập nhật sau xuất kho *(theo G1, G2, S1)*
- **Người diễn**: `Kinh doanh Test 01` (nhóm `Kinh doanh`) — **đổi người diễn** từ `Kho` sang `Kinh doanh`
- **Màn hình (route)**: `/orders` ([App.tsx:617](../../frontend/src/App.tsx#L617)) → mở chi tiết SO → xem trạng thái trên đầu drawer SO và tab `4. Giao hàng` ([SalesOrderDetail.tsx:1954](../../frontend/src/components/SalesOrderDetail.tsx#L1954))
- **Thao tác trình diễn**:
  1. Đối chiếu trạng thái SO trên đầu drawer đã tự động chuyển sang `Đã giao hàng` (`DELIVERED`, hoặc `Giao 1 phần` / `PARTIAL_DELIVERY` nếu mới xuất một phần) ngay sau Bước 14 của Kho (**G2**).
  2. Mở tab `4. Giao hàng`: kiểm tra dòng phiếu giao đã ở trạng thái đã xuất (`SHIPPED`) do Kho xác nhận ở Bước 14 (**G1**).
  3. *(Tùy chọn nếu cần bổ sung ghi chú/đính kèm giao nhận)*: Bấm icon `Sửa phiếu` ([SalesDeliveries.tsx:2624](../../frontend/src/components/sales/SalesDeliveries.tsx#L2624)) để thấy phần trạng thái phiếu và danh sách/số lượng hàng đã khóa sau khi xuất kho (**S1, G1**); chỉ cập nhật ghi chú/đính kèm hoặc thông tin giao nhận nếu đơn chưa `COMPLETED`/`CANCELLED` (`PUT /sales/delivery/:deliveryId`, `@Perm('SALES', 'update')` tại [sales.controller.ts:177-178](../../src/sales/sales.controller.ts#L177-L178)).
- **API**: Chỉ đọc khi kiểm tra trạng thái; `PUT /sales/delivery/:deliveryId` chỉ dùng cho ghi chú/thông tin giao nhận (không còn hợp lệ để Kinh doanh tự đặt `SHIPPED`).
- **Đối chiếu template**: **CÓ** — nhóm `Kinh doanh` có `SALES: can_view: true, can_update: true` ([default-group-templates.ts:48](../../src/auth/default-group-templates.ts#L48)).
- **Lưu ý S1 & S3**: Sau khi phiếu đã xuất kho, nút `Xóa` phiếu giao bị vô hiệu hóa (nếu xuất sai phải lập phiếu trả hàng). Nếu có vận đơn GHTK/Lalamove, đơn ở `DELIVERED` (và cả sau khi `COMPLETED`) vẫn đồng bộ được vận đơn và lập/cập nhật phiếu chi cước `DRAFT`.

---

### Giai đoạn 7 — Hoá đơn VAT & Thu tiền (`Kế toán Test 01` · nhóm `Kế toán`)

#### Bước 16: Phát hành Hoá đơn VAT nháp (và đồng bộ trạng thái / gửi email hoá đơn) trên SO *(theo Q11 = C & S6)*
- **Người diễn**: `Kế toán Test 01` (nhóm `Kế toán`) — **đổi người diễn** từ `Kinh doanh` sang `Kế toán`
- **Màn hình (route)**: `/orders` ([App.tsx:617](../../frontend/src/App.tsx#L617)) → mở chi tiết SO → tab `2. Hợp đồng & Hóa đơn` (hoặc mục `Tích Hợp EasyInvoice` tại [SalesOrderDetail.tsx:1740](../../frontend/src/components/SalesOrderDetail.tsx#L1740))
- **Nút bấm**:
  1. Khi mở tab hóa đơn, hệ thống chỉ đọc dữ liệu đã lưu (`GET /sales/:id/vat-invoice-status`, không tự ghi đè DB theo **S6**).
  2. Bấm `Tạo Hóa Đơn Nháp` ([SalesOrderDetail.tsx:1762-1769](../../frontend/src/components/SalesOrderDetail.tsx#L1762-L1769)) → kiểm tra thông tin người mua & danh sách hàng hoá → bấm `Xác nhận Tạo HĐ` ([SalesOrderDetail.tsx:2239-2241](../../frontend/src/components/SalesOrderDetail.tsx#L2239-L2241)) → API `POST /sales/:id/issue-vat-invoice` ([SalesOrderDetail.tsx:228](../../frontend/src/components/SalesOrderDetail.tsx#L228)).
  3. *(Tùy chọn)* Bấm `Kiểm tra trạng thái HĐ này` / `Đồng bộ tất cả trạng thái` ([SalesOrderDetail.tsx:1754, 1872](../../frontend/src/components/SalesOrderDetail.tsx#L1754)) để gọi `POST /sales/:id/vat-invoice-status/sync` cập nhật và lưu trạng thái từ EasyInvoice (**S6**), hoặc bấm icon `Gửi Email HĐ cho KH` ([SalesOrderDetail.tsx:1882-1886](../../frontend/src/components/SalesOrderDetail.tsx#L1882-L1886)) → API `POST /sales/:id/vat-invoice-email` ([SalesOrderDetail.tsx:317](../../frontend/src/components/SalesOrderDetail.tsx#L317)).
- **Quyền decorator controller**: `@AnyPerm(['SALES', 'update'], ['FINANCE', 'update'])` & `@RequireAnyPermission(['SALES', 'can_update'], ['FINANCE', 'can_update'])` ([sales.controller.ts:190-192, 211-213](../../src/sales/sales.controller.ts#L190-L192))
- **Đối chiếu template**: **CÓ** — nhóm `Kế toán` có `FINANCE: can_update: true` ([default-group-templates.ts:84](../../src/auth/default-group-templates.ts#L84)) và `SALES: can_view: true` ([default-group-templates.ts:85](../../src/auth/default-group-templates.ts#L85)); UI gate `canManageVatInvoices` khớp tại [SalesOrderDetail.tsx:75-76](../../frontend/src/components/SalesOrderDetail.tsx#L75-L76).
- **Lưu ý Q10 = A & S6**: Khi mở drawer SO, `Kế toán Test 01` chỉ xem thông tin đơn và thao tác khối VAT / Thanh toán; các nút sửa đơn, hoàn tất đơn, tạo dự án, tạo giao hàng đều không khả dụng. Thao tác đồng bộ trạng thái VAT chỉ chạy khi người có `SALES:update` hoặc `FINANCE:update` bấm nút kiểm tra/đồng bộ.

#### Bước 17: ⚠ Ghi nhận Thu tiền (Thanh toán đơn bán) trên SO *(Q02 chưa có quyết định Owner — kịch bản giả định giữ quyền hiện tại: Kế toán thu tiền)*
- **Người diễn**: `Kế toán Test 01` (nhóm `Kế toán`)
- **Màn hình (route)**: `/orders` ([App.tsx:617](../../frontend/src/App.tsx#L617)) → mở chi tiết SO → tab `3. Thanh toán` ([SalesOrderDetail.tsx:1942](../../frontend/src/components/SalesOrderDetail.tsx#L1942))
- **Nút bấm**: Bấm `Thêm thanh toán` ([SalesPayments.tsx:327-334](../../frontend/src/components/sales/SalesPayments.tsx#L327-L334)) → nhập số tiền `≤ Còn lại`, chọn loại `Tất Toán` (hoặc `Đặt Cọc`) → bấm `Lưu Đã Thu Tiền` ([SalesPayments.tsx:498-500](../../frontend/src/components/sales/SalesPayments.tsx#L498-L500)) *(hoặc `Tạo Nháp (Lấy QR)` rồi bấm `Xác nhận đã thu` tại [SalesPayments.tsx:403-405](../../frontend/src/components/sales/SalesPayments.tsx#L403-L405))*
- **API ghi**: `POST /finance/payment` ([SalesPayments.tsx:101](../../frontend/src/components/sales/SalesPayments.tsx#L101)) *(và `PUT /finance/transactions/:id` nếu xác nhận từ nháp tại [SalesPayments.tsx:161](../../frontend/src/components/sales/SalesPayments.tsx#L161))*
- **Quyền decorator controller**: `@Perm('FINANCE', 'create')` ([finance.controller.ts:89-90](../../src/finance/finance.controller.ts#L89-L90)) và `@Perm('FINANCE', 'update')` & `@RequirePermission('FINANCE', 'can_update')` ([finance.controller.ts:34](../../src/finance/finance.controller.ts#L34))
- **Đối chiếu template**: **CÓ** — nhóm `Kế toán` có `FINANCE: can_create: true, can_update: true` ([default-group-templates.ts:84](../../src/auth/default-group-templates.ts#L84)).
- **Lưu ý S2**: Thu tiền khi SO đang ở `DELIVERED` (chưa `COMPLETED`) vẫn hợp lệ; nếu SO đã `COMPLETED` hoặc `CANCELLED`, hệ thống chặn duyệt/xóa hoặc sửa số tiền giao dịch gắn đơn.
- **⚠ Lưu ý khi nhập số tiền thu**: Nếu nhập số tiền **vượt quá `Còn lại`** và chọn `Tạo Credit (cấn trừ đơn khác)`, nút `Lưu Đã Thu Tiền` sẽ bị vô hiệu hoá (`disabled`) vì `POST /customers/:id/credits` yêu cầu `SALES:create` ([SalesPayments.tsx:26, 79, 498, 528](../../frontend/src/components/sales/SalesPayments.tsx#L26); [customers.controller.ts:91-92](../../src/customers/customers.controller.ts#L91-L92)). Cách diễn an toàn: nhập đúng số tiền `≤ Còn lại` (hoặc chọn `Hoàn tiền mặt` dùng `POST /finance/transactions` nếu minh họa thu dư).

#### Bước 18: Đối chiếu & Hạch toán Sổ Thu/Chi trên Tài chính
- **Người diễn**: `Kế toán Test 01` (nhóm `Kế toán`)
- **Màn hình (route)**: `/finance` ([App.tsx:646](../../frontend/src/App.tsx#L646)) — [FinancePage.tsx](../../frontend/src/pages/FinancePage.tsx)
- **Nút bấm**: Tìm giao dịch thu vừa tạo từ SO → bấm `Hạch toán` ([FinancePage.tsx:482](../../frontend/src/pages/FinancePage.tsx#L482)) → tích `Xác nhận Hạch toán vào BCTC` ([FinancePage.tsx:1393](../../frontend/src/pages/FinancePage.tsx#L1393)), nhập số hoá đơn/chứng từ ([FinancePage.tsx:1396](../../frontend/src/pages/FinancePage.tsx#L1396)) → lưu
- **API ghi**: `PUT /finance/transactions/:id` ([FinancePage.tsx:292](../../frontend/src/pages/FinancePage.tsx#L292))
- **Quyền decorator controller**: `@Perm('FINANCE', 'update')` & `@RequirePermission('FINANCE', 'can_update')` ([finance.controller.ts:34](../../src/finance/finance.controller.ts#L34))
- **Đối chiếu template**: **CÓ** — nhóm `Kế toán` có `FINANCE: can_update: true` ([default-group-templates.ts:84](../../src/auth/default-group-templates.ts#L84)).
- **Lưu ý S2 & S3**: Sau khi giao dịch đã hạch toán (`is_accounting = true`), hoặc sau khi Kinh doanh chuyển SO sang `COMPLETED`, giao dịch không còn sửa được số tiền/loại/tham chiếu hay xóa được (chỉ sửa được ghi chú/diễn giải/đính kèm; nếu sai số liệu phải lập bút toán điều chỉnh mới). Riêng việc đồng bộ vận đơn GHTK/Lalamove và lập/cập nhật phiếu chi cước `DRAFT` vẫn thực hiện bình thường sau khi đơn `DELIVERED`/`COMPLETED` (**S3**).
- *(Kết thúc luồng: nếu muốn chuyển trạng thái Đơn hàng sang `Hoàn thành` (`COMPLETED`), bàn giao lại cho `Kinh doanh Test 01` mở `/orders` bấm `Hoàn tất đơn hàng` tại [SalesOrderDetail.tsx:1312](../../frontend/src/components/SalesOrderDetail.tsx#L1312) → `PUT /sales/:id` với `SALES:update`.)*

---

## 3. Điểm cần Owner chú ý (các dòng Còn mở `Q02–Q09, Q12, Q13`)

Các mục dưới đây đối chiếu từ [ENFORCE-READINESS.md](../ENFORCE-READINESS.md) và [ENFORCE-DECIDE1.md](../../.agent/ref/ENFORCE-DECIDE1.md). Kịch bản **không tự quyết thay Owner**, chỉ nêu rõ bước demo bị ảnh hưởng và cách né trong buổi demo 16/12:

| Mã Q | Mức ưu tiên (phiếu) | Dòng Còn mở chạm luồng (`docs/ENFORCE-READINESS.md`) | Bước demo bị ảnh hưởng | Cách né trong demo 16/12 (giữ nguyên 7 nhóm mẫu) |
| --- | --- | --- | --- | --- |
| **Q02** | Nên trước | Kinh doanh ở `/sales`, `/orders` thiếu `FINANCE:create/update/delete` (`SalesPayments.tsx`: `POST /finance/payment`, `POST /finance/transactions`, `PUT /finance/transactions/:id`, `DELETE /finance/transactions/:id`) — [ENFORCE-READINESS.md:48-50, 60-62](../ENFORCE-READINESS.md#L48-L50) | **B04, B17** | Không dùng `Kinh doanh Test 01` để tạo/sửa/duyệt/xóa phiếu thu chi trên SO; giao toàn bộ thao tác thu tiền cho `Kế toán Test 01` ở **B17** (và nhập số tiền `≤ Còn lại` để không vướng `SALES:create` của `Tạo Credit`). |
| **Q03** | Nên trước | Kinh doanh, Mua hàng, Kế toán ở `/sales`, `/orders`, `/purchasing` thiếu `CMS:delete` cho `DELETE /upload/files/:filename` — [ENFORCE-READINESS.md:51, 63, 117, 192, 215, 227](../ENFORCE-READINESS.md#L51) | **B04, B08, B13, B15, B17** (nếu đính kèm chứng từ) | `AttachmentUpload.tsx:25, 72-88` đã tách gỡ liên kết khỏi xóa tệp vật lý; trong demo chỉ tải lên chứng từ mới hoặc gỡ liên kết khỏi chứng từ (nếu cần), **không bấm xóa tệp vật lý**. |
| **Q04** | Nên trước | Mua hàng, Sản xuất ở `/categories`, `/combos`, `/packing-specs`, `/products` thiếu `PRODUCT:create/update/delete` — [ENFORCE-READINESS.md:95-103, 105-106, 130-135, 154-156, 160-161](../ENFORCE-READINESS.md#L95-L103) | **B02, B05, B07, B13** (dữ liệu SP, BOM, quy cách đóng gói) | Chuẩn bị sẵn sản phẩm `SP-DEMO-01`, BOM và quy cách đóng gói bằng `Quản trị Test 01` trước buổi demo; không tạo/sửa/xóa sản phẩm hay danh mục bằng `Mua hàng` hoặc `Sản xuất`. |
| **Q05** | Nên trước | Sản xuất ở `/inventory/deliveries` và Kế toán ở `/sales`, `/orders` thiếu `SALES:create \| INVENTORY:create` cho API hãng vận chuyển (`shipping`) — [ENFORCE-READINESS.md:136, 196, 231](../ENFORCE-READINESS.md#L136) | **B13–B15, B16–B17** | Mọi thao tác tạo phiếu giao hàng, đồng bộ/đẩy đơn GHTK hoặc Lalamove chỉ thực hiện bằng `Kinh doanh Test 01` (tại `/orders`) hoặc `Kho Test 01` (tại `/inventory/deliveries`); không bấm từ tài khoản `Kế toán` hay `Sản xuất`. |
| **Q06** | Nên trước | Sản xuất ở `/designs`, `/products` thiếu `PURCHASE:update` cho `PUT /purchasing/:id` — [ENFORCE-READINESS.md:137, 163](../ENFORCE-READINESS.md#L137) | **B07–B08** (nếu cập nhật PO từ màn Thiết kế/Sản phẩm) | Không mở thao tác ghi PO từ `/designs` hoặc `/products` khi đăng nhập `Sản xuất Test 01`; tách riêng việc sửa/đặt PO sang `Mua hàng Test 01` ở `/purchasing` (**B08**). |
| **Q07** | Nên trước | Sản xuất ở `/manufacturers`, `/suppliers` thiếu `INVENTORY \| PURCHASE` create/update/delete — [ENFORCE-READINESS.md:148-150, 167-169](../ENFORCE-READINESS.md#L148-L150) | **B07, B08** (chọn NCC, xưởng gia công, giá NPL) | Chuẩn bị sẵn `NCC Demo NPL 01`, `Xưởng Gia Công Demo 01` và bảng giá trước demo bằng `Quản trị`/`Mua hàng`/`Kho`; `Sản xuất Test 01` chỉ chọn từ dữ liệu sẵn có, không sửa danh mục NCC/giá. |
| **Q08** | Nên trước | Sản xuất ở `/materials` thiếu `INVENTORY:create/update/delete` (`POST/PUT/DELETE /materials`) — [ENFORCE-READINESS.md:151-153](../ENFORCE-READINESS.md#L151-L153) | **B07, B10, B11** (danh mục NPL) | Chuẩn bị sẵn danh mục NPL bằng `Kho Test 01` hoặc `Quản trị Test 01` trước demo; không tạo/sửa/xóa NPL khi đang đăng nhập `Sản xuất Test 01`. |
| **Q09** | Nên trước | Sản xuất ở `/planning` thiếu `SALES:create` (`POST /sales/:id/delivery`) và `INVENTORY:delete` (`DELETE /inventory/goods-issue/:id`) — [ENFORCE-READINESS.md:157-158](../ENFORCE-READINESS.md#L157-L158) | **B07, B11, B13** | Không xuất kho giao hàng nhanh hay xóa PXK từ `/planning` bằng `Sản xuất` (nút đã ẩn tại `PendingOrdersTab.tsx:26, 143` và `PfoDetailTabs.tsx:35, 380`). Chuyển tạo giao hàng sang `Kinh doanh Test 01` (**B13**); nếu cần xóa PXK nháp, dùng `Kho Test 01` ở `/inventory` tab `Phiếu Xuất NPL (Gia Công)` (`InventoryPage.tsx:1040-1056`). |
| **Q12** | Sau go-live | Kế toán ở `/sales`, `/orders` thiếu `PROJECTS:create` (`POST /projects/from-so/:soId`) — [ENFORCE-READINESS.md:191, 225](../ENFORCE-READINESS.md#L191) | **B04, B16–B17** | Không bấm `Tạo Dự án` từ SO khi đăng nhập `Kế toán Test 01` (nút đã ẩn theo `SalesOrderDetail.tsx:73, 1302`). Nếu cần tạo dự án từ SO, thực hiện bằng `Kinh doanh Test 01` (có `PROJECTS:create`). |
| **Q13** | Sau go-live | Kế toán ở `/sales/promotions` thiếu `SALES:CRUD` và ở `/sales/bod-follow-up` thiếu `SALES:update` + `FUP_ACCOUNTING:update` — [ENFORCE-READINESS.md:207-209, 218](../ENFORCE-READINESS.md#L207-L209) | Ngoài luồng chính **B01–B18** | Không dùng `Kế toán Test 01` để sửa khuyến mãi hay cập nhật BOD Follow-up; nếu cần minh họa khuyến mãi, thiết lập trước bằng `Kinh doanh Test 01` hoặc `Quản trị Test 01`. |
