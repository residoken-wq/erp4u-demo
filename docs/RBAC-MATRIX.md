# Tài Liệu Vận Hành & Ma Trận Phân Quyền Hệ Thống (RBAC Matrix)

Tài liệu này hướng dẫn quản trị viên và đội ngũ vận hành hệ thống ERP4U về ma trận phân quyền dựa trên vai trò (Role-Based Access Control - RBAC), danh mục API màn hình chính, các endpoint đặc biệt và cách quản lý chế độ thực thi (ENFORCE/SHADOW).

---

## 1. Ma Trận Phân Quyền: Module × 7 Nhóm Mẫu

ERP4U định nghĩa 7 nhóm người dùng chuẩn cho tenant mới theo nguyên tắc **Quyền tối thiểu cần thiết cho công việc** (*Least Privilege*).

### Bảng Ký Hiệu:
- **V** = `can_view` (Xem)
- **C** = `can_create` (Tạo mới)
- **U** = `can_update` (Chỉnh sửa)
- **D** = `can_delete` (Xoá)
- **$** = `view_cost_price` (Xem giá vốn)
- **-** = Không có quyền (truy cập bị chặn 403 ở chế độ ENFORCE)

| Mã Module | Tên Module | Quản trị | Kinh doanh | Kho | Mua hàng | Sản xuất | Kế toán | Nhân sự |
|---|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **DASHBOARD** | Tổng quan | V,C,U,D,$ | **V** | **V** | **V** | **V** | **V** | **V** |
| **SALES** | Bán hàng & CRM | V,C,U,D,$ | **V,C,U,D** | - | - | - | **V,$** | - |
| **PROJECTS** | Dự án | V,C,U,D,$ | **V,C,U,D** | - | - | - | - | - |
| **INVENTORY** | Kho & Tồn kho | V,C,U,D,$ | - | **V,C,U,D** | - | **V** | - | - |
| **PURCHASE** | Mua hàng (PO) | V,C,U,D,$ | - | - | **V,C,U,D** | - | **V,$** | - |
| **DOC_STATUS_REVERT** | Lùi trạng thái chứng từ (đơn bán, đơn mua) | V,C,U,D,$ | - | - | - | - | - | - |
| **PRODUCT** | Quản lý Sản phẩm | V,C,U,D,$ | - | - | **V** | **V** | - | - |
| **PRODUCTION** | Sản xuất (MRP) | V,C,U,D,$ | - | - | - | **V,C,U,D** | - | - |
| **FINANCE** | Tài chính (Thu/Chi) | V,C,U,D,$ | - | - | - | - | **V,C,U,D,$** | - |
| **HR** | Nhân sự (HR) | V,C,U,D,$ | - | - | - | - | - | **V,C,U,D** |
| **USERS** | Quản trị Người dùng | V,C,U,D,$ | - | - | - | - | - | - |
| **SYSTEM** | Cấu hình Hệ thống | V,C,U,D,$ | - | - | - | - | - | - |
| **MARKETING** | Marketing & Social | V,C,U,D,$ | - | - | - | - | - | - |
| **CMS** | Website CMS | V,C,U,D,$ | - | - | - | - | - | - |
| **CHATBOT** | Trợ lý AI CSKH | V,C,U,D,$ | - | - | - | - | - | - |
| **CHATBOT_KB** | Tri thức AI | V,C,U,D,$ | - | - | - | - | - | - |
| **FUP_*** | BOD FollowUp | V,C,U,D,$ | - | - | - | - | - | - |

> [!NOTE]
> - Chỉ duy nhất nhóm **Quản trị** được phân quyền module `USERS` và `SYSTEM`.
> - Chỉ nhóm mẫu **Quản trị** được cấp `DOC_STATUS_REVERT:update` theo mặc định. Quyền này cần cho thao tác chuyển đơn bán đã đặt cọc về chờ xử lý và chuyển đơn mua về nháp.
> - Nhóm **Kinh doanh** có toàn quyền trên `SALES` và `PROJECTS`.
> - Nhóm **Kho** quản lý tồn kho `INVENTORY`.
> - Nhóm **Mua hàng** có quyền tạo PO (`PURCHASE`) và xem danh mục sản phẩm (`PRODUCT:view`).
> - Nhóm **Sản xuất** điều độ sản xuất (`PRODUCTION`) và xem danh mục sản phẩm/kho (`PRODUCT:view`, `INVENTORY:view`).
> - Nhóm **Kế toán** có toàn quyền trên `FINANCE` kèm quyền xem giá vốn, đồng thời được xem đơn bán hàng (`SALES:view`) và đơn mua hàng (`PURCHASE:view`) để phục vụ đối soát công nợ.
> - Nhóm **Nhân sự** phụ trách quản lý hồ sơ nhân sự, bảng lương và chấm công (`HR`).

