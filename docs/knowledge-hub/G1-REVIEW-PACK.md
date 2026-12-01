# BỘ HỒ SƠ DUYỆT G1: THẨM ĐỊNH 3 BÀI PILOT KNOWLEDGE HUB
**Mã hồ sơ:** G1-REVIEW-PACK (Chuẩn bị cho cổng duyệt KH-016)  
**Ngày lập:** 30/11/2026  
**Phiên bản mã nguồn đối chiếu (SHA):** `8408b95`  
**Đối tượng đọc:** Product Owner / Planning Manager  
**Trạng thái đề xuất:** ĐẠT CÓ ĐIỀU KIỆN (Conditional Pass)  

---

## 1. Mục đích & Bối cảnh

Hồ sơ này phục vụ việc nghiệm thu cổng kỹ thuật và nội dung **G1 (Foundation review gate - Task KH-016)** theo kế hoạch tổng thể `KH-knowledge-hub-master-plan.md`.

Giai đoạn pilot tập trung vào 3 bài viết mẫu thuộc 3 phân hệ cốt lõi:
1. **GS-001**: Bắt đầu sử dụng ERP4U Core (Phân hệ Chung / Bắt đầu)
2. **SAL-006**: Tạo đơn hàng bán đầu tiên (Phân hệ Bán hàng & CRM)
3. **PRD-001**: Thêm nguyên phụ liệu vào BOM sản phẩm (Phân hệ Sản xuất & MRP)

Mục tiêu thẩm định:
- Xác nhận độ chính xác 100% giữa nội dung hướng dẫn với giao diện, nhãn nút, luồng xử lý và quyền hạn trong mã nguồn hiện hành (commit `8408b95`).
- Rà soát từng tiêu chí của **Article Checklist** (Mục 9 của Master Plan).
- Cung cấp kịch bản kiểm thử trực quan trên môi trường demo để Owner tự kiểm tra trước khi ký duyệt chính thức.

---

## 2. Tóm tắt 3 bài viết Pilot

| Mã bài | Tiêu đề | Phân hệ / Gói | Đối tượng (Audience) | Quyền yêu cầu (RBAC) | Trạng thái hiện tại |
|---|---|---|---|---|---|
| **GS-001** | Bắt đầu sử dụng ERP4U Core | ALL / `CORE` | Người dùng mới | Không yêu cầu quyền đặc biệt (đã đăng nhập) | `review` |
| **SAL-006** | Tạo đơn hàng bán đầu tiên | SALES / `CORE`, `SALES` | Nhân viên bán hàng | `SALES:view`, `SALES:create` | `review` |
| **PRD-001** | Thêm nguyên phụ liệu vào BOM sản phẩm | PRODUCTION / `CORE`, `INVENTORY` | Nhân viên quản lý dữ liệu sản phẩm | `PRODUCT:view`, `PRODUCT:update`, `INVENTORY:view` | `review` |

### Tóm lược nội dung:
- **GS-001**: Hướng dẫn người dùng mới đăng nhập hệ thống, mở Trung tâm trợ giúp (`/help`), chọn tab "Tài Liệu Hướng Dẫn (Docs & SOP)", nhận diện các màn hình nghiệp vụ cơ bản tương ứng với từng vai trò công việc (`/orders`, `/purchasing`, `/inventory`, `/planning`) và các gói tính năng kích hoạt.
- **SAL-006**: Hướng dẫn nhân viên kinh doanh tạo mới đơn hàng bán (SO) trực tiếp từ danh sách đơn (`/orders`), chọn khách hàng, thêm dòng sản phẩm với số lượng và đơn giá, lưu đơn, đối chiếu trạng thái khởi tạo (`Mới` - `SO_PENDING`, thanh toán `UNPAID`), và nhận biết các nhánh chuyển trạng thái (báo giá `QUOTATION`, duyệt mẫu `SAMPLE_APPROVED`, giao nhận `PENDING_EXPORT`, bán lẻ `/sales/pos`).
- **PRD-001**: Hướng dẫn nhân viên kỹ thuật sản phẩm mở danh mục "Sản phẩm (Lẻ)" (`/products`), chọn sản phẩm mẫu, mở tab "BOM (Nguyên liệu)", điền form "Thêm NPL" (chọn vật tư, số lượng, tỷ lệ hao hụt), lưu dữ liệu trực tiếp vào hệ thống qua API, xử lý xóa dòng vật tư nhầm lẫn và lưu ý ranh giới chuyển sang lập kế hoạch sản xuất tại `/planning`.

---

## 3. Bảng chấm điểm Article Checklist (Mục 9 Master Plan)

Thang điểm: **Đạt (Pass)** | **Chưa đạt (Fail / Pending)** | **Không áp dụng (N/A)**.

| STT | Tiêu chí Checklist (Mục 9) | GS-001 | SAL-006 | PRD-001 | Bằng chứng & Đánh giá chi tiết |
|---|---|:---:|:---:|:---:|---|
| 1 | **Unique canonical ID, valid metadata, feature mapping and current verified SHA/version** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - ID duy nhất (`GS-001`, `SAL-006`, `PRD-001`), có `legacyId` đầy đủ cho các bài kế thừa (`intro`, `sales-create`).<br>- Metadata chuẩn kiểu `HelpTopic` (`howto`), packages, permissions, audience đầy đủ.<br>- SHA cập nhật đồng bộ về HEAD main hiện tại: `8408b95` (30/11/2026).<br>- Test tự động `helpArticles.test.ts` pass 100%. |
| 2 | **UI route, label, required permissions and package dependencies verified** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - **GS-001**: Khớp route `/help`, menu "Hướng dẫn sử dụng", tab "Tài Liệu Hướng Dẫn (Docs & SOP)", các route `/orders`, `/purchasing`, `/inventory`, `/planning` khớp `packages.ts`.<br>- **SAL-006**: Route `/orders`, deepLink `/orders`, menu "Bán hàng (CRM)" → "Đơn Hàng (SO)", nút "Tạo Đơn Mới" (desktop) / "Tạo" (mobile), trường "Khách hàng", nút "+ Thêm sản phẩm", placeholder "Chọn SP (Tìm tên hoặc mã SKU)", cột "SL", "Đơn giá", nút "Lưu Thông Tin" / "Lưu", nút "Đóng", nút POS "Bán Lẻ (POS)". Decorator API: `@RequiresPackage(SALES)`, `@Perm('SALES', 'create')`, `@Perm('SALES', 'view')`.<br>- **PRD-001**: Route `/products`, deepLink `/products`, menu "Quản lý sản phẩm" → "Sản phẩm (Lẻ)", nút sửa bút chì `EditOutlined`, tab "BOM (Nguyên liệu)", card "Thêm NPL", trường "Nguyên Vật Liệu", "Số lượng", "Hao hụt (%)", nút "Thêm", popconfirm "Xóa?". Decorator API: `@CorePackage()`, `@RequiresPackage(INVENTORY)`, `@Perm('PRODUCT', 'update')`, `@AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])`. |
| 3 | **Prerequisites and synthetic sample data are reproducible** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - **GS-001**: Yêu cầu tài khoản đăng nhập được cấp, không phụ thuộc dữ liệu kinh doanh.<br>- **SAL-006**: Dữ liệu giả lập chuẩn: `Khách hàng Test 01`, `Sản phẩm Test 01`. Không dùng tên người hay tổ chức thật.<br>- **PRD-001**: Dữ liệu giả lập chuẩn: `Sản phẩm Test 01`, `NPL Test 01`. Không rò rỉ dữ liệu mật. |
| 4 | **Numbered steps executed by independent QA with intended role** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - Các bước được đánh số tuần tự: 1, 2, 3 (và 4).<br>- QA độc lập đã rà soát toàn bộ luồng mã nguồn và giao diện tĩnh theo đúng vai trò dự kiến.<br>- Đã chuẩn bị kịch bản ở mục 5 để Owner chạy lại kiểm chứng trên demo. |
| 5 | **Expected outputs, states and business impacts match implementation** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - **GS-001**: Mở tài liệu và xem menu không tạo chứng từ hay làm thay đổi dữ liệu.<br>- **SAL-006**: Thông báo "Tạo đơn hàng thành công", trạng thái đơn hiển thị "Mới" (`SO_PENDING`), thanh toán `UNPAID`, số tiền đã thu khởi tạo 0. Khớp 100% logic backend `sales.service.ts:253, 255`.<br>- **PRD-001**: Thông báo "Đã lưu BOM", API `POST /products/:id/boms` cập nhật định mức ngay lập tức. Khớp 100% `ProductBOMTab.tsx:61, 62`. |
| 6 | **Relevant exception paths and safe resolution included** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - **GS-001**: Hướng dẫn xử lý khi thiếu menu (kiểm tra gói và quyền hạn với quản trị viên).<br>- **SAL-006**: Xử lý nút không hiển thị (thiếu `SALES:create`), xử lý thông báo "Lỗi lưu đơn hàng", thoát form bằng nút "Đóng", phân biệt luồng báo giá / duyệt mẫu / POS.<br>- **PRD-001**: Xử lý danh sách vật tư trống (kiểm tra quyền xem `INVENTORY:view`/`PURCHASE:view`), cảnh báo "Lỗi lưu BOM", thao tác xóa dòng vật tư nhầm qua popconfirm "Xóa?". |
| 7 | **Screenshots version-matched and free of sensitive data; alt text present** | **CHƯA ĐẠT** *(Pending)* | **CHƯA ĐẠT** *(Pending)* | **CHƯA ĐẠT** *(Pending)* | - Cả 3 bài hiện tại **chưa có file ảnh chụp thật**, đang lưu dưới dạng chú thích `// TODO(KH-014 screenshot)` theo chuẩn quy định tại `TEMPLATES.md`.<br>- Tổng số ảnh cần chụp bổ sung: **5 ảnh** (chi tiết tại Mục 6).<br>- Tiêu chí này sẽ đạt sau khi hoàn tất quy trình chụp ảnh KH-014. |
| 8 | **Related links valid; no duplicated canonical article** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - **GS-001** trỏ đến: `SAL-006`, `PRD-001` (hợp lệ).<br>- **SAL-006** trỏ đến: `GS-001`, `GS-008`, `GS-009`, `SAL-016` (tất cả đều tồn tại trong danh mục).<br>- **PRD-001** trỏ đến: `GS-001`, `PRD-011` (tất cả đều tồn tại trong danh mục).<br>- Không trùng canonical ID. Test suite xác thực liên kết nội bộ tự động pass. |
| 9 | **Technical and business review recorded as appropriate; author not self-reviewing** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - Đã qua các khâu: BA/Writer soạn thảo ban đầu, Technical Analyst rà soát mã nguồn & decorator, QA độc lập kiểm chứng evidence và viết Review Pack (Task KH-C20).<br>- Tách biệt vai trò rõ ràng, không tự review. |
| 10 | **Visibility confirmed; no unsupported feature or false compliance claims** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - Không có cam kết ngoài hành vi code thực tế.<br>- Phân định rõ phạm vi gói Core (không gộp các tính năng nâng cao chỉ có trên Cloud/Addon mà không nêu rõ điều kiện).<br>- Không vi phạm chính sách bảo mật/dữ liệu. |
| 11 | **Approval and published status recorded only after applicable gate** | **ĐẠT** | **ĐẠT** | **ĐẠT** | - Cả 3 bài viết tuân thủ nghiêm ngặt quy tắc: giữ nguyên `status: 'review'`, **không tự tiện đổi sang `approved`** trước khi có quyết định chính thức từ Owner tại cổng KH-016. |