### Quyền thực tế sau seed RBAC_SEED_V1

Bảng dưới đây áp dụng cho tenant mới khởi tạo từ 7 nhóm mẫu ở trên và đã chạy seed `RBAC_SEED_V1`.

- **D1** chép quyền từ `PRODUCTION` sang `PURCHASE`.
- **D2** chép quyền từ `SALES` sang `MARKETING`.

Mỗi quy tắc chỉ chép khi nhóm có bản ghi quyền nguồn và chưa có bản ghi quyền đích. Seed giữ nguyên các bản ghi quyền đích đã có.

| Mã Module | Quản trị | Kinh doanh | Kho | Mua hàng | Sản xuất | Kế toán | Nhân sự |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **MARKETING** | V,C,U,D | V,C,U,D | - | - | - | V | - |
| **PURCHASE** | V,C,U,D | - | - | V,C,U,D | V,C,U,D | V | - |

Chính sách D2 đang chờ Owner xác nhận.

---

## 2. Danh Sách API Màn Hình Chính Theo Module & Xử Lý Quyền

Khi người dùng mở một màn hình trên giao diện, frontend sẽ gọi một tập hợp các API. Ở chế độ ENFORCE, **toàn bộ các API chạy khi mở màn hình của nhóm mình và các trang chung đều phải trả về HTTP 200** (không được xuất hiện lỗi 403 Forbidden hoặc làm hiện thông báo toast 403).

### 2.1. Chi Tiết Màn Hình → API → Quyền Cần → Kết Quả ở ENFORCE

| Màn hình & Nhóm | Tuyến Đường (API Route) | Quyền Cần / Cơ Chế | Kết Quả ENFORCE |
|---|---|---|:---:|
| **Trang chung mọi nhóm**<br>(`App.tsx`, `Header`, `DashboardPage`, `TasksPage`) | `GET /auth/me`<br>`GET /notifications`<br>`GET /announcements/user/active`<br>`GET /discussions`<br>`GET /system/dashboard/stats`<br>`GET /tasks`<br>`GET /lookups/users`<br>`GET /lookups/projects` | `@AuthOnly()`<br>`@AuthOnly()`<br>`@AuthOnly()`<br>`@AuthOnly()`<br>`DASHBOARD:view`<br>`@AuthOnly()`<br>`@AuthOnly()`<br>`@AuthOnly()` | **200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK** |
| **Kinh doanh**<br>(`SalesPage`, `CustomersPage`, `CrmPage`, `ProjectsPage`, `ProjectDetailPage`) | `GET /sales`<br>`GET /sales/:id` (hoặc `:order_code`)<br>`GET /customers`<br>`GET /customers/:id`<br>`GET /customers/:id/orders`<br>`GET /projects`<br>`GET /projects/:id`<br>`GET /projects/:id/cost-summary`<br>`GET /products`<br>`GET /system/company`<br>`GET /system/templates` | `SALES:view`<br>`SALES:view`<br>`SALES:view`<br>`SALES:view`<br>`SALES:view`<br>`PROJECTS:view`<br>`PROJECTS:view`<br>`PROJECTS:view`<br>`PRODUCT:view` \| `PURCHASE:view` \| `PRODUCTION:view` \| `SALES:view` \| `INVENTORY:view`<br>`@Public()`<br>`@AnyPerm(SYSTEM, SALES)` | **200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK** |
| **Kho**<br>(`InventoryPage`) | `GET /inventory/stocks`<br>`GET /inventory/history`<br>`GET /inventory/goods-receipt/pending`<br>`GET /inventory/deliveries/pending`<br>`GET /inventory/deliveries/completed`<br>`GET /inventory/shipping-carriers`<br>`GET /inventory/goods-issue`<br>`GET /materials`<br>`GET /products`<br>`GET /lookups/suppliers` | `INVENTORY:view`<br>`INVENTORY:view`<br>`INVENTORY:view`<br>`INVENTORY:view`<br>`INVENTORY:view`<br>`INVENTORY:view`<br>`INVENTORY:view`<br>`@AnyPerm(INVENTORY, PURCHASE)`<br>`PRODUCT:view` \| `PURCHASE:view` \| `PRODUCTION:view` \| `SALES:view` \| `INVENTORY:view`<br>`@AuthOnly()` | **200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK** |
| **Mua hàng**<br>(`PurchasingPage`) | `GET /purchasing`<br>`GET /purchasing/:id`<br>`GET /purchasing/available-for-pooling`<br>`GET /purchasing/pooled/:id/aggregate`<br>`GET /inventory/goods-receipt/po/:id`<br>`GET /planning/pfo/:id`<br>`GET /materials`<br>`GET /products`<br>`GET /system/company`<br>`GET /lookups/suppliers`<br>`GET /lookups/projects` | `PURCHASE:view`<br>`PURCHASE:view`<br>`PURCHASE:view`<br>`PURCHASE:view`<br>`@AnyPerm(INVENTORY, PURCHASE)`<br>`PRODUCTION:view` \| `PURCHASE:view`<br>`@AnyPerm(INVENTORY, PURCHASE)`<br>`PRODUCT:view` \| `PURCHASE:view` \| `PRODUCTION:view` \| `SALES:view` \| `INVENTORY:view`<br>`@Public()`<br>`@AuthOnly()`<br>`@AuthOnly()` | **200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK** |
| **Sản xuất**<br>(`PlanningPage`, `ProductionDashboardPage`, `ProductionRoutePage`) | `GET /planning`<br>`GET /planning/pfo/suggestions`<br>`GET /planning/pfo/:id`<br>`GET /planning/pfo/:id/pos`<br>`GET /planning/pfo/:id/pxks`<br>`GET /planning/pfo/:id/preview-btp`<br>`GET /production/assignments`<br>`GET /qc/summary`<br>`GET /products`<br>`GET /products/:id/routings`<br>`GET /products/calculate-cost/:sku`<br>`GET /inventory/stocks`<br>`GET /materials` | `PRODUCTION:view`<br>`PRODUCTION:view`<br>`PRODUCTION:view` \| `PURCHASE:view`<br>`PRODUCTION:view`<br>`PRODUCTION:view`<br>`PRODUCTION:view`<br>`PRODUCTION:view`<br>`PRODUCTION:view`<br>`PRODUCT:view` \| `PURCHASE:view` \| `PRODUCTION:view` \| `SALES:view` \| `INVENTORY:view`<br>`PRODUCT:view` \| `PRODUCTION:view` \| `PURCHASE:view`<br>`@AnyPerm(PRODUCT, PRODUCTION)`<br>`INVENTORY:view`<br>`@AnyPerm(INVENTORY, PURCHASE)` | **200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK** |
| **Kế toán**<br>(`FinancePage`) | `GET /finance/transactions`<br>`GET /finance/categories`<br>`GET /finance/summary`<br>`GET /finance/so-profit`<br>`GET /sales`<br>`GET /sales/:id`<br>`GET /purchasing`<br>`GET /purchasing/:id`<br>`GET /lookups/customers`<br>`GET /lookups/suppliers`<br>`GET /lookups/projects` | `FINANCE:view`<br>`FINANCE:view`<br>`FINANCE:view`<br>`FINANCE:view`<br>`SALES:view`<br>`SALES:view`<br>`PURCHASE:view`<br>`PURCHASE:view`<br>`@AuthOnly()`<br>`@AuthOnly()`<br>`@AuthOnly()` | **200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK** |
| **Nhân sự**<br>(`HRPage`, `EmployeesTab`) | `GET /hr/employees`<br>`GET /hr/attendances`<br>`GET /hr/leaves`<br>`GET /hr/shifts`<br>`GET /hr/assets`<br>`GET /hr/payslips`<br>`GET /hr/trainings`<br>`GET /hr/balance/:employeeId`<br>`GET /hr/me/reviews`<br>`GET /hr/recruitment/jobs`<br>`GET /hr/recruitment/candidates`<br>`GET /hr/recruitment/interviews`<br>`GET /hr/review-questions`<br>`GET /hr/review-campaigns`<br>`GET /lookups/users`<br>`GET /lookups/employees` | `HR:view`<br>`HR:view`<br>`HR:view`<br>`HR:view`<br>`HR:view`<br>`HR:view`<br>`HR:view`<br>`HR:view`<br>`selfOr(HR:view)`<br>`HR:view`<br>`HR:view`<br>`HR:view`<br>`HR:view`<br>`HR:view`<br>`@AuthOnly()`<br>`@AuthOnly()` | **200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK**<br>**200 OK** |
| **Quản trị**<br>(`UsersPage`, `UserGroupsPage`, `SystemSettingsPage`, `RbacLogPage`, toàn hệ thống) | `GET /users`<br>`GET /users/groups`<br>`GET /users/online`<br>`GET /auth/rbac/mode`<br>`GET /auth/rbac/readiness`<br>`GET /auth/rbac/unclassified`<br>`GET /auth/rbac/report`<br>`PUT /auth/rbac/mode`<br>+ Toàn bộ endpoint của các module trên | `@AuthOnly()` (dữ liệu đầy đủ cần `USERS:view`)<br>`USERS:view`<br>`@AuthOnly()` (dữ liệu đầy đủ cần `USERS:view`)<br>`SYSTEM:view`<br>`SYSTEM:view`<br>`SYSTEM:view`<br>`SYSTEM:view` và `SYSTEM:update`<br>`SYSTEM:update`<br>`admin` hoặc full quyền mẫu Quản trị | **200 OK** |