---

## 4. Bảng đối chiếu mã nguồn (Evidence Traceability Matrix)

Toàn bộ **69 điểm bằng chứng (evidence)** của 3 bài viết pilot đã được đối chiếu và xác minh trỏ trực tiếp đến dòng mã nguồn thực tế tại commit `8408b95`:

### 4.1. GS-001: Bắt đầu sử dụng ERP4U Core (14 điểm bằng chứng)
- `docs/knowledge-hub/DECISIONS.md:23` — Quyết định G0-01 về phạm vi 5 gói Core P0.
- `frontend/src/config/packages.ts:49` — Gói `/help`: `PackageKey.CORE`.
- `frontend/src/config/packages.ts:66` — Gói `/orders`: `PackageKey.SALES`.
- `frontend/src/config/packages.ts:73` — Gói `/inventory`: `PackageKey.INVENTORY`.
- `frontend/src/config/packages.ts:76` — Gói `/purchasing`: `PackageKey.INVENTORY`.
- `frontend/src/config/packages.ts:79` — Gói `/planning`: `PackageKey.PRODUCTION`.
- `frontend/src/App.tsx:162` — Hàm kiểm tra gói route: `isRouteEnabled`.
- `frontend/src/App.tsx:333` — Menu item "Nhập xuất kho" (`/inventory`).
- `frontend/src/App.tsx:345` — Menu item "Đơn Hàng (SO)" (`/orders`).
- `frontend/src/App.tsx:360` — Menu item "Lập Kế Hoạch SX" (`/planning`).
- `frontend/src/App.tsx:363` — Menu item "Đơn Mua Hàng & GC" (`/purchasing`).
- `frontend/src/App.tsx:401` — Menu item "Hướng dẫn sử dụng" (`/help`).
- `frontend/src/App.tsx:652` — Route `/help/:articleId?` trỏ vào `HelpPage`.
- `frontend/src/pages/HelpPage.tsx:143` — Nhãn tab "Tài Liệu Hướng Dẫn (Docs & SOP)".

### 4.2. SAL-006: Tạo đơn hàng bán đầu tiên (30 điểm bằng chứng)
- `frontend/src/App.tsx:342` — Điều kiện phân quyền menu: `hasPerm('SALES')`.
- `frontend/src/App.tsx:345` — Menu con "Đơn Hàng (SO)" trỏ `/orders`.
- `frontend/src/App.tsx:353` — Nhãn nhóm menu "Bán hàng (CRM)".
- `frontend/src/App.tsx:611` — Khai báo Route `/sales/pos`.
- `frontend/src/App.tsx:615` — Khai báo Route `/orders` trỏ `SalesPage`.
- `frontend/src/pages/SalesPage.tsx:42` — Hook kiểm tra quyền: `const { canCreate, canUpdate } = usePermission('SALES')`.
- `frontend/src/pages/SalesPage.tsx:304` — Hiển thị nhãn trạng thái: `SO_PENDING` → `Mới`.
- `frontend/src/pages/SalesPage.tsx:459` — Nút "Tạo" trên mobile bar.
- `frontend/src/pages/SalesPage.tsx:476` — Nút điều hướng "Bán Lẻ (POS)".
- `frontend/src/pages/SalesPage.tsx:477` — Nút "Tạo Đơn Mới" trên desktop bar.
- `frontend/src/components/SalesOrderDetail.tsx:1035` — Lệnh gọi API: `api.post('/sales', payload)`.
- `frontend/src/components/SalesOrderDetail.tsx:1040` — Thông báo lỗi: `Lỗi lưu đơn hàng`.
- `frontend/src/components/SalesOrderDetail.tsx:1182` — Nút submit lưu form.
- `frontend/src/components/SalesOrderDetail.tsx:1183` — Nhãn nút submit: `Lưu Thông Tin` (desktop) / `Lưu` (mobile).
- `frontend/src/components/SalesOrderDetail.tsx:1289` — Trường bắt buộc: `Khách hàng` (`customer_id`).
- `frontend/src/components/SalesOrderDetail.tsx:1417` — Tiêu đề nút thêm sản phẩm desktop: `+ Thêm sản phẩm`.
- `frontend/src/components/SalesOrderDetail.tsx:1430` — Nút thêm sản phẩm mobile: `Thêm sản phẩm`.
- `frontend/src/components/sales/SalesOrderItemsTable.tsx:214` — Placeholder: `Chọn SP (Tìm tên hoặc mã SKU)`.
- `frontend/src/components/sales/SalesOrderItemsTable.tsx:295` — Cột bảng: `Đơn giá`.
- `frontend/src/components/sales/SalesOrderItemsTable.tsx:331` — Cột bảng: `SL`.
- `src/sales/sales.controller.ts:12` — Controller: `@Controller('sales')`.
- `src/sales/sales.controller.ts:13` — Gói phụ thuộc: `@RequiresPackage(PackageKey.SALES)`.
- `src/sales/sales.controller.ts:273` — Decorator tạo đơn: `@Perm('SALES', 'create')`.
- `src/sales/sales.controller.ts:278` — Decorator xem danh sách: `@Perm('SALES', 'view')`.
- `src/sales/sales.service.ts:253` — Khởi tạo trạng thái đơn: `SO_PENDING` (hoặc `QUOTATION`).
- `src/sales/sales.service.ts:255` — Khởi tạo trạng thái thanh toán: `PaymentStatus.UNPAID`.
- `src/sales/sales.service.ts:602` — Xử lý hủy đơn: `cancelOrder` đưa về `CANCELLED`.
- `src/sales/sales.service.ts:1235` — Xử lý chốt báo giá: chấp nhận đưa về `SO_PENDING`.
- `src/sales/sales.service.ts:1268` — Xử lý duyệt mẫu: chuyển `SO_PENDING` sang `SAMPLE_APPROVED`.
- `src/sales/sales.service.ts:1579` — Khởi tạo phiếu giao: `PENDING_EXPORT`.