### 2.2. Bảng Xử Lý Các Điểm Nghẽn Phân Quyền Khi Mở Màn Hình (P12b2-r2)

| Endpoint | Nhóm Bị 403 | Nguyên Nhân | Cách Xử Lý Theo Thứ Tự Ưu Tiên |
|---|---|---|---|
| `GET /inventory/goods-receipt/po/:id` | Mua hàng | Trước đây chỉ cho `INVENTORY:view`; nhân viên Mua hàng khi xem tiến độ đơn PO cần biết danh sách phiếu nhập kho tương ứng. | **Ưu tiên 2 (@AnyPerm)**: Bổ sung `@RequireAnyPermission(['INVENTORY', 'can_view'], ['PURCHASE', 'can_view'])` và `@AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])`. Endpoint chỉ trả mã PNK và số lượng nhận, không lộ giá vốn/lương/công nợ. |
| `GET /planning/pfo/:id` | Mua hàng | Trước đây chỉ cho `PRODUCTION:view`; nhân viên Mua hàng khi duyệt PO cần xem nhu cầu NPL và sản phẩm kế hoạch liên quan. | **Ưu tiên 2 (@AnyPerm)**: Bổ sung `@AnyPerm(['PRODUCTION', 'view'], ['PURCHASE', 'view'])` cho `getPfoDetails`. Không lộ lương hoặc công nợ. |
| `GET /products/:id/routings`<br>`GET /products/calculate-cost/:sku` | Sản xuất | Controller có `PermissionsGuard`, trước đây thiếu `@RequireAnyPermission` tương ứng với `@AnyPerm`. | **Ưu tiên 2 (@AnyPerm & @RequireAnyPermission)**: Bổ sung `@RequireAnyPermission` đồng bộ với `@AnyPerm` cho `PRODUCT` và `PRODUCTION`. |
| `GET /products` | Kho | `InventoryPage` cần đầy đủ các trường `product_type`, `combo_components` (tính tồn combo), `quantity_in_stock`, `booking_stock`, `approved_booking_stock` (cột tồn thực tế/khả dụng/booking/approve). Lookup không có các trường này sẽ làm sai lệch tồn kho toàn hệ thống. | **Ưu tiên 2 (@AnyPerm & Cơ chế ẩn giá vốn)**: Trả `InventoryPage` về `GET /products`, đồng thời thêm `INVENTORY:view` vào `@RequireAnyPermission`/`@AnyPerm`. Kết hợp cơ chế lọc tự động: backend xoá `cost_price` và `profit_margin` đối với người dùng không có cờ `view_cost_price = true` trong nhóm quyền. |
| `GET /purchasing`<br>`GET /planning` | Kho | `InventoryPage` gọi cả danh sách PO và PFO trong `fetchData` ban đầu để phục vụ modal sửa phiếu xuất NPL (trường hợp hiếm). | **Ưu tiên 4 (Lời gọi phụ không thiết yếu)**: Kiểm tra `canViewPurchasing` / `canViewPlanning` qua `usePermission` trước khi gọi. Người chỉ có quyền Kho sẽ không gọi 2 API này khi mở trang, ngăn chặn triệt để toast 403. |
| `GET /purchasing` | Sản xuất | `ProductionDashboardPage` gọi `/purchasing` để tính thống kê PO gia công/NPL; sau seed D1, nhóm mẫu Sản xuất có `PURCHASE:view` và được qua cổng RBAC. Tài khoản thiếu `PURCHASE:view` sẽ nhận 403 nếu gọi trực tiếp. | **Ưu tiên 4 (Lời gọi phụ không thiết yếu)**: Kiểm tra `usePermission('PURCHASE')` trước khi gọi `/purchasing`. Nếu không có quyền mua hàng, tự động bỏ qua và hiển thị danh sách rỗng, không gây lỗi 403. |
| `GET /system/logs?limit=5`<br>`GET /customers?type=LEAD...` | Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự | `DashboardPage` gọi 2 API này không qua kiểm tra quyền, dẫn đến người dùng không có `USERS` hoặc `SALES` bị 403 ngay khi vào trang chủ. | **Ưu tiên 4 (Lời gọi phụ không thiết yếu)**: Dùng `hasPerm('USERS')` và `hasPerm('SALES')` chặn không gọi request khi thiếu quyền; giao diện hiển thị trạng thái an toàn không có dữ liệu mà không văng toast 403. |
| `GET /designs/print-designs` | Mua hàng | `PurchasingPage` gọi endpoint này trong khi package DESIGN là module mở rộng pluggable không có sẵn trong core. | **Ưu tiên 4 (Lời gọi phụ không thiết yếu)**: Kiểm tra `usePermission('DESIGN')` trước khi gọi và xử lý `.catch()` an toàn. |