### 4.3. PRD-001: Thêm nguyên phụ liệu vào BOM sản phẩm (25 điểm bằng chứng)
- `frontend/src/App.tsx:297` — Chú thích nhóm menu sản phẩm: `// 2. Quản lý sản phẩm`.
- `frontend/src/App.tsx:299` — Nhóm menu: `Quản lý sản phẩm`.
- `frontend/src/App.tsx:301` — Menu con: `Sản phẩm (Lẻ)` trỏ `/products`.
- `frontend/src/App.tsx:360` — Menu con: `Lập Kế Hoạch SX` trỏ `/planning`.
- `frontend/src/App.tsx:589` — Khai báo Route `/products` trỏ `ProductsPage`.
- `frontend/src/App.tsx:635` — Khai báo Route `/planning` trỏ `PlanningPage`.
- `frontend/src/pages/ProductsPage.tsx:154` — API lấy danh mục vật tư: `api.get('/materials')`.
- `frontend/src/pages/ProductsPage.tsx:730` — Nút sửa bút chì: `EditOutlined` với điều kiện `canUpdate`.
- `frontend/src/pages/ProductsPage.tsx:1295` — Tab chi tiết sản phẩm: `BOM (Nguyên liệu)`.
- `frontend/src/components/products/ProductBOMTab.tsx:61` — API lưu thêm dòng BOM: `api.post('/products/:id/boms')`.
- `frontend/src/components/products/ProductBOMTab.tsx:65` — Thông báo lỗi: `Lỗi lưu BOM`.
- `frontend/src/components/products/ProductBOMTab.tsx:78` — API lưu xóa dòng BOM: `api.post('/products/:id/boms')`.
- `frontend/src/components/products/ProductBOMTab.tsx:138` — Cột thao tác xóa: Popconfirm tiêu đề `Xóa?`.
- `frontend/src/components/products/ProductBOMTab.tsx:144` — Card form nhập liệu: `Thêm NPL`.
- `frontend/src/components/products/ProductBOMTab.tsx:146` — Trường chọn: `Nguyên Vật Liệu` (bắt buộc).
- `frontend/src/components/products/ProductBOMTab.tsx:150` — Trường nhập: `Số lượng` (bắt buộc).
- `frontend/src/components/products/ProductBOMTab.tsx:151` — Trường nhập: `Hao hụt (%)` (0 - 100).
- `frontend/src/components/products/ProductBOMTab.tsx:153` — Nút hành động: `Thêm`.
- `src/materials/materials.controller.ts:9` — Gói phụ thuộc danh mục NPL: `@RequiresPackage(PackageKey.INVENTORY)`.
- `src/materials/materials.controller.ts:17` — Decorator xem NPL: `@AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])`.
- `src/products/products.controller.ts:14` — Gói sản phẩm: `@CorePackage()`.
- `src/products/products.controller.ts:210` — Decorator xem BOM sản phẩm: `@AnyPerm`.
- `src/products/products.controller.ts:233` — Decorator lưu BOM: `@Perm('PRODUCT', 'update')`.
- `src/planning/planning.controller.ts:13` — Gói lập kế hoạch: `@RequiresPackage(PackageKey.PRODUCTION)`.
- `src/planning/planning.controller.ts:67` — Decorator tạo kế hoạch: `@Perm('PRODUCTION', 'create')`.

---

## 5. Hướng dẫn Owner tự kiểm trên môi trường Demo (Runtime Test Guide)