---

## 3. Các Tuyến Đường (Route) AUTH-Only Đặc Biệt

Để tránh việc người dùng bị chặn 403 khi thao tác các tính năng dùng chung hoặc dữ liệu cá nhân, hệ thống thiết kế các nhóm endpoint AUTH-only đặc biệt:

### 3.1. Endpoint Tra Cứu Tối Giản (`/lookups/*`)
Tất cả endpoint tra cứu thuộc tầng `@AuthOnly()`, chỉ yêu cầu đăng nhập hợp lệ. Chúng **chỉ trả về `id` và tên/mã hiển thị**, lọc bỏ hoàn toàn các trường nhạy cảm (giá vốn, công nợ, lương, mật khẩu, IP):
- `GET /lookups/users`: Trả về `{ id, full_name }` (dùng để chọn người phụ trách, phân công).
- `GET /lookups/products`: Trả về `{ id, sku, name, unit }` (dùng cho đơn mua hàng, BOM sản xuất).
- `GET /lookups/customers`: Trả về `{ id, code, name }` (dùng cho chứng từ thu chi, dự án).
- `GET /lookups/suppliers`: Trả về `{ id, code, name }` (dùng cho đơn mua hàng, kho hàng).
- `GET /lookups/warehouses`: Trả về danh sách kho `{ id, name }`.
- `GET /lookups/employees`: Trả về `{ id, code, full_name }` (dùng cho nhân sự, phân công).
- `GET /lookups/projects`: Trả về `{ id, name, code, status }` (dùng cho phiếu thu chi, đơn PO).
- `GET /lookups/project-tasks?project_id=...`: Trả về `{ id, title }`.

### 3.2. HR Tự Phục Vụ (`selfOr` Mechanism)
Nhân viên bình thường **không có quyền module `HR`** vẫn có quyền tra cứu thông tin của chính mình thông qua cơ chế `selfOr`:
- `GET /hr/me/attendances`: Lịch sử chấm công của bản thân.
- `GET /hr/me/payslips`: Danh sách phiếu lương của bản thân.
- `GET /hr/me/payslips/:id`: Chi tiết phiếu lương của bản thân (truy cập phiếu lương người khác sẽ bị chặn 403 ngay lập tức).
- `POST /hr/me/leave-requests`: Tạo đơn xin nghỉ phép cho chính mình.

### 3.3. Quản Lý Công Việc (Tasks) Theo Quyền Sở Hữu
- Tạo công việc: Mọi người dùng đã đăng nhập đều có thể tạo công việc cho bản thân hoặc dự án.
- Sửa / Xoá công việc:
  - Người tạo công việc (`creator_id === user.id`) luôn có quyền sửa và xoá công việc của mình.
  - Người dùng có quyền `PROJECTS:update` hoặc `PROJECTS:delete` có thể sửa/xoá công việc của thành viên khác.
  - Người không phải người tạo và không có quyền `PROJECTS` khi cố sửa/xoá công việc của người khác sẽ nhận lỗi 403.

---

## 4. Quy Tắc Tài Khoản Quản Trị Tối Cao (Super Admin)

- Người dùng có `username === 'admin'` được định danh là Quản trị viên cấp cao nhất.
- **Bypass toàn diện**: Mọi lời gọi API từ tài khoản `admin` được bỏ qua lớp kiểm tra quyền (`RbacGuard` trả về `ALLOW`), đảm bảo không bao giờ bị khoá ngoài hệ thống.
- **Bảo vệ tài khoản**:
  - Không tài khoản nào khác có thể xoá tài khoản `admin`.
  - Không tài khoản nào khác có thể đổi mật khẩu của tài khoản `admin` thông qua API `/users/:id/change-password`.
  - Chỉ tài khoản `admin` mới được phân quyền hoặc hạ quyền các nhóm quản trị.