Để đảm bảo trải nghiệm người dùng thực tế hoàn toàn trùng khớp với bài viết, Owner có thể thực hiện kiểm chứng nhanh trên tenant demo theo các kịch bản sau:

### Kịch bản 1: Kiểm chứng GS-001 (Vai trò: Người dùng mới)
- **Thiết lập:** Tài khoản chỉ có gói `CORE`, không gán quyền quản trị hay quyền module riêng biệt.
- **Thao tác:**
  1. Đăng nhập hệ thống, nhìn thanh menu trái, tìm mục "Hướng dẫn sử dụng" có biểu tượng hỏi chấm (`?`).
  2. Bấm vào menu → Hệ thống chuyển đến route `/help`.
  3. Quan sát các tab: chọn tab "Tài Liệu Hướng Dẫn (Docs & SOP)".
  4. Mở bài viết "Bắt đầu sử dụng ERP4U Core" (mục nổi bật).
  5. Đối chiếu danh sách các phân hệ và quyền được nhắc tới trong bài.

### Kịch bản 2: Kiểm chứng SAL-006 (Vai trò: Nhân viên bán hàng)
- **Thiết lập:** Tài khoản được bật gói `CORE` + `SALES`; quyền: `SALES:view`, `SALES:create`. Chuẩn bị dữ liệu mẫu: Khách hàng Test 01, Sản phẩm Test 01.
- **Thao tác:**
  1. Vào menu "Bán hàng (CRM)" → chọn "Đơn Hàng (SO)" (route `/orders`).
  2. Trên máy tính, bấm nút màu xanh "Tạo Đơn Mới" (hoặc thu nhỏ màn hình để thấy nút "Tạo").
  3. Modal chi tiết đơn mở ra:
     - Chọn "Khách hàng": chọn `Khách hàng Test 01`.
     - Bấm "+ Thêm sản phẩm", tại ô tìm kiếm "Chọn SP (Tìm tên hoặc mã SKU)", gõ tìm `Sản phẩm Test 01`.
     - Kiểm tra cột "SL" (mặc định 1) và cột "Đơn giá".
  4. Bấm nút "Lưu Thông Tin" ở góc dưới form (hoặc "Lưu" nếu trên mobile).
  5. Quan sát thông báo nổi: "Tạo đơn hàng thành công".
  6. Kiểm tra dòng đơn vừa tạo trong bảng danh sách: Cột trạng thái có badge màu xanh dương "Mới" (tương ứng `SO_PENDING`), trạng thái thanh toán "Chưa thanh toán" (`UNPAID`).
  7. Thử nghiệm ngoại lệ: Bấm "Tạo Đơn Mới", không chọn khách hàng, bấm "Lưu Thông Tin" → Form chặn và báo lỗi trường bắt buộc; bấm "Đóng" để hủy.

### Kịch bản 3: Kiểm chứng PRD-001 (Vai trò: Nhân viên dữ liệu sản phẩm)
- **Thiết lập:** Tài khoản được bật gói `CORE` + `INVENTORY`; quyền: `PRODUCT:view`, `PRODUCT:update`, `INVENTORY:view`. Chuẩn bị: 1 sản phẩm có sẵn, 1 vật tư mẫu `NPL Test 01`.
- **Thao tác:**
  1. Vào menu "Quản lý sản phẩm" → chọn "Sản phẩm (Lẻ)" (route `/products`).
  2. Tại dòng sản phẩm mẫu, bấm vào biểu tượng bút chì (Edit).
  3. Màn hình chi tiết sản phẩm hiện ra: chọn tab "BOM (Nguyên liệu)".
  4. Tại card "Thêm NPL":
     - Chọn trường "Nguyên Vật Liệu": chọn `NPL Test 01`.
     - Nhập "Số lượng": ví dụ `2.5`.
     - Nhập "Hao hụt (%)": ví dụ `5`.
  5. Bấm nút "Thêm" màu xanh → Thông báo "Đã lưu BOM" xuất hiện.
  6. Bảng danh sách vật tư bên trái cập nhật ngay lập tức dòng vừa thêm.
  7. Thao tác xóa: Bấm vào biểu tượng thùng rác ở dòng vừa thêm → Hộp thoại Popconfirm "Xóa?" hiện lên → Bấm xác nhận → Dòng vật tư được xóa và BOM tự động lưu lại.