---

## 5. Hướng Dẫn Vận Hành Chế Độ RBAC (ENFORCE vs SHADOW)

### 5.1. Hai Chế Độ Hoạt Động
1. **SHADOW (Mặc định cho tenant cũ & diễn tập)**:
   - Các API `@Perm` không chặn request; nếu người dùng thiếu quyền, hệ thống vẫn cho qua (`200 OK`) nhưng ghi lại nhật ký cảnh báo vào bảng `rbac_access_logs` với quyết định `DENY_NO_PERM`.
   - Giúp kiểm toán và phát hiện các luồng thiếu quyền trước khi bật chặn thật.
2. **ENFORCE (Chế độ siết chặt an toàn)**:
   - Mọi request không đủ quyền sẽ bị chặn ngay lập tức với mã lỗi HTTP **403 Forbidden** và thông báo tiếng Việt cụ thể (VD: *Bạn không có quyền "view" trong module "SALES"*).

### 5.2. Cách Bật ENFORCE Cho Từng Tenant
Người dùng có quyền `SYSTEM:update` hoặc `admin` có thể chuyển chế độ của tenant:
```http
PUT /api/auth/rbac/mode
Content-Type: application/json
Authorization: Bearer <TOKEN>

{
  "mode": "ENFORCE"
}
```
Hoặc chỉnh sửa trực tiếp trong bảng `system_configs`:
```sql
INSERT INTO "tenant_schema"."system_configs" ("key", "value", "description")
VALUES ('RBAC_MODE', 'ENFORCE', 'Che do phan quyen')
ON CONFLICT ("key") DO UPDATE SET "value" = 'ENFORCE';
```

### 5.3. Công Tắc Khẩn Cấp Toàn Hệ Thống (`RBAC_FORCE_MODE`)
Khi triển khai môi trường Production, nếu phát hiện lỗi phân quyền nghiêm trọng ảnh hưởng đến người dùng vận hành, quản trị viên hệ thống có thể kích hoạt công tắc khẩn cấp mà **không cần sửa cơ sở dữ liệu**:

1. Cấu hình biến môi trường trên server:
   ```env
   RBAC_FORCE_MODE=SHADOW
   ```
2. Khởi động lại dịch vụ backend (NestJS API).
3. **Hiệu lực**: Biến này sẽ **ghi đè tức thì chế độ của tất cả các tenant** về `SHADOW`, mở lại quyền truy cập tạm thời cho toàn bộ người dùng để tiến hành điều tra.
4. Sau khi khắc phục xong, gỡ bỏ biến `RBAC_FORCE_MODE` (hoặc đặt giá trị rỗng) và restart lại backend để khôi phục cấu hình riêng của từng tenant.

---

## 6. Cơ Chế Ẩn Giá Vốn & Lợi Nhuận (Cost Visibility Matrix)

### 6.1. Nguyên Tắc Bảo Mật 2 Lớp (Server-Side Filtering & Write Protection)
Hệ thống bảo vệ dữ liệu giá vốn (`cost_price`, `cost_per_unit`), chi phí (`total_cost`, `expected_cost`) và lợi nhuận (`profit`, `margin`) nghiêm ngặt qua 2 lớp độc lập:
1. **Server-Side Filtering**: Interceptor toàn cục `CostVisibilityInterceptor` kết hợp decorator `@CostVisible` tự động lọc bỏ đệ quy các trường giá vốn khỏi response trước khi gửi về client, bảo vệ cả cấu trúc phân trang `{ data, total }` hay các object lồng nhau.
2. **Write Protection**: Khi người dùng không có quyền xem giá vốn thực hiện thêm/sửa (`POST`, `PUT`, `PATCH`) hoặc tải lên Excel/CSV, hệ thống tự động loại bỏ các khoá giá vốn khỏi payload nhằm ngăn chặn việc vô tình ghi đè hoặc đặt lại giá vốn về 0 hoặc null.
3. **Super Admin Bypass**: Tài khoản `admin` (`username === 'admin'`) luôn có toàn quyền xem giá vốn trên mọi module và route.

### 6.2. Ma Trận Hiển Thị Giá Vốn Theo Tuyến Đường (API Route)