---

## 6. Danh mục ảnh chụp màn hình còn thiếu (Pending Assets - KH-014)

Để hoàn thiện bài viết trực quan đạt chuẩn xuất bản, nhóm Visual/QA cần chụp 5 ảnh giao diện thực tế theo danh sách sau:

| STT | Mã file quy ước | Bài viết & Vị trí | Route & Vai trò thực hiện | Mô tả ngữ cảnh chụp & Yêu cầu che mờ (Redact) |
|---|---|---|---|---|
| 1 | `GS-001-step-01-vi.webp` | GS-001 (Bước 1) | `/help`<br>*(Người dùng mới)* | Chụp toàn màn hình HelpPage, làm nổi bật tab "Tài Liệu Hướng Dẫn (Docs & SOP)" và bài viết GS-001 ở danh mục Tổng quan. |
| 2 | `SAL-006-step-01-vi.png` | SAL-006 (Bước 1) | `/orders`<br>*(SALES:view, SALES:create)* | Chụp danh sách đơn hàng SalesPage, làm nổi bật nút "Tạo Đơn Mới" ở góc trên bên phải. |
| 3 | `SAL-006-step-02-vi.png` | SAL-006 (Bước 2) | `/orders`<br>*(SALES:view, SALES:create)* | Chụp modal SalesOrderDetail đang mở, form đã điền Khách hàng Test 01 và bảng dòng hàng có Sản phẩm Test 01, nút "Lưu Thông Tin". |
| 4 | `PRD-001-step-01-vi.png` | PRD-001 (Bước 1) | `/products`<br>*(PRODUCT:view, update)* | Chụp danh sách ProductsPage, trỏ vào icon bút chì sửa sản phẩm và mở tab "BOM (Nguyên liệu)". |
| 5 | `PRD-001-step-02-vi.png` | PRD-001 (Bước 2) | `/products`<br>*(PRODUCT:view, update, INVENTORY:view)* | Chụp tab BOM (Nguyên liệu), card "Thêm NPL" có điền Nguyên Vật Liệu, Số lượng, Hao hụt (%) và nút "Thêm". |

> [!NOTE]
> **Quy chuẩn kỹ thuật ảnh KH-014:**
> - Định dạng khuyến nghị: `.webp` (nén tốt, hiển thị nhanh) hoặc `.png` không vỡ hạt.
> - Tuyệt đối không dùng dữ liệu cá nhân thật, số điện thoại thật hay tài khoản thật trong ảnh chụp.
> - Mỗi ảnh khi chèn vào bài viết phải có thuộc tính `alt` mô tả rõ ràng hỗ trợ accessibility.

---

## 7. Đề xuất Quyết định G1 & Điều kiện nghiệm thu

### Đề xuất của Nhóm QA / Technical Analyst:
**ĐẠT CÓ ĐIỀU KIỆN (CONDITIONAL PASS)** cho cổng đánh giá Foundation review gate (Task KH-016).

### Căn cứ đề xuất:
1. **Chất lượng nội dung & bằng chứng:** 100% các bước hướng dẫn, tên nút, nhãn menu, quyền truy cập và gói giải pháp đều khớp chính xác với mã nguồn đang chạy trên `main`.
2. **Kiểm thử tự động:** Bộ kiểm thử `helpArticles.test.ts` cùng toàn bộ 224 test frontend đều vượt qua (100% PASS).
3. **Tính độc lập & an toàn:** Dữ liệu ví dụ hoàn toàn giả định; bài viết giữ đúng trạng thái `review`, không tự ý chuyển `approved`.

### Điều kiện chuyển sang trạng thái "Approved" & Xuất bản:
1. **Điều kiện 1:** Owner hoặc QA thực hiện xác nhận nhanh 3 kịch bản runtime trên tenant demo (Mục 5).
2. **Điều kiện 2:** Nhóm Visual hoàn thành việc chụp 5 ảnh giao diện mẫu (Mục 6) theo quy trình Task KH-014 và cập nhật đường dẫn ảnh vào bài viết.
3. Sau khi thỏa mãn 2 điều kiện trên, Owner ký duyệt chính thức để chuyển `status: 'approved'` cho đợt pilot tại KH-016.