| Tuyến Đường (API Route) | Khoá Giá Vốn Bị Ẩn | Module Quyết Định | Nhóm Mẫu Thấy | Nhóm Mẫu Bị Ẩn |
|---|---|---|---|---|
| `GET /products`<br>`GET /products/:id`<br>`GET /products/:sku/sku` | `cost_price`<br>`profit_margin` | `PRODUCT`<br>`SALES`<br>`FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /categories`<br>`GET /categories/:id` | `profit_margin` | `PRODUCT`<br>`SALES`<br>`FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /materials`<br>`GET /materials/:id` | `cost_per_unit`<br>`cost_price` | `PURCHASE`<br>`INVENTORY`<br>`FINANCE` | Quản trị, Kế toán, Mua hàng | Kinh doanh, Kho, Sản xuất, Nhân sự |
| `GET /suppliers`<br>`GET /suppliers/:id` | `cost_per_unit`<br>`cost_price`<br>`price` | `PURCHASE`<br>`INVENTORY`<br>`FINANCE` | Quản trị, Kế toán, Mua hàng | Kinh doanh, Kho, Sản xuất, Nhân sự |
| `GET /inventory/stocks` | `cost_price`<br>`total_cost`<br>`total_stock_value` | `INVENTORY`<br>`FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /sales`<br>`GET /sales/:id` | `total_cost`<br>`cost_price`<br>`profit` | `SALES`<br>`FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /planning`<br>`GET /planning/pfo/:id` | `total_cost`<br>`unit_price`<br>`cost_per_unit` | `PRODUCTION`<br>`PURCHASE`<br>`FINANCE` | Quản trị, Kế toán, Mua hàng (chỉ giá mua NPL) | Kinh doanh, Kho, Sản xuất (không thấy cost), Nhân sự |
| `GET /finance/so-profit`<br>`GET /finance/summary` | `profit`<br>`expected_cost`<br>`expected_bom_cost`<br>`margin` | `FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /projects/:id/cost-summary` | `total_actual_cost`<br>`total_estimated_cost`<br>`profit` | `PROJECTS`<br>`FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /production/assignments` | `unit_price`<br>`total_cost` | `PRODUCTION`<br>`PURCHASE`<br>`FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /purchasing`<br>`GET /purchasing/:id` | `items[].product.cost_price`<br>`items[].product.profit_margin`<br>`pfo.sales_order.total_cost`<br>(`items[].material.cost_per_unit` ẩn với nhóm thiếu PURCHASE) | `PURCHASE`<br>`INVENTORY`<br>`FINANCE` | Quản trị, Kế toán (full); Mua hàng (chỉ giá mua NVL & PO unit_price) | Kinh doanh, Kho, Sản xuất, Nhân sự |
| `GET /inventory/samples/transactions` | `items[].product.cost_price`<br>`items[].product.profit_margin` | `INVENTORY`<br>`FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /finance/cash-flow/summary`<br>`GET /finance/cash-flow/chart`<br>`GET /finance/cash-flow/receivables`<br>`GET /finance/cash-flow/payables` | Các chỉ số dòng tiền, thu chi, công nợ chi tiết | `FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |
| `GET /shipping/deliveries` | `so.total_cost`<br>`so_items[].product.cost_price` | `SALES`<br>`INVENTORY`<br>`FINANCE` | Quản trị, Kế toán | Kinh doanh, Kho, Mua hàng, Sản xuất, Nhân sự |

### 6.3. Quyết Định Quy Tắc Nghiệp Vụ Đặc Thù

1. **Quy tắc Mua Hàng & Giá Nguyên Vật Liệu (NVL)**:
   - Người dùng có quyền `PURCHASE:can_view` hoặc có cờ `view_cost_price` trong route liên quan được phép xem đơn giá mua NPL (`materials.cost_per_unit`, `materials.cost_price`, bảng giá NCC `suppliers.price`) nhằm phục vụ việc tạo đơn PO và đàm phán giá mua.
   - Các nhóm khác (Kho, Sản xuất, Kinh doanh) bị ẩn hoàn toàn giá mua NPL.
   - **Tuyệt đối phân tách**: Quyền `PURCHASE:can_view` KHÔNG mang lại quyền xem giá vốn thành phẩm (`product.cost_price`, `product.profit_margin`). Nhóm Mua hàng khi xem danh sách sản phẩm (`GET /products`) hoặc đơn mua hàng (`GET /purchasing`) vẫn bị ẩn `cost_price` và `profit_margin` của thành phẩm, đồng thời không thấy `sales_order.total_cost`.

2. **Quy tắc Lệnh Kế Hoạch & Sản Xuất (PFO Rule)**:
   - **Nhóm Sản xuất**: Chỉ quản lý công đoạn, số lượng và tiến độ; toàn bộ thông tin giá vốn, tổng chi phí dự kiến (`total_cost`, `totalEstimatedCost`) và lợi nhuận được ẩn hoàn toàn.
   - **Nhóm Mua hàng**: Xem được giá mua nguyên vật liệu và tổng chi phí mua hàng NPL của đơn hàng để triển khai PO vật tư.
   - **Nhóm Kế toán & Quản trị**: Toàn quyền xem chi tiết toàn bộ các cấu phần chi phí BOM, chi phí gia công, chi phí thực tế và biên lợi nhuận của lệnh PFO.

3. **Quy tắc Phân Biệt Đơn Giá Thành Phẩm vs NVL trong PFO (P12b3-r2)**:
   - **Dòng NVL** (`material_id` hoặc quan hệ `material`): `unit_price` là đơn giá mua NVL, hiển thị cho người có quyền `PURCHASE:can_view` hoặc `view_cost_price`.
   - **Dòng thành phẩm / bán thành phẩm** (`product_id` hoặc quan hệ `product`, không phải NVL và không phải PO item): `unit_price` được gán từ giá vốn thành phẩm (`prod.cost_price`). Để ngăn Mua hàng suy ra giá vốn thành phẩm, bộ lọc `@CostVisible` áp dụng `productCostDetector` ẩn triệt để `unit_price`, `total_cost`, `total_amount` của dòng thành phẩm đối với bất kỳ ai không có quyền `view_cost_price`.

4. **Hệ Quả Nghiệp Vụ Khi Ghi Dữ Liệu (Write Protection Business Impact)**:
   - Cơ chế bảo vệ ghi tự động loại bỏ các trường giá vốn (`cost_price`, `profit_margin`, `cost_per_unit`, `unit_price`) khỏi request `POST`/`PUT`/`PATCH` khi người thực hiện không có quyền xem giá vốn tương ứng.
   - **Hệ quả đối với phiếu gia công**: Nhóm Sản xuất khi tạo phiếu giao việc gia công (`POST /production/assignments`) sẽ **không** nhập được đơn giá gia công (`outsourcing-assignment.unit_price`) do nhóm này không có quyền `PURCHASE:can_view` hay `view_cost_price`. Đơn giá gia công này sẽ để trống và do nhóm Mua hàng hoặc Kế toán bổ sung sau khi thẩm định hợp đồng với xưởng gia công.

5. **Sổ kế toán và quyền Tài chính (Owner quyết định 14/12/2026)**:
   - Quyền `FINANCE:view` **bao gồm** việc thấy bút toán giá vốn hàng bán và nguyên vật liệu trong sổ cái, sổ chi tiết, lịch sử chứng từ và báo cáo kế toán. Sổ kế toán phải đủ bút toán để cân đối, nên hệ thống không ẩn các dòng này.
   - `@CostVisible` trên module Tài chính vẫn ẩn các trường giá vốn chi tiết (đơn giá vốn sản phẩm, biên lợi nhuận) với người thiếu `view_cost_price`, nhưng **không** ẩn số tiền của bút toán. Ngoại lệ: bút toán chênh lệch kiểm kê (thiếu/thừa) ẩn số tiền và đơn giá vốn với người thiếu `view_cost_price`, vì giá trị này suy trực tiếp ra giá vốn từng mặt hàng.
   - Hệ quả khi cấu hình nhóm quyền: chỉ cấp `FINANCE:view` cho người được phép biết giá vốn. Các nhóm mặc định đã đúng: chỉ Quản trị và Kế toán có `FINANCE`, và cả hai đều có `view_cost_price`.

### 6.4. Quy Chuẩn Hiển Thị Trên Giao Diện (Frontend)
- Khi người dùng không có quyền xem giá vốn hoặc giá trị trường là `null`/`undefined`, giao diện hiển thị ký hiệu gạch ngang `—` trung tính.
- Tuyệt đối không để xảy ra các lỗi:
  - Văng lỗi JavaScript hoặc sập component.
  - Hiển thị `NaN` hoặc `NaN ₫`.
  - Hiển thị giá trị giả `0 ₫` gây nhầm lẫn là hàng miễn phí hoặc không tốn chi phí.
- Trong form tạo/chỉnh sửa, các trường nhập giá vốn (`cost_price`, `profit_margin`, `cost`) được ẩn hoặc vô hiệu hoá, đồng thời frontend chủ động loại bỏ khoá khỏi payload trước khi gửi request lên server.
