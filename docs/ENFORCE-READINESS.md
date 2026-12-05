# Sẵn sàng bật RBAC ENFORCE

**Demo 16/12 và SaaS 23/12.** Owner đã chốt đủ 14 quyết định ENFORCE. Hai bảng luồng chính và rủi ro theo nhóm mẫu đã ghi cách xử lý cho từng dòng thuộc các quyết định này. Bảng đối chiếu #83 theo dõi riêng premium và ZNS.

## Quyết định Owner

| Ngày | Phiếu | Phương án | PR triển khai |
| --- | --- | --- | --- |
| 01/12/2026 | Q01 | A | #79 |
| 02/12/2026 | Q02 | A | #93 |
| 02/12/2026 | Q03 | A | #93 |
| 02/12/2026 | Q04 | A | #93 |
| 02/12/2026 | Q05 | A | #93 |
| 02/12/2026 | Q06 | A | #93 |
| 02/12/2026 | Q07 | A | #93 |
| 02/12/2026 | Q08 | A | #93 |
| 02/12/2026 | Q09 | A | #93 |
| 01/12/2026 | Q10 | A | #93, #99 |
| 01/12/2026 | Q11 | C | #96 |
| 02/12/2026 | Q12 | A | #93 |
| 02/12/2026 | Q13 | A | #93 |
| 01/12/2026 | Q14 | A | #93 |

Phương án A giữ quyền mẫu nhóm hiện tại. Giao diện ẩn hoặc khóa thao tác ngoài quyền và vai trò được phân công thực hiện. Với Q11, Kế toán phát hành, gửi và xóa nháp hóa đơn VAT với `SALES:update` hoặc `FINANCE:update`.

Checklist đơn bán yêu cầu `SALES:update` cho thao tác ghi (#99). Các route ghi đã được chuyển sang quyền ghi tương ứng (#101).

## Inventory backend core

| Tổng | PERM | AUTH | PUBLIC | APIKEY | LEGACY | UNCLASSIFIED |
| --- | --- | --- | --- | --- | --- | --- |
| 557 | 453 | 63 | 36 | 5 | 0 | 0 |

Danh sách LEGACY và UNCLASSIFIED rỗng. Hai route Help mới đã có phân loại.

| Method và path | Tier / quyền | Backend |
| --- | --- | --- |
| `POST /help/feedback` | `AUTH AUTH` | `src/help/help.controller.ts:39` |
| `GET /help/feedback/summary` | `PERM SYSTEM:view` | `src/help/help.controller.ts:62` |

Hướng dẫn gửi phản hồi qua `HelpDocReader` → `submitHelpFeedback`. Endpoint tổng hợp dành cho SYSTEM và chưa thấy lời gọi từ trang Help.

## Các luồng cần xử lý trước khi bật

**Lỗi frontend ngoài RBAC (Đã xử lý — `ed7d288`, `2a04bdb`).** `frontend/src/pages/ProductionRoutePage.tsx:5` đã import `usePermission` (`ed7d288` / FE-TS1 #76); `frontend/src/pages/ProductionRoutePage.tsx:10, 70, 104, 111, 115–116, 137, 140` đã khai báo `canUpdate = usePermission('PRODUCT', 'update')` và chuyển màn hình sang chỉ xem khi thiếu quyền (`2a04bdb` / ENFORCE-FIX1 #79). Phần phân quyền nghiệp vụ khi lưu định tuyến xem mục *Định nghĩa quy trình* bên dưới.

*(Ghi chú đối chiếu #52/#60: `2e45b25` (#52) đã sửa `frontend/src/pages/FinancePage.tsx:1379–1380` từ `hasPerm('CASHFLOW')` sang `hasPerm('FINANCE')`; `aa10320` (#60) đã sửa `frontend/src/pages/PurchasingPage.tsx:33` từ `usePermission('DESIGN')` sang `usePermission('PRODUCT')` và bổ sung test chặn mã quyền ngoài catalog.)*

| Nhóm | Trang | API | Quyền thiếu | Mức | Bằng chứng | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- |
| Kinh doanh, Kế toán | Bảng giá | GET /users/groups | USERS:view | Chính | PriceListPage.tsx:36–44 dùng Promise.all và gán dữ liệu sau khi cả ba request thành công. | `PriceListPage.tsx:57–73, 147–151, 210` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tên nhóm. Tạo bảng giá vẫn yêu cầu `SALES:create` và `USERS:view`. |
| Sản xuất | QC | GET /purchasing | PURCHASE:view | Chính | QCPage.tsx:59–71 dùng Promise.all, mất cả danh sách QC và số liệu tổng hợp. | **Đã xử lý (`2a04bdb`)** — `QCPage.tsx:32, 62–92, 236–263, 391` tách `GET /qc` & `GET /qc/summary`, chỉ gọi `GET /purchasing` khi có `PURCHASE:view`, ẩn tab PO GC và khóa chọn PO. |
| Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự | Quản lý dự án | GET /projects | PROJECTS:view | Chính | App.tsx:399–401 hiện menu theo gói, ProjectsPage.tsx:51–63 luôn tải danh sách. | **Đã xử lý ở shell (`2a04bdb`)** — `App.tsx:400–402, 652–655` ẩn menu và route `/projects`, `/projects/:id` khi thiếu `PROJECTS:view`. *(Còn lưu ý: `ProjectsPage.tsx:51–63` chưa tự kiểm tra quyền nếu gọi ngoài `AppShell`.)* |
| Kho, Sản xuất | Kho hàng mẫu | GET /customers; GET /sales | SALES:view | Chính | SampleInventoryPage.tsx:38–55 để trống dữ liệu chọn khách hàng/SO. Tồn và lịch sử được tải riêng. | `SampleInventoryPage.tsx:60–75, 547–570` dùng lookup `/lookups/sales-orders` khi thiếu `SALES:view`. Tìm theo mã đơn hoặc tên khách hàng. Khách hàng dùng `/lookups/customers` và chỉ đọc chi tiết khi có `SALES:view`. |
| Mua hàng, Kế toán | Đơn mua hàng | POST /purchasing/:id/goods-receipt-draft; POST /inventory/goods-receipt/draft; GET /inventory/goods-issue | PURCHASE:update; INVENTORY:create; INVENTORY:view | Chính | Người có quyền cập nhật PO lập phiếu nhập nháp từ đơn mua đủ điều kiện. | **Q2 đã chốt C (05/12/2026)**. Kho xác nhận, sửa và xóa theo quyền INVENTORY. Quyền xuất kho NPL giữ nguyên. |
| Sản xuất | Nhập xuất kho | POST /inventory/adjust | INVENTORY:create | Chính | InventoryPage.tsx:816 hiện nút điều chỉnh và dòng 153 gửi request. | **Đã xử lý UI (`2a04bdb`)** — `InventoryPage.tsx:107, 708, 831, 840, 928, 1023–1027, 1404–1405, 1419` ẩn nút "Điều Chỉnh Kho" và thao tác kho khi thiếu `INVENTORY:create`/`INVENTORY:delete`; tách `GET /purchasing`, `GET /planning` tại dòng `149–173`. *(Ghi chú: `handleAdjust` ở dòng 175 chưa có guard nội bộ.)* |
| Sản xuất | Định nghĩa quy trình | POST /products/:id/routings | PRODUCT:update | Chính | Nhóm Sản xuất xem định tuyến với PRODUCT:view. | **Đã quyết Q01 = A** — Giao diện ẩn nút lưu và mở biểu mẫu chỉ xem khi thiếu PRODUCT:update. Vai trò được phân công có quyền này lưu định tuyến. |
| Mua hàng | Sản phẩm | GET /processes; GET /planning/booking-stats; GET /planning/bookings/:sku | PRODUCTION:view | Phụ | ProductsPage.tsx:145 gán danh sách sản phẩm trước khi đọc công đoạn, booking tải riêng. | `ProductsPage.tsx:180–193, 1346–1352` dùng lookup `/lookups/processes` khi thiếu `PRODUCTION:view`. Booking và đồng bộ vẫn kiểm tra quyền hiện hành. |
| Kho | Nhà gia công | GET /processes | PRODUCTION:view | Phụ | ManufacturersPage.tsx:48–69 tải danh sách nhà gia công trước, bộ chọn công đoạn thiếu dữ liệu. | `ManufacturersPage.tsx:82–105, 333–345` dùng lookup `/lookups/processes` khi thiếu `PRODUCTION:view`. Lưu giá công đoạn vẫn cần quyền hiện hành. Seed vẫn yêu cầu `PRODUCTION:view` và `PRODUCTION:create`. |
| Nhân sự | Nhân sự | POST /finance/transactions | FINANCE:create | Phụ | PayslipTab.tsx:131 liên kết phiếu lương với giao dịch tài chính. | **Đã xử lý UI (`2a04bdb`)** — `PayslipTab.tsx:17, 175–179` ẩn nút "Thanh toán" khi thiếu `FINANCE:create`. |
| Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự | Công việc chung | GET /users/groups; GET /upload/list | USERS:view; CMS:view | Phụ | Danh sách nhóm của thảo luận và thư viện tệp trong trình soạn thảo. Cần xác nhận theo tab và thao tác. | `DiscussionsPage.tsx:38–57, 167, 277–279` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tab theo phạm vi nhóm hiện hành. Bộ chọn nhóm khi đăng bài vẫn có chốt `USERS:view`. Thư viện tệp vẫn yêu cầu `CMS:view` (`RichTextEditor.tsx:108, 295, 340–350`). |

### Lookup tối giản

LOOKUP1 bổ sung năm endpoint GET trong gói CORE, dùng xác thực `AUTH`. Tham số `q` tìm theo mã hoặc tên tùy dữ liệu, `limit` mặc định 20 và tối đa 50. LOOKUP2 sẽ nối các endpoint này với frontend.

| Endpoint | Trường trả về |
| --- | --- |
| `/lookups/sales-orders` | `id`, `code`, `customerName`, `status` |
| `/lookups/user-groups` | `id`, `name` |
| `/lookups/purchase-orders` | `id`, `code`, `supplierName`, `status` |
| `/lookups/processes` | `id`, `code`, `name` |
| `/lookups/pfos` | `id`, `code`, `status` |

## Rủi ro theo nhóm mẫu

Quyền trong API kiểu `PermAny` được xét theo OR. Các dòng dưới đây là dự báo khi màn hình thực sự gửi request. Một số lời gọi thuộc tab, modal hoặc thao tác riêng. Các điều kiện giao diện đã xác nhận được áp dụng khi tính, các lời gọi còn lại cần xác nhận khi diễn tập. Mức **Chính** chỉ luồng nghiệp vụ hoặc chức năng chính của trang, kể cả từng loại import. Mức **Phụ** gồm dữ liệu bổ trợ và thao tác tùy chọn. Quản trị có đủ các quyền PERM core được gọi từ menu theo mẫu.

### Kinh doanh

| Trang | API | Quyền thiếu | Mức | Khuyến nghị | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `/sales` | `PUT /finance/transactions/:id` | FINANCE:update | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã quyết Q02 = A** — Ẩn thao tác thu chi ngoài quyền. Kế toán thực hiện theo quyền FINANCE tương ứng. |
| `/sales` | `POST /finance/payment`<br>`POST /finance/transactions` | FINANCE:create | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã quyết Q02 = A** — Ẩn thao tác thu chi ngoài quyền. Kế toán thực hiện theo quyền FINANCE tương ứng. |
| `/sales` | `DELETE /finance/transactions/:id` | FINANCE:delete | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã quyết Q02 = A** — Ẩn thao tác thu chi ngoài quyền. Kế toán thực hiện theo quyền FINANCE tương ứng. |
| `/sales` | `DELETE /upload/files/:filename` | CMS:delete | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã quyết Q03 = A** — Ẩn xóa tệp khi thiếu CMS:delete. Người có quyền sửa chứng từ được gỡ liên kết, người có CMS:delete thực hiện xóa tệp. |
| `/sales` | `GET /shipping/config`<br>`POST /shipping/test-connection`<br>`GET /shipping/lalamove/config` | SYSTEM:view | Phụ | Giữ cấu hình vận chuyển cho Quản trị. Tách lookup trạng thái/hãng nếu cần. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:100, 197–216, 226, 560–570, 2782–2805, 3775` |
| `/sales` | `POST /shipping/config` | SYSTEM:create | Phụ | Giữ cấu hình vận chuyển cho Quản trị. Tách lookup trạng thái/hãng nếu cần. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:100, 251, 3789–3790` |
| `/sales` | `GET /products/packing-specs` | PRODUCT:view | Phụ | Kiểm tra dữ liệu trang cần. Dùng lookup nếu chỉ chọn tham chiếu hoặc giữ kiểm tra quyền cho dữ liệu nghiệp vụ. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:101, 323–332, 3040–3041` |
| `/customers` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |
| `/sales/pricelist` | `GET /users/groups` | USERS:view | Chính | Tách tải bảng giá khỏi danh sách nhóm. Dùng lookup nhóm trả ID/tên nếu cần cấu hình bảng giá. | `PriceListPage.tsx:57–73, 147–151, 210` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tên nhóm. Tạo bảng giá vẫn yêu cầu `SALES:create` và `USERS:view`. |
| `/sales/bod-follow-up` | `GET /planning`<br>`GET /planning/pfo/:id/pos`<br>`GET /planning/pfo/:id/pxks` | PRODUCTION:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/pfos` để tra mã và trạng thái khi thiếu `PRODUCTION:view`. Giữ quyền xem dữ liệu chi tiết PFO, PO và PXK. `BodFollowUpPage.tsx:843–856` |
| `/sales/bod-follow-up` | `GET /planning/pfo/:id` | PRODUCTION:view \| PURCHASE:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/pfos` để tra mã và trạng thái khi thiếu `PRODUCTION:view`. Giữ cổng truy cập dữ liệu chi tiết. `BodFollowUpPage.tsx:181–189, 843–856` |
| `/sales/bod-follow-up` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |
| `/orders` | `PUT /finance/transactions/:id` | FINANCE:update | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã quyết Q02 = A** — Ẩn thao tác thu chi ngoài quyền. Kế toán thực hiện theo quyền FINANCE tương ứng. |
| `/orders` | `POST /finance/payment`<br>`POST /finance/transactions` | FINANCE:create | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã quyết Q02 = A** — Ẩn thao tác thu chi ngoài quyền. Kế toán thực hiện theo quyền FINANCE tương ứng. |
| `/orders` | `DELETE /finance/transactions/:id` | FINANCE:delete | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã quyết Q02 = A** — Ẩn thao tác thu chi ngoài quyền. Kế toán thực hiện theo quyền FINANCE tương ứng. |
| `/orders` | `DELETE /upload/files/:filename` | CMS:delete | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã quyết Q03 = A** — Ẩn xóa tệp khi thiếu CMS:delete. Người có quyền sửa chứng từ được gỡ liên kết, người có CMS:delete thực hiện xóa tệp. |
| `/orders` | `GET /shipping/config`<br>`POST /shipping/test-connection`<br>`GET /shipping/lalamove/config` | SYSTEM:view | Phụ | Giữ cấu hình vận chuyển cho Quản trị. Tách lookup trạng thái/hãng nếu cần. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:100, 197–216, 226, 560–570, 2782–2805, 3775` |
| `/orders` | `POST /shipping/config` | SYSTEM:create | Phụ | Giữ cấu hình vận chuyển cho Quản trị. Tách lookup trạng thái/hãng nếu cần. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:100, 251, 3789–3790` |
| `/orders` | `GET /products/packing-specs` | PRODUCT:view | Phụ | Kiểm tra dữ liệu trang cần. Dùng lookup nếu chỉ chọn tham chiếu hoặc giữ kiểm tra quyền cho dữ liệu nghiệp vụ. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:102, 323–332, 3058–3059` |
| `/upload` | `POST /upload/materials`<br>`POST /upload/boms` | INVENTORY:create \| PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/products`<br>`POST /upload/combos` | PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/suppliers` | INVENTORY:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/workspace` | `GET /users/groups` | USERS:view | Phụ | Dùng lookup nhóm tối giản nếu chỉ cần ID/tên. Giữ giới hạn của API quản trị. | `DiscussionsPage.tsx:38–57, 167, 277–279` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tab theo phạm vi nhóm hiện hành. Bộ chọn nhóm khi đăng bài vẫn có chốt `USERS:view`. |
| `/workspace` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |

### Kho

| Trang | API | Quyền thiếu | Mức | Khuyến nghị | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `/inventory/samples` | `GET /customers` | SALES:view | Chính | Dùng /lookups/customers cho bộ chọn. | **Đã xử lý (`2a04bdb`)** — `SampleInventoryPage.tsx:52` (dùng `/lookups/customers`) |
| `/inventory/samples` | `GET /sales` | SALES:view | Chính | Dùng lookup SO tối giản, giới hạn theo nhu cầu liên kết phiếu mẫu. | `SampleInventoryPage.tsx:60–75, 547–570` dùng lookup `/lookups/sales-orders` khi thiếu `SALES:view`. Tìm theo mã đơn hoặc tên khách hàng. |
| `/inventory` | `GET /purchasing` | PURCHASE:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/purchase-orders` cho tham chiếu PO khi thiếu `PURCHASE:view`. Giữ cổng truy cập dữ liệu PO đầy đủ. `InventoryPage.tsx:201–222, 1092, 1501, 2056–2082` |
| `/manufacturers` | `GET /processes` | PRODUCTION:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | `ManufacturersPage.tsx:82–105, 333–345` dùng lookup `/lookups/processes` khi thiếu `PRODUCTION:view`. Lưu giá công đoạn vẫn cần quyền hiện hành. Seed vẫn yêu cầu `PRODUCTION:view` và `PRODUCTION:create`. |
| `/manufacturers` | `POST /processes/seed` | PRODUCTION:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý (`2a04bdb`)** — `ManufacturersPage.tsx:26, 78` |
| `/projects` | `GET /projects` | PROJECTS:view | Chính | Đồng bộ menu với PROJECTS:view. Chỉ cấp quyền xem cho nhóm cần tham gia dự án sau khi Owner duyệt. | **Đã xử lý ở shell (`2a04bdb`)** — `App.tsx:400–402, 652–655` |
| `/suppliers` | `GET /purchasing` | PURCHASE:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/purchase-orders` cho tra cứu PO theo mã hoặc tên NCC khi thiếu `PURCHASE:view`. Lịch sử PO và số tiền vẫn cần quyền xem Mua hàng. `SuppliersPage.tsx:133–146, 647–689` |
| `/suppliers` | `POST /finance/payment/bulk-po` | FINANCE:create | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã xử lý UI (`2a04bdb`)** — `SuppliersPage.tsx:26–27, 210, 222, 277, 323, 447` |
| `/suppliers` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |
| `/upload` | `POST /upload/products`<br>`POST /upload/combos` | PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/customers`<br>`POST /upload/sales` | SALES:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/workspace` | `GET /users/groups` | USERS:view | Phụ | Dùng lookup nhóm tối giản nếu chỉ cần ID/tên. Giữ giới hạn của API quản trị. | `DiscussionsPage.tsx:38–57, 167, 277–279` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tab theo phạm vi nhóm hiện hành. Bộ chọn nhóm khi đăng bài vẫn có chốt `USERS:view`. |
| `/workspace` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |

### Mua hàng

| Trang | API | Quyền thiếu | Mức | Khuyến nghị | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `/categories` | `PUT /categories/:id`<br>`POST /categories/:id/sync-size` | PRODUCT:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/categories` | `POST /categories` | PRODUCT:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/categories` | `DELETE /categories/:id` | PRODUCT:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/combos` | `POST /products`<br>`POST /products/:id/components` | PRODUCT:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/combos` | `PUT /products/:id` | PRODUCT:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/combos` | `DELETE /products/:id` | PRODUCT:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/packing-specs` | `PUT /products/packing-specs/:id` | PRODUCT:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/packing-specs` | `POST /products/packing-specs` | PRODUCT:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/packing-specs` | `DELETE /products/packing-specs/:id` | PRODUCT:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/products` | `GET /planning/bookings/:sku`<br>`GET /processes`<br>`GET /planning/booking-stats` | PRODUCTION:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | `ProductsPage.tsx:180–193, 1346–1352` dùng lookup `/lookups/processes` khi thiếu `PRODUCTION:view`. Booking và đồng bộ vẫn kiểm tra quyền hiện hành. |
| `/products` | `PUT /products/:id`<br>`POST /products/:id/boms`<br>`POST /products/:id/routings`<br>`POST /products/:id/pattern`<br>`POST /products/:id/logistics` | PRODUCT:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/products` | `POST /products`<br>`POST /products/create-variant`<br>`POST /products/copy-bom`<br>`POST /products/copy-routings`<br>`POST /products/copy-logistics`<br>`POST /products/copy-semi-finished`<br>`POST /products/:id/components` | PRODUCT:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/products` | `DELETE /products/:id` | PRODUCT:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI** — `ProductsPage.tsx:112, 275–276, 752` ẩn thao tác xóa khi thiếu quyền. |
| `/products` | `POST /planning/sync-booking-stock` | PRODUCTION:create | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **Đã xử lý UI (`2a04bdb`)** — `ProductsPage.tsx:113, 1016` |
| `/projects` | `GET /projects` | PROJECTS:view | Chính | Đồng bộ menu với PROJECTS:view. Chỉ cấp quyền xem cho nhóm cần tham gia dự án sau khi Owner duyệt. | **Đã xử lý ở shell (`2a04bdb`)** — `App.tsx:400–402, 652–655` |
| `/purchasing` | `POST /purchasing/:id/goods-receipt-draft`<br>`POST /inventory/goods-receipt/draft`<br>`POST /inventory/goods-issue`<br>`POST /inventory/goods-issue/:id/confirm`<br>`POST /inventory/goods-issue/:id/delivered`<br>`POST /inventory/goods-issue/:id/link-po` | PURCHASE:update (API PO); INVENTORY:create (API Kho) | Chính | Mua hàng lập nháp từ PO đã xác nhận, đã đặt hàng hoặc đã giao một phần. | **Q2 đã chốt C**. Kho xác nhận, sửa, xóa phiếu theo quyền INVENTORY và tiếp tục xử lý xuất NPL. |
| `/purchasing` | `GET /inventory/goods-issue`<br>`GET /inventory/goods-issue/unlinked/:pfoId` | INVENTORY:view | Chính | Owner xác định bên lập/xác nhận phiếu. Giới hạn thao tác theo quyền kho hoặc API PO chuyên biệt. | **Đã xử lý UI (`2a04bdb`)** — `PurchasingPage.tsx:31, 659, 2067` |
| `/purchasing` | `DELETE /inventory/goods-issue/:id` | INVENTORY:delete | Phụ | Owner xác định bên lập/xác nhận phiếu. Giới hạn thao tác theo quyền kho hoặc API PO chuyên biệt. | **Đã xử lý UI (`2a04bdb`)** — `OutsourcingMaterialIssueModal.tsx:16, 686–689` |
| `/purchasing` | `POST /planning/pfo/:id/request-material` | PRODUCTION:create | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **Đã xử lý UI (`2a04bdb`)** — `OutsourcingMaterialIssueModal.tsx:17, 293, 546, 697` |
| `/purchasing` | `GET /finance/history/:refCode` | FINANCE:view | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã xử lý (`2a04bdb`)** — `POPayments.tsx:15, 37–42` |
| `/purchasing` | `POST /finance/payment/po` | FINANCE:create | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã xử lý UI (`2a04bdb`)** — `POPayments.tsx:15, 99, 332, 363` |
| `/purchasing` | `DELETE /finance/transactions/:id` | FINANCE:delete | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã xử lý UI (`2a04bdb`)** — `POPayments.tsx:15, 131, 231` |
| `/purchasing` | `DELETE /upload/files/:filename` | CMS:delete | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã quyết Q03 = A** — Ẩn xóa tệp khi thiếu CMS:delete. Người có quyền sửa chứng từ được gỡ liên kết, người có CMS:delete thực hiện xóa tệp. |
| `/upload` | `POST /upload/materials`<br>`POST /upload/boms` | INVENTORY:create \| PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/products`<br>`POST /upload/combos` | PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/customers`<br>`POST /upload/sales` | SALES:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/suppliers` | INVENTORY:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/website-products` | `PUT /products/:id` | PRODUCT:update | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`6cc87dc`)** — `WebsiteProductsPage.tsx:57–61, 75–79, 92–96, 110, 164–209, 272` |
| `/workspace` | `GET /users/groups` | USERS:view | Phụ | Dùng lookup nhóm tối giản nếu chỉ cần ID/tên. Giữ giới hạn của API quản trị. | `DiscussionsPage.tsx:38–57, 167, 277–279` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tab theo phạm vi nhóm hiện hành. Bộ chọn nhóm khi đăng bài vẫn có chốt `USERS:view`. |
| `/workspace` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |

### Sản xuất

| Trang | API | Quyền thiếu | Mức | Khuyến nghị | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `/categories` | `PUT /categories/:id`<br>`POST /categories/:id/sync-size` | PRODUCT:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/categories` | `POST /categories` | PRODUCT:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/categories` | `DELETE /categories/:id` | PRODUCT:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/combos` | `POST /products`<br>`POST /products/:id/components` | PRODUCT:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/combos` | `PUT /products/:id` | PRODUCT:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/combos` | `DELETE /products/:id` | PRODUCT:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/inventory/deliveries` | `POST /shipping/delivery/:deliveryId/create-expense`<br>`POST /shipping/delivery/:deliveryId/sync-carrier` | SALES:create \| INVENTORY:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q05 = A** — Ẩn thao tác giao nhận ngoài quyền. Vai trò giao nhận được phân công thực hiện với SALES:create hoặc INVENTORY:create. |
| `/designs` | `PUT /purchasing/:id` | PURCHASE:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q06 = A** — Ẩn thao tác cập nhật PO ngoài quyền. Mua hàng thực hiện với PURCHASE:update. |
| `/designs` | `GET /purchasing` | PURCHASE:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/purchase-orders` cho tra cứu tham chiếu khi thiếu `PURCHASE:view`. Giữ quyền xem PO in và chọn dòng hàng. `UnifiedDesignWorkflow.tsx:538–565, 964–972` |
| `/inventory/samples` | `GET /customers` | SALES:view | Chính | Dùng /lookups/customers cho bộ chọn. | **Đã xử lý (`2a04bdb`)** — `SampleInventoryPage.tsx:52` |
| `/inventory/samples` | `GET /sales` | SALES:view | Chính | Dùng lookup SO tối giản, giới hạn theo nhu cầu liên kết phiếu mẫu. | `SampleInventoryPage.tsx:60–75, 547–570` dùng lookup `/lookups/sales-orders` khi thiếu `SALES:view`. Tìm theo mã đơn hoặc tên khách hàng. |
| `/inventory/samples` | `PUT /inventory/samples/transactions/:id` | INVENTORY:update | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`2a04bdb`)** — `SampleInventoryPage.tsx:23, 105, 416–418` |
| `/inventory/samples` | `POST /inventory/samples/transactions`<br>`POST /inventory/samples/transactions/:id/confirm` | INVENTORY:create | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`2a04bdb`)** — `SampleInventoryPage.tsx:23, 105, 413–415, 445–448` |
| `/inventory/samples` | `DELETE /inventory/samples/transactions/:id` | INVENTORY:delete | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`2a04bdb`)** — `SampleInventoryPage.tsx:23, 419–421` |
| `/inventory` | `POST /inventory/adjust`<br>`POST /inventory/transfer`<br>`POST /inventory/convert-btp`<br>`POST /inventory/goods-receipt/:id/confirm`<br>`POST /inventory/deliveries/:id/confirm`<br>`POST /inventory/goods-issue/:id/confirm` | INVENTORY:create | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`2a04bdb`)** — `InventoryPage.tsx:107, 708, 840, 928, 1023, 1404` |
| `/inventory` | `DELETE /inventory/goods-receipt/:id`<br>`POST /inventory/reset` | INVENTORY:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`2a04bdb`)** — `InventoryPage.tsx:107, 842, 1405` |
| `/inventory` | `POST /inventory/goods-issue/:id/delivered`<br>`POST /inventory/goods-receipt/draft` | INVENTORY:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`2a04bdb`)** — `InventoryPage.tsx:107, 831, 1027` |
| `/inventory` | `GET /purchasing` | PURCHASE:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/purchase-orders` cho tham chiếu PO khi thiếu `PURCHASE:view`. Giữ cổng truy cập dữ liệu PO đầy đủ. `InventoryPage.tsx:201–222, 1092, 1501, 2056–2082` |
| `/manufacturers` | `PUT /suppliers/:id` | INVENTORY:update \| PURCHASE:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q07 = A** — Ẩn thao tác ghi nhà cung cấp và giá ngoài quyền. Vai trò được phân công thực hiện với quyền INVENTORY hoặc PURCHASE tương ứng. |
| `/manufacturers` | `POST /suppliers`<br>`POST /suppliers/price` | INVENTORY:create \| PURCHASE:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q07 = A** — Ẩn thao tác ghi nhà cung cấp và giá ngoài quyền. Vai trò được phân công thực hiện với quyền INVENTORY hoặc PURCHASE tương ứng. |
| `/manufacturers` | `DELETE /suppliers/:id` | INVENTORY:delete \| PURCHASE:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q07 = A** — Ẩn thao tác ghi nhà cung cấp và giá ngoài quyền. Vai trò được phân công thực hiện với quyền INVENTORY hoặc PURCHASE tương ứng. |
| `/materials` | `PUT /materials/:id` | INVENTORY:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q08 = A** — Ẩn thao tác ghi nguyên phụ liệu ngoài quyền. Kho hoặc vai trò được phân công thực hiện theo quyền INVENTORY tương ứng. |
| `/materials` | `POST /materials` | INVENTORY:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q08 = A** — Ẩn thao tác ghi nguyên phụ liệu ngoài quyền. Kho hoặc vai trò được phân công thực hiện theo quyền INVENTORY tương ứng. |
| `/materials` | `DELETE /materials/:id` | INVENTORY:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q08 = A** — Ẩn thao tác ghi nguyên phụ liệu ngoài quyền. Kho hoặc vai trò được phân công thực hiện theo quyền INVENTORY tương ứng. |
| `/packing-specs` | `PUT /products/packing-specs/:id` | PRODUCT:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/packing-specs` | `POST /products/packing-specs` | PRODUCT:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/packing-specs` | `DELETE /products/packing-specs/:id` | PRODUCT:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/planning` | `POST /sales/:id/delivery` | SALES:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q09 = A** — Ẩn tạo giao hàng ngoài quyền. Vai trò giao hàng được phân công thực hiện với SALES:create. |
| `/planning` | `DELETE /inventory/goods-issue/:id` | INVENTORY:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q09 = A** — Ẩn xóa phiếu xuất ngoài quyền. Vai trò Kho được phân công thực hiện với INVENTORY:delete. |
| `/routes` | `POST /products/:id/routings` | PRODUCT:update | Chính | Sản xuất xem định tuyến. | **Đã quyết Q01 = A** — Giao diện ẩn nút lưu và mở biểu mẫu chỉ xem khi thiếu PRODUCT:update. Vai trò được phân công có quyền này lưu định tuyến. |
| `/products` | `PUT /products/:id`<br>`POST /products/:id/boms`<br>`POST /products/:id/routings`<br>`POST /products/:id/pattern`<br>`POST /products/:id/logistics` | PRODUCT:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/products` | `POST /products`<br>`POST /products/create-variant`<br>`POST /products/copy-bom`<br>`POST /products/copy-routings`<br>`POST /products/copy-logistics`<br>`POST /products/copy-semi-finished`<br>`POST /products/:id/components` | PRODUCT:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q04 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò quản trị dữ liệu sản phẩm được phân công thực hiện theo quyền PRODUCT tương ứng. |
| `/products` | `DELETE /products/:id` | PRODUCT:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI** — `ProductsPage.tsx:112, 275–276, 752` ẩn thao tác xóa khi thiếu quyền. |
| `/products` | `PUT /purchasing/:id` | PURCHASE:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q06 = A** — Ẩn thao tác cập nhật PO ngoài quyền. Mua hàng thực hiện với PURCHASE:update. |
| `/products` | `GET /purchasing` | PURCHASE:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/purchase-orders` cho tra cứu tham chiếu khi thiếu `PURCHASE:view`. Giữ quyền xem PO in và chọn dòng hàng. `UnifiedDesignWorkflow.tsx:538–565, 964–972` |
| `/projects` | `GET /projects` | PROJECTS:view | Chính | Đồng bộ menu với PROJECTS:view. Chỉ cấp quyền xem cho nhóm cần tham gia dự án sau khi Owner duyệt. | **Đã xử lý ở shell (`2a04bdb`)** — `App.tsx:400–402, 652–655` |
| `/qc` | `GET /purchasing` | PURCHASE:view | Chính | Tách tải QC khỏi dữ liệu PO. Xem xét lookup PO giới hạn theo luồng QC. | **Đã xử lý (`2a04bdb`)** — `QCPage.tsx:32, 78–92, 236–263, 391` |
| `/suppliers` | `PUT /suppliers/:id` | INVENTORY:update \| PURCHASE:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q07 = A** — Ẩn thao tác ghi nhà cung cấp và giá ngoài quyền. Vai trò được phân công thực hiện với quyền INVENTORY hoặc PURCHASE tương ứng. |
| `/suppliers` | `POST /suppliers`<br>`POST /suppliers/:id/material-price` | INVENTORY:create \| PURCHASE:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q07 = A** — Ẩn thao tác ghi nhà cung cấp và giá ngoài quyền. Vai trò được phân công thực hiện với quyền INVENTORY hoặc PURCHASE tương ứng. |
| `/suppliers` | `DELETE /suppliers/:id`<br>`DELETE /suppliers/material-price/:id` | INVENTORY:delete \| PURCHASE:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q07 = A** — Ẩn thao tác ghi nhà cung cấp và giá ngoài quyền. Vai trò được phân công thực hiện với quyền INVENTORY hoặc PURCHASE tương ứng. |
| `/suppliers` | `GET /purchasing` | PURCHASE:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/purchase-orders` cho tra cứu PO theo mã hoặc tên NCC khi thiếu `PURCHASE:view`. Lịch sử PO và số tiền vẫn cần quyền xem Mua hàng. `SuppliersPage.tsx:133–146, 647–689` |
| `/suppliers` | `POST /finance/payment/bulk-po` | FINANCE:create | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã xử lý UI (`2a04bdb`)** — `SuppliersPage.tsx:26–27, 210, 222, 277, 323, 447` |
| `/suppliers` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |
| `/upload` | `POST /upload/materials`<br>`POST /upload/boms` | INVENTORY:create \| PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/products`<br>`POST /upload/combos` | PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/customers`<br>`POST /upload/sales` | SALES:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/suppliers` | INVENTORY:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/website-products` | `PUT /products/:id` | PRODUCT:update | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`6cc87dc`)** — `WebsiteProductsPage.tsx:57–61, 75–79, 92–96, 110, 164–209, 272` |
| `/workspace` | `GET /users/groups` | USERS:view | Phụ | Dùng lookup nhóm tối giản nếu chỉ cần ID/tên. Giữ giới hạn của API quản trị. | `DiscussionsPage.tsx:38–57, 167, 277–279` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tab theo phạm vi nhóm hiện hành. Bộ chọn nhóm khi đăng bài vẫn có chốt `USERS:view`. |
| `/workspace` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |

### Kế toán

**Q10 = A (ENFORCE-CHK1).** Checklist đơn bán vẫn xem được với `SALES:view`. Bốn API POST `init`, `sync`, `toggle` và `add` yêu cầu `SALES:update`, và panel khóa các thao tác tương ứng khi thiếu quyền.

| Trang | API | Quyền thiếu | Mức | Khuyến nghị | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `/sales` | `DELETE /customers/:id`<br>`DELETE /sales/quote/:id`<br>`DELETE /sales/:id`<br>`DELETE /sales/delivery/:deliveryId`<br>`DELETE /sales/:id/checklist/:itemId` | SALES:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/sales` | `PUT /customers/:id`<br>`PUT /sales/delivery/:deliveryId`<br>`PUT /sales/comment/:id` | SALES:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/sales` | `POST /sales/:id/issue-vat-invoice`<br>`POST /sales/:id/vat-invoice-email`<br>`DELETE /sales/:id/vat-invoice/:ikey` | SALES:update \| FINANCE:update | Phụ | Dùng quyền hẹp cho ba thao tác VAT. | **Đã quyết Q11 = C** — Kế toán phát hành, gửi và xóa nháp hóa đơn VAT qua SALES:update hoặc FINANCE:update theo #96. |
| `/sales` | `POST /customers/:id/follow`<br>`POST /customers`<br>`POST /sales/:id/approve-samples`<br>`POST /sales/:id/cancel`<br>`POST /sales/:id/revision`<br>`POST /sales/:id/book-items`<br>`POST /customers/:id/credits`<br>`POST /sales/:id/delivery`<br>`POST /sales/:id/comment`<br>`POST /sales/comment/:id/toggle` | SALES:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/sales` | `POST /sales/:id/convert`<br>`POST /sales` | SALES:create | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/sales` | `PUT /sales/:id` | SALES:update | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/sales` | `POST /projects/from-so/:soId` | PROJECTS:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q12 = A** — Ẩn nút tạo dự án với Kế toán. Vai trò dự án được phân công thực hiện với PROJECTS:create. |
| `/sales` | `DELETE /upload/files/:filename` | CMS:delete | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã quyết Q03 = A** — Ẩn xóa tệp khi thiếu CMS:delete. Người có quyền sửa chứng từ được gỡ liên kết, người có CMS:delete thực hiện xóa tệp. |
| `/sales` | `GET /shipping/config`<br>`POST /shipping/test-connection`<br>`GET /shipping/lalamove/config` | SYSTEM:view | Phụ | Giữ cấu hình vận chuyển cho Quản trị. Tách lookup trạng thái/hãng nếu cần. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:100, 197–216, 226, 560–570, 2782–2805, 3775` |
| `/sales` | `POST /shipping/config` | SYSTEM:create | Phụ | Giữ cấu hình vận chuyển cho Quản trị. Tách lookup trạng thái/hãng nếu cần. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:100, 251, 3789–3790` |
| `/sales` | `GET /products/packing-specs` | PRODUCT:view | Phụ | Kiểm tra dữ liệu trang cần. Dùng lookup nếu chỉ chọn tham chiếu hoặc giữ kiểm tra quyền cho dữ liệu nghiệp vụ. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:101, 323–332, 3040–3041` |
| `/sales` | `POST /shipping/delivery/:deliveryId/cancel-ghtk`<br>`POST /shipping/delivery/:deliveryId/push-ghtk`<br>`POST /shipping/delivery/:deliveryId/sync-lalamove`<br>`POST /shipping/delivery/:deliveryId/push-lalamove`<br>`POST /shipping/delivery/:deliveryId/cancel-lalamove`<br>`POST /shipping/delivery/:deliveryId/lalamove-priority-fee` | SALES:create \| INVENTORY:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q05 = A** — Ẩn thao tác giao nhận ngoài quyền. Vai trò giao nhận được phân công thực hiện với SALES:create hoặc INVENTORY:create. |
| `/customers` | `PUT /customers/:id` | SALES:update | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. |
| `/customers` | `POST /customers` | SALES:create | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. |
| `/customers` | `DELETE /customers/:id` | SALES:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI** — `CustomersPage.tsx:23, 135–136, 242` ẩn thao tác xóa khi thiếu quyền. |
| `/customers` | `POST /customers/:id/comment` | SALES:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. |
| `/customers` | `PUT /customers/:id/portrait-notes` | SALES:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. |
| `/customers` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |
| `/` | `POST /customers/:id/comment` | SALES:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. |
| `/sales/pricelist` | `GET /users/groups` | USERS:view | Chính | Tách tải bảng giá khỏi danh sách nhóm. Dùng lookup nhóm trả ID/tên nếu cần cấu hình bảng giá. | `PriceListPage.tsx:57–73, 147–151, 210` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tên nhóm. Tạo bảng giá vẫn yêu cầu `SALES:create` và `USERS:view`. |
| `/sales/pricelist` | `POST /sales/price-lists`<br>`POST /sales/price-lists/:id/rules` | SALES:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã xử lý UI (`2a04bdb`)** — `PriceListPage.tsx:18, 74, 109, 207, 235` |
| `/projects` | `GET /projects` | PROJECTS:view | Chính | Đồng bộ menu với PROJECTS:view. Chỉ cấp quyền xem cho nhóm cần tham gia dự án sau khi Owner duyệt. | **Đã xử lý ở shell (`2a04bdb`)** — `App.tsx:400–402, 652–655` |
| `/sales/promotions` | `PUT /sales/promotions/:id` | SALES:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q13 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò được phân công quản lý khuyến mãi hoặc cập nhật theo dõi BOD thực hiện theo quyền SALES tương ứng. |
| `/sales/promotions` | `POST /sales/promotions` | SALES:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q13 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò được phân công quản lý khuyến mãi hoặc cập nhật theo dõi BOD thực hiện theo quyền SALES tương ứng. |
| `/sales/promotions` | `DELETE /sales/promotions/:id` | SALES:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q13 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò được phân công quản lý khuyến mãi hoặc cập nhật theo dõi BOD thực hiện theo quyền SALES tương ứng. |
| `/purchasing` | `POST /purchasing/:id/goods-receipt-draft`<br>`POST /inventory/goods-receipt/draft`<br>`POST /inventory/goods-issue`<br>`POST /inventory/goods-issue/:id/confirm`<br>`POST /inventory/goods-issue/:id/delivered`<br>`POST /inventory/goods-issue/:id/link-po` | PURCHASE:update (API PO); INVENTORY:create (API Kho) | Chính | Mua hàng lập nháp từ PO đã xác nhận, đã đặt hàng hoặc đã giao một phần. | **Q2 đã chốt C**. Kho xác nhận, sửa, xóa phiếu theo quyền INVENTORY và tiếp tục xử lý xuất NPL. |
| `/purchasing` | `PUT /purchasing/:id` | PURCHASE:update | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q14 = A** — Kế toán xem PO và thanh toán theo quyền hiện có. Giao diện ẩn hoặc khóa tạo hoặc sửa PO khi thiếu quyền. Mua hàng thực hiện với PURCHASE:create hoặc PURCHASE:update tương ứng. |
| `/purchasing` | `GET /inventory/goods-issue`<br>`GET /inventory/goods-issue/unlinked/:pfoId` | INVENTORY:view | Chính | Owner xác định bên lập/xác nhận phiếu. Giới hạn thao tác theo quyền kho hoặc API PO chuyên biệt. | **Đã xử lý UI (`2a04bdb`)** — `PurchasingPage.tsx:31, 659, 2067` |
| `/purchasing` | `DELETE /inventory/goods-issue/:id` | INVENTORY:delete | Phụ | Owner xác định bên lập/xác nhận phiếu. Giới hạn thao tác theo quyền kho hoặc API PO chuyên biệt. | **Đã xử lý UI (`2a04bdb`)** — `OutsourcingMaterialIssueModal.tsx:16, 686–689` |
| `/purchasing` | `POST /planning/pfo/:id/request-material` | PRODUCTION:create | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **Đã xử lý UI (`2a04bdb`)** — `OutsourcingMaterialIssueModal.tsx:17, 293, 546, 697` |
| `/purchasing` | `DELETE /upload/files/:filename` | CMS:delete | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã quyết Q03 = A** — Ẩn xóa tệp khi thiếu CMS:delete. Người có quyền sửa chứng từ được gỡ liên kết, người có CMS:delete thực hiện xóa tệp. |
| `/purchasing` | `POST /purchasing` | PURCHASE:create | Chính | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **Đã quyết Q14 = A** — Kế toán xem PO và thanh toán theo quyền hiện có. Giao diện ẩn hoặc khóa tạo hoặc sửa PO khi thiếu quyền. Mua hàng thực hiện với PURCHASE:create hoặc PURCHASE:update tương ứng. |
| `/sales/bod-follow-up` | `GET /planning`<br>`GET /planning/pfo/:id/pos`<br>`GET /planning/pfo/:id/pxks` | PRODUCTION:view | Phụ | Tách dữ liệu phụ khỏi tải chính. Dùng lookup tối giản nếu chỉ chọn tham chiếu hoặc Owner duyệt quyền đọc theo luồng. | **LOOKUP2b** — Dùng lookup `/lookups/pfos` để tra mã và trạng thái khi thiếu `PRODUCTION:view`. Giữ quyền xem dữ liệu chi tiết PFO, PO và PXK. `BodFollowUpPage.tsx:843–856` |
| `/sales/bod-follow-up` | `PUT /customers/:id/bod-follow-up`<br>`PUT /sales/:id/bod-follow-up` | SALES:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q13 = A** — Ẩn hoặc khóa thao tác ghi ngoài quyền. Vai trò được phân công quản lý khuyến mãi hoặc cập nhật theo dõi BOD thực hiện theo quyền SALES tương ứng. |
| `/sales/bod-follow-up` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |
| `/orders` | `PUT /sales/delivery/:deliveryId`<br>`PUT /sales/comment/:id` | SALES:update | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/orders` | `POST /sales/:id/issue-vat-invoice`<br>`POST /sales/:id/vat-invoice-email`<br>`DELETE /sales/:id/vat-invoice/:ikey` | SALES:update \| FINANCE:update | Phụ | Dùng quyền hẹp cho ba thao tác VAT. | **Đã quyết Q11 = C** — Kế toán phát hành, gửi và xóa nháp hóa đơn VAT qua SALES:update hoặc FINANCE:update theo #96. |
| `/orders` | `PUT /sales/:id` | SALES:update | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/orders` | `POST /sales`<br>`POST /sales/:id/delivery` | SALES:create | Chính | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/orders` | `POST /sales/:id/approve-samples`<br>`POST /sales/:id/cancel`<br>`POST /sales/:id/revision`<br>`POST /sales/:id/book-items`<br>`POST /customers/:id/credits`<br>`POST /sales/:id/comment`<br>`POST /sales/comment/:id/toggle` | SALES:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/orders` | `POST /projects/from-so/:soId` | PROJECTS:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q12 = A** — Ẩn nút tạo dự án với Kế toán. Vai trò dự án được phân công thực hiện với PROJECTS:create. |
| `/orders` | `DELETE /sales/:id`<br>`DELETE /sales/delivery/:deliveryId`<br>`DELETE /sales/:id/checklist/:itemId` | SALES:delete | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q10 = A** — Ẩn hoặc khóa thao tác bán hàng ngoài quyền. Kinh doanh thực hiện theo quyền SALES tương ứng. Kế toán vẫn xem và thanh toán theo quyền hiện có. |
| `/orders` | `DELETE /upload/files/:filename` | CMS:delete | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã quyết Q03 = A** — Ẩn xóa tệp khi thiếu CMS:delete. Người có quyền sửa chứng từ được gỡ liên kết, người có CMS:delete thực hiện xóa tệp. |
| `/orders` | `GET /shipping/config`<br>`POST /shipping/test-connection`<br>`GET /shipping/lalamove/config` | SYSTEM:view | Phụ | Giữ cấu hình vận chuyển cho Quản trị. Tách lookup trạng thái/hãng nếu cần. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:100, 197–216, 226, 560–570, 2782–2805, 3775` |
| `/orders` | `POST /shipping/config` | SYSTEM:create | Phụ | Giữ cấu hình vận chuyển cho Quản trị. Tách lookup trạng thái/hãng nếu cần. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:100, 251, 3789–3790` |
| `/orders` | `GET /products/packing-specs` | PRODUCT:view | Phụ | Kiểm tra dữ liệu trang cần. Dùng lookup nếu chỉ chọn tham chiếu hoặc giữ kiểm tra quyền cho dữ liệu nghiệp vụ. | **Đã xử lý UI (`2a04bdb`)** — `SalesDeliveries.tsx:101, 323–332, 3040–3041` |
| `/orders` | `POST /shipping/delivery/:deliveryId/cancel-ghtk`<br>`POST /shipping/delivery/:deliveryId/push-ghtk`<br>`POST /shipping/delivery/:deliveryId/sync-lalamove`<br>`POST /shipping/delivery/:deliveryId/push-lalamove`<br>`POST /shipping/delivery/:deliveryId/cancel-lalamove`<br>`POST /shipping/delivery/:deliveryId/lalamove-priority-fee` | SALES:create \| INVENTORY:create | Phụ | Chấp nhận cho nhóm chỉ đọc và ẩn thao tác. Nếu là nhiệm vụ của nhóm, trình Owner duyệt quyền phù hợp. | **Đã quyết Q05 = A** — Ẩn thao tác giao nhận ngoài quyền. Vai trò giao nhận được phân công thực hiện với SALES:create hoặc INVENTORY:create. |
| `/upload` | `POST /upload/materials`<br>`POST /upload/boms` | INVENTORY:create \| PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/products`<br>`POST /upload/combos` | PRODUCT:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/customers`<br>`POST /upload/sales` | SALES:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/upload` | `POST /upload/suppliers` | INVENTORY:create | Chính | Ẩn từng loại import theo quyền create yêu cầu. | **Đã xử lý (`2a04bdb`)** — `App.tsx:241, 325, 587`; `UploadPage.tsx:98–102, 147–150, 225` |
| `/workspace` | `GET /users/groups` | USERS:view | Phụ | Dùng lookup nhóm tối giản nếu chỉ cần ID/tên. Giữ giới hạn của API quản trị. | `DiscussionsPage.tsx:38–57, 167, 277–279` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tab theo phạm vi nhóm hiện hành. Bộ chọn nhóm khi đăng bài vẫn có chốt `USERS:view`. |
| `/workspace` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |

### Nhân sự

| Trang | API | Quyền thiếu | Mức | Khuyến nghị | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| `/hr` | `POST /finance/transactions` | FINANCE:create | Phụ | Giữ quyền tài chính. Chuyển thao tác cho Kế toán hoặc duyệt quyền hẹp nếu luồng cần. | **Đã xử lý UI (`2a04bdb`)** — `PayslipTab.tsx:17, 175–179` |
| `/hr` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 289–300, 336–337, 349` |
| `/projects` | `GET /projects` | PROJECTS:view | Chính | Đồng bộ menu với PROJECTS:view. Chỉ cấp quyền xem cho nhóm cần tham gia dự án sau khi Owner duyệt. | **Đã xử lý ở shell (`2a04bdb`)** — `App.tsx:400–402, 652–655` |
| `/workspace` | `GET /users/groups` | USERS:view | Phụ | Dùng lookup nhóm tối giản nếu chỉ cần ID/tên. Giữ giới hạn của API quản trị. | `DiscussionsPage.tsx:38–57, 167, 277–279` dùng lookup `/lookups/user-groups` khi thiếu `USERS:view` để hiện tab theo phạm vi nhóm hiện hành. Bộ chọn nhóm khi đăng bài vẫn có chốt `USERS:view`. |
| `/workspace` | `GET /upload/list` | CMS:view | Phụ | Giới hạn bộ chọn/xóa theo quyền và phạm vi tệp của nghiệp vụ. Chấp nhận thiếu chức năng thư viện khi không được cấp quyền. | **Đã xử lý (`2a04bdb`)** — `RichTextEditor.tsx:108, 295, 340–350` |

### Rủi ro premium và ZNS đối chiếu với #83

Các trạng thái dưới đây mô tả cổng quyền và khả năng tải dữ liệu quan sát được trên frontend. Việc ghép hợp đồng API add-on cho môi trường lắp đặt vẫn được theo dõi ở mục *Lời gọi chưa ghép với inventory core*.

| Màn hình / luồng | Rủi ro | Trạng thái |
| --- | --- | --- |
| AI Dashboard | Phân tích cần USERS:view, tải riêng dữ liệu chủ động. | **Đã xử lý (`6cc87dc`)** — `AiDashboardPage.tsx:14, 20–44, 68–78` xét quyền trước khi gọi phân tích và xử lý từng kết quả tải. |
| Marketing | Một API tải thất bại có thể làm mất dữ liệu của các phần khác. | **Đã xử lý (`6cc87dc`)** — `MarketingPage.tsx:49–72` xử lý riêng kết quả chiến dịch, phân khúc và dashboard. |
| Marketing | Tạo, sửa, đổi trạng thái và xóa chiến dịch. | **Đã xử lý UI (`6cc87dc`)** — `MarketingPage.tsx:47, 77–121, 220–248` kiểm tra quyền tương ứng ở UI và handler. |
| Kênh social | Lỗi tải thống kê của một kênh ảnh hưởng danh sách kênh. | **Đã xử lý (`6cc87dc`)** — `SocialChannelsPage.tsx:30–50` tải thống kê riêng bằng Promise.allSettled. |
| Kênh social | Tạo, sửa và xóa kênh. | **Đã xử lý UI (`6cc87dc`)** — `SocialChannelsPage.tsx:28, 66–96, 189–215` kiểm tra quyền MARKETING tương ứng. |
| Đơn social | Đồng bộ đơn khi thiếu MARKETING:create. | **Đã xử lý UI (`6cc87dc`)** — `SocialOrdersPage.tsx:36, 65–71, 178–190`. |
| Thiết kế / In | Tải dashboard đơn thiết kế và danh sách đơn in. | **Đã xử lý (`6cc87dc`)** — `DesignDashboard.tsx:19–24, 61`; `PrintSheetManager.tsx:13–18, 34` kiểm tra PRODUCT:view hoặc PRODUCTION:view và xử lý 403. |
| Đơn thiết kế | Tạo, sửa, đổi trạng thái và xóa. | **Đã xử lý UI (`6cc87dc`)** — `DesignOrderList.tsx:19, 48–54, 98–104, 150`; `DesignOrderForm.tsx:19–20, 33–49, 168`; `DesignOrderDetail.tsx:36, 64–94, 157–177`. |
| Sản phẩm / Rập | Xem thiết kế in, sao chép thiết kế và mở trình sửa mẫu. | **Đã xử lý UI (`6cc87dc`)** — `ProductPatternTab.tsx:17, 42–76, 85–90, 313, 334, 384`. |
| Chatbot Inbox | Nhận, trả và trả lời hội thoại khi thiếu CHATBOT:update. | **Đã xử lý UI (`6cc87dc`)** — `ChatbotInboxPage.tsx:238–282, 671–691, 721–727`. |
| Chatbot Requests | Lưu yêu cầu khi thiếu CHATBOT:update. | **Đã xử lý UI (`6cc87dc`)** — `ChatbotRequestsPage.tsx:186–205, 418`. |
| Đơn hàng | Gửi ZNS xác nhận khi thiếu SALES:update. | **Đã xử lý UI (`6cc87dc`)** — `SalesOrderDetail.tsx:70–71, 1198–1207, 1256–1274`; `SendZnsModal.tsx:23–24, 45–58, 121–136`. |
| Giao hàng | Gửi ZNS thông báo giao hàng khi thiếu SALES:update. | **Đã xử lý UI (`6cc87dc`)** — `SalesDeliveries.tsx:101, 1408–1420, 2608–2625, 4006–4018`. |

### Giới hạn cần giữ

- Danh sách PO và kế hoạch trong lượt tải chính của Kho đã có cổng PURCHASE/PRODUCTION. Modal quét phiếu nhập có lời gọi PO riêng (đã gate theo `PURCHASE:view` tại `ScanReviewGoodsReceiptModal.tsx:48, 57–67, 203, 210` ở `2a04bdb`). Dashboard Sản xuất đã có cổng PURCHASE cho danh sách PO.
- Tổng quan đã có cổng USERS cho nhật ký và SALES cho leads. Kế toán vẫn có thể mở luồng chăm sóc lead theo quyền xem. Thao tác ghi cần SALES:create.
- Khi lựa chọn chỉ cần mã/tên, ưu tiên lookup. Giữ dữ liệu đầy đủ từ `GET /products` ở Nhập xuất kho vì UI tính tồn combo và booking.
- Các thay đổi quyền nhóm mẫu hoặc decorator cần Owner duyệt theo nghiệp vụ.

## Ma trận màn hình × API × nhóm mẫu

Menu được tính từ `App.tsx` và `hasPerm`. Các nhóm trong cột menu đáp ứng điều kiện quyền. Gói tính năng, add-on, đăng nhập và subscription vẫn có thể quyết định màn hình được mở. `/docs` chỉ hiện ở chế độ DEV. Các trang con và portal không có mục menu trực tiếp vẫn được rà. Đường dẫn trong bảng bỏ prefix `/api` và query. Dòng frontend là vị trí tham số URL, dòng backend theo inventory. Rà tĩnh lần theo import được dùng và component lazy, gồm cả tab/modal và API PATCH khi có. Các helper dùng chung có thể chứa nhánh gọi không được kích hoạt ở mọi màn hình.

### ActivatePage

Nguồn `frontend/src/pages/ActivatePage.tsx`. Không có mục menu trực tiếp trong App.

Chưa ghép route core: `POST /auth/activate`.

### ActivityLogPage

Nguồn `frontend/src/pages/ActivityLogPage.tsx`. Menu `/system/logs` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /system/logs` | `PERM USERS:view` | `CORE` | `pages/ActivityLogPage.tsx:22` | `src/system/system.controller.ts:63` |
| `GET /users` | `AUTH AUTH` | `CORE` | `pages/ActivityLogPage.tsx:34` | `src/users/users.controller.ts:37` |

### AddonUnavailablePage

Nguồn `frontend/src/pages/AddonUnavailablePage.tsx`. Không có mục menu trực tiếp trong App.

Không phát hiện lời gọi HTTP thuộc phạm vi rà trong trang hoặc các tệp phụ thuộc được lần theo.

### AiDashboardPage

Nguồn `frontend/src/pages/AiDashboardPage.tsx`. Menu `/ai-dashboard` · Quản trị.

Chưa ghép route core: `GET /ai/analytics`, `GET /ai/proactive`.

### AlertsPage

Nguồn `frontend/src/pages/AlertsPage.tsx`. Menu `/alerts` · Quản trị, Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /me/entitlements` | `AUTH AUTH` | `CORE` | `hooks/useEntitlements.ts:61`<br>`hooks/useEntitlements.ts:112` | `src/common/packages/me-entitlements.controller.ts:59` |

Chưa ghép route core: `GET /alerts`, `POST /alerts/~/acknowledge`, `POST /alerts/~/snooze`, `POST /ai/documents`, `GET /ai/documents/~`, `PATCH /ai/documents/~`, `POST /ai/documents/~/link`, `GET /ai/documents/by-ref`, `GET /ai/documents/~/file`.

### AnnouncementsPage

Nguồn `frontend/src/pages/AnnouncementsPage.tsx`. Menu `/announcements` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /announcements/:id` | `PERM USERS:delete` | `CORE` | `pages/AnnouncementsPage.tsx:130` | `src/announcements/announcements.controller.ts:50` |
| `GET /announcements` | `PERM USERS:view` | `CORE` | `pages/AnnouncementsPage.tsx:57` | `src/announcements/announcements.controller.ts:16` |
| `GET /users/groups` | `PERM USERS:view` | `CORE` | `pages/AnnouncementsPage.tsx:58` | `src/users/users.controller.ts:102` |
| `POST /announcements` | `PERM USERS:create` | `CORE` | `pages/AnnouncementsPage.tsx:117` | `src/announcements/announcements.controller.ts:35` |
| `PUT /announcements/:id` | `PERM USERS:update` | `CORE` | `pages/AnnouncementsPage.tsx:114`<br>`pages/AnnouncementsPage.tsx:140`<br>`pages/AnnouncementsPage.tsx:149` | `src/announcements/announcements.controller.ts:44` |

### BodDashboard

Nguồn `frontend/src/pages/BodDashboard.tsx`. Menu `/sales/bod` · Quản trị, Kinh doanh, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/BodDashboard.tsx:41` | `src/lookups/lookups.controller.ts:14` |
| `GET /sales/analytics` | `PERM SALES:view` | `SALES` | `pages/BodDashboard.tsx:34` | `src/sales/sales.controller.ts:63` |

### CategoriesPage

Nguồn `frontend/src/pages/CategoriesPage.tsx`. Menu `/categories` · Quản trị, Mua hàng, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /categories/:id` | `PERM PRODUCT:delete` | `CORE` | `pages/CategoriesPage.tsx:46` | `src/categories/categories.controller.ts:23` |
| `GET /categories` | `PERM PRODUCT:view` | `CORE` | `pages/CategoriesPage.tsx:17` | `src/categories/categories.controller.ts:13` |
| `POST /categories` | `PERM PRODUCT:create` | `CORE` | `pages/CategoriesPage.tsx:31` | `src/categories/categories.controller.ts:17` |
| `POST /categories/:id/sync-size` | `PERM PRODUCT:update` | `CORE` | `pages/CategoriesPage.tsx:39` | `src/categories/categories.controller.ts:19` |
| `PUT /categories/:id` | `PERM PRODUCT:update` | `CORE` | `pages/CategoriesPage.tsx:30` | `src/categories/categories.controller.ts:21` |

### ChatbotInboxPage

Nguồn `frontend/src/pages/chatbot/ChatbotInboxPage.tsx`. Menu `/chatbot/inbox` · Quản trị.

Chưa ghép route core: `GET /chatbot/admin/inbox/outbox`, `POST /chatbot/admin/inbox/outbox/run`, `GET /chatbot/admin/inbox/conversations`, `GET /chatbot/admin/inbox/conversations/~`, `POST /chatbot/admin/inbox/conversations/~/take`, `POST /chatbot/admin/inbox/conversations/~/release`, `POST /chatbot/admin/inbox/conversations/~/messages`.

### ChatbotRequestsPage

Nguồn `frontend/src/pages/chatbot/ChatbotRequestsPage.tsx`. Menu `/chatbot/requests` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /users` | `AUTH AUTH` | `CORE` | `pages/chatbot/ChatbotRequestsPage.tsx:117` | `src/users/users.controller.ts:37` |

Chưa ghép route core: `GET /chatbot/admin/inbox/requests`, `GET /chatbot/admin/inbox/requests/~`, `PUT /chatbot/admin/inbox/requests/~`.

### CombosPage

Nguồn `frontend/src/pages/CombosPage.tsx`. Menu `/combos` · Quản trị, Mua hàng, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /products/:id` | `PERM PRODUCT:delete` | `CORE` | `pages/CombosPage.tsx:247` | `src/products/products.controller.ts:160` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/CombosPage.tsx:116` | `src/products/products.controller.ts:59` |
| `GET /products/combo/:sku` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/CombosPage.tsx:20`<br>`pages/CombosPage.tsx:148` | `src/products/products.controller.ts:239` |
| `POST /products` | `PERM PRODUCT:create` | `CORE` | `pages/CombosPage.tsx:226` | `src/products/products.controller.ts:122` |
| `POST /products/:id/components` | `PERM PRODUCT:create` | `CORE` | `pages/CombosPage.tsx:235` | `src/products/products.controller.ts:274` |
| `PUT /products/:id` | `PERM PRODUCT:update` | `CORE` | `pages/CombosPage.tsx:229` | `src/products/products.controller.ts:141` |

### CrmPage

Nguồn `frontend/src/pages/CrmPage.tsx`. Menu `/sales` · Quản trị, Kinh doanh, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /customers/:id` | `PERM SALES:delete` | `CORE` | `pages/CrmPage.tsx:304` | `src/customers/customers.controller.ts:36` |
| `DELETE /finance/transactions/:id` | `PERM FINANCE:delete` | `FINANCE` | `components/sales/SalesPayments.tsx:166` | `src/finance/finance.controller.ts:35` |
| `DELETE /sales/:id` | `PERM SALES:delete` | `SALES` | `components/SalesOrderDetail.tsx:1133` | `src/sales/sales.controller.ts:352` |
| `DELETE /sales/:id/checklist/:itemId` | `PERM SALES:delete` | `SALES` | `components/SalesChecklistPanel.tsx:102` | `src/sales/sales.controller.ts:399` |
| `DELETE /sales/:id/vat-invoice/:ikey` | `PERM SALES:update \| FINANCE:update` | `SALES` | `components/SalesOrderDetail.tsx:334` | `src/sales/sales.controller.ts:218` |
| `DELETE /sales/delivery/:deliveryId` | `PERM SALES:delete` | `SALES` | `components/sales/SalesDeliveries.tsx:727` | `src/sales/sales.controller.ts:345` |
| `DELETE /sales/quote/:id` | `PERM SALES:delete` | `SALES` | `pages/CrmPage.tsx:405` | `src/sales/sales.controller.ts:316` |
| `DELETE /upload/files/:filename` | `PERM CMS:delete` | `CORE` | `components/common/AttachmentUpload.tsx:75` | `src/upload/upload.controller.ts:307` |
| `GET /customers` | `PERM SALES:view` | `CORE` | `pages/CrmPage.tsx:118` | `src/customers/customers.controller.ts:16` |
| `GET /customers/:id` | `PERM SALES:view` | `CORE` | `pages/CrmPage.tsx:360`<br>`components/SalesOrderDetail.tsx:839` | `src/customers/customers.controller.ts:34` |
| `GET /lookups/suppliers` | `AUTH AUTH` | `CORE` | `components/sales/SalesDeliveries.tsx:279` | `src/lookups/lookups.controller.ts:29` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/CrmPage.tsx:121`<br>`components/sales/SalesComments.tsx:99`<br>`components/QuickTaskModal.tsx:43` | `src/lookups/lookups.controller.ts:14` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/CrmPage.tsx:120` | `src/products/products.controller.ts:59` |
| `GET /products/combo/:sku` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `components/sales/SalesDeliveries.tsx:1044` | `src/products/products.controller.ts:239` |
| `GET /products/packing-specs` | `PERM PRODUCT:view` | `CORE` | `components/sales/SalesDeliveries.tsx:312` | `src/products/products.controller.ts:27` |
| `GET /public/proxy-image` | `AUTH AUTH` | `core` | `components/SalesOrderDetail.tsx:456` | `src/public/public.controller.ts:282` |
| `GET /sales` | `PERM SALES:view` | `SALES` | `pages/CrmPage.tsx:119`<br>`components/SalesOrderDetail.tsx:685`<br>`components/SalesOrderDetail.tsx:817`<br>`components/SalesOrderDetail.tsx:884` | `src/sales/sales.controller.ts:278` |
| `GET /sales/:code/payment-history` | `PERM SALES:view` | `SALES` | `components/sales/SalesPayments.tsx:40` | `src/sales/sales.controller.ts:185` |
| `GET /sales/:id/activities` | `PERM SALES:view` | `SALES` | `components/sales/SalesActivityLogsTab.tsx:25` | `src/sales/sales.controller.ts:163` |
| `GET /sales/:id/checklist` | `PERM SALES:view` | `SALES` | `components/SalesChecklistPanel.tsx:57` | `src/sales/sales.controller.ts:371` |
| `GET /sales/:id/comments` | `PERM SALES:view` | `SALES` | `components/sales/SalesComments.tsx:89` | `src/sales/sales.controller.ts:135` |
| `GET /sales/:id/deliveries` | `PERM SALES:view` | `SALES` | `components/sales/SalesDeliveries.tsx:272` | `src/sales/sales.controller.ts:169` |
| `GET /sales/:id/easyinvoice-pdf` | `PERM SALES:view` | `SALES` | `components/SalesOrderDetail.tsx:274` | `src/sales/sales.controller.ts:225` |
| `GET /sales/:id/revisions` | `PERM SALES:view` | `SALES` | `components/SalesOrderDetail.tsx:616` | `src/sales/sales.controller.ts:341` |
| `GET /sales/:id/vat-invoice-status` | `PERM SALES:view` | `SALES` | `components/SalesOrderDetail.tsx:251` | `src/sales/sales.controller.ts:197` |
| `GET /sales/:idOrCode` | `PERM SALES:view` | `SALES` | `pages/CrmPage.tsx:183`<br>`pages/CrmPage.tsx:418`<br>`pages/CrmPage.tsx:450`<br>`pages/CrmPage.tsx:901`<br>`components/SalesOrderDetail.tsx:903`<br>`components/SalesOrderDetail.tsx:917` | `src/sales/sales.controller.ts:285` |
| `GET /shipping/config` | `PERM SYSTEM:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:195` | `src/shipping/shipping.controller.ts:233` |
| `GET /shipping/delivery/:deliveryId/tracking` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:531` | `src/shipping/shipping.controller.ts:294` |
| `GET /shipping/ghtk/pick-addresses` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:300` | `src/shipping/shipping.controller.ts:267` |
| `GET /shipping/lalamove/config` | `PERM SYSTEM:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:743` | `src/shipping/shipping.controller.ts:369` |
| `GET /system/company` | `PUBLIC -` | `CORE` | `components/sales/SalesPayments.tsx:50`<br>`components/sales/SalesDeliveries.tsx:1019` | `src/system/system.controller.ts:32` |
| `GET /system/config/:key` | `PUBLIC -` | `CORE` | `components/SalesOrderDetail.tsx:692`<br>`components/SalesOrderDetail.tsx:722`<br>`components/SalesOrderDetail.tsx:723`<br>`components/SalesOrderDetail.tsx:724`<br>`components/SalesOrderDetail.tsx:748`<br>`components/sales/SalesDeliveries.tsx:1020`<br>`components/sales/ImageLinkCell.tsx:21` | `src/system/system.controller.ts:97` |
| `GET /system/seller-info` | `AUTH AUTH` | `CORE` | `components/sales/ContractBuilderModal.tsx:90` | `src/system/system.controller.ts:44` |
| `GET /system/templates` | `PERM SYSTEM:view \| SALES:view` | `CORE` | `components/SalesOrderDetail.tsx:607` | `src/system/system.controller.ts:111` |
| `POST /customers` | `PERM SALES:create` | `CORE` | `pages/CrmPage.tsx:338` | `src/customers/customers.controller.ts:15` |
| `POST /customers/:id/credits` | `PERM SALES:create` | `CORE` | `components/sales/SalesPayments.tsx:111` | `src/customers/customers.controller.ts:91` |
| `POST /customers/:id/follow` | `PERM SALES:create` | `CORE` | `pages/CrmPage.tsx:332`<br>`pages/CrmPage.tsx:347`<br>`pages/CrmPage.tsx:358` | `src/customers/customers.controller.ts:53` |
| `POST /finance/payment` | `PERM FINANCE:create` | `FINANCE` | `components/sales/SalesPayments.tsx:96` | `src/finance/finance.controller.ts:89` |
| `POST /finance/transactions` | `PERM FINANCE:create` | `FINANCE` | `components/sales/SalesPayments.tsx:123` | `src/finance/finance.controller.ts:33` |
| `POST /projects/from-so/:soId` | `PERM PROJECTS:create` | `PROJECTS` | `components/SalesOrderDetail.tsx:1095` | `src/projects/projects.controller.ts:72` |
| `POST /sales` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1035` | `src/sales/sales.controller.ts:273` |
| `POST /sales/:id/approve-samples` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1055` | `src/sales/sales.controller.ts:322` |
| `POST /sales/:id/book-items` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1109`<br>`components/sales/SalesDeliveries.tsx:1141` | `src/sales/sales.controller.ts:360` |
| `POST /sales/:id/cancel` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1067` | `src/sales/sales.controller.ts:330` |
| `POST /sales/:id/checklist/add` | `PERM SALES:view` | `SALES` | `components/SalesChecklistPanel.tsx:87` | `src/sales/sales.controller.ts:387` |
| `POST /sales/:id/checklist/sync` | `PERM SALES:view` | `SALES` | `components/SalesChecklistPanel.tsx:113` | `src/sales/sales.controller.ts:405` |
| `POST /sales/:id/checklist/toggle/:itemId` | `PERM SALES:view` | `SALES` | `components/SalesChecklistPanel.tsx:74` | `src/sales/sales.controller.ts:381` |
| `POST /sales/:id/comment` | `PERM SALES:create` | `SALES` | `components/sales/SalesComments.tsx:148` | `src/sales/sales.controller.ts:139` |
| `POST /sales/:id/convert` | `PERM SALES:create` | `SALES` | `pages/CrmPage.tsx:383` | `src/sales/sales.controller.ts:301` |
| `POST /sales/:id/delivery` | `PERM SALES:create` | `SALES` | `components/sales/SalesDeliveries.tsx:1770` | `src/sales/sales.controller.ts:173` |
| `POST /sales/:id/issue-vat-invoice` | `PERM SALES:update \| FINANCE:update` | `SALES` | `components/SalesOrderDetail.tsx:219` | `src/sales/sales.controller.ts:190` |
| `POST /sales/:id/revision` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1081`<br>`components/sales/ContractBuilderModal.tsx:522` | `src/sales/sales.controller.ts:335` |
| `POST /sales/:id/vat-invoice-email` | `PERM SALES:update \| FINANCE:update` | `SALES` | `components/SalesOrderDetail.tsx:306` | `src/sales/sales.controller.ts:211` |
| `POST /sales/comment/:id/toggle` | `PERM SALES:create` | `SALES` | `components/sales/SalesComments.tsx:170` | `src/sales/sales.controller.ts:151` |
| `POST /shipping/config` | `PERM SYSTEM:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:253` | `src/shipping/shipping.controller.ts:249` |
| `POST /shipping/delivery/:deliveryId/cancel-ghtk` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:549` | `src/shipping/shipping.controller.ts:288` |
| `POST /shipping/delivery/:deliveryId/cancel-lalamove` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:967` | `src/shipping/shipping.controller.ts:503` |
| `POST /shipping/delivery/:deliveryId/lalamove-priority-fee` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:987` | `src/shipping/shipping.controller.ts:494` |
| `POST /shipping/delivery/:deliveryId/push-ghtk` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:602`<br>`components/sales/SalesDeliveries.tsx:1801` | `src/shipping/shipping.controller.ts:279` |
| `POST /shipping/delivery/:deliveryId/push-lalamove` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:927`<br>`components/sales/SalesDeliveries.tsx:1838` | `src/shipping/shipping.controller.ts:427` |
| `POST /shipping/delivery/:deliveryId/sync-lalamove` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:909` | `src/shipping/shipping.controller.ts:436` |
| `POST /shipping/ghtk/estimate-fee` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:473` | `src/shipping/shipping.controller.ts:273` |
| `POST /shipping/ghtk/parse-address` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:394` | `src/shipping/shipping.controller.ts:261` |
| `POST /shipping/lalamove/estimate-fee` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:872` | `src/shipping/shipping.controller.ts:421` |
| `POST /shipping/lalamove/geocode` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:815`<br>`components/sales/SalesDeliveries.tsx:841` | `src/shipping/shipping.controller.ts:409` |
| `POST /shipping/lalamove/quotation` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:760` | `src/shipping/shipping.controller.ts:415` |
| `POST /shipping/test-connection` | `PERM SYSTEM:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:222` | `src/shipping/shipping.controller.ts:255` |
| `POST /tasks` | `AUTH AUTH` | `CORE` | `components/QuickTaskModal.tsx:48` | `src/tasks/tasks.controller.ts:42` |
| `POST /upload/file` | `AUTH AUTH` | `CORE` | `components/common/AttachmentUpload.tsx:51` | `src/upload/upload.controller.ts:206` |
| `POST /upload/image` | `AUTH AUTH` | `CORE` | `components/sales/SalesComments.tsx:237` | `src/upload/upload.controller.ts:136` |
| `PUT /customers/:id` | `PERM SALES:update` | `CORE` | `pages/CrmPage.tsx:330`<br>`pages/CrmPage.tsx:343`<br>`pages/CrmPage.tsx:368` | `src/customers/customers.controller.ts:35` |
| `PUT /finance/transactions/:id` | `PERM FINANCE:update` | `FINANCE` | `components/sales/SalesPayments.tsx:86`<br>`components/sales/SalesPayments.tsx:155`<br>`components/sales/SalesPayments.tsx:221` | `src/finance/finance.controller.ts:34` |
| `PUT /sales/:id` | `PERM SALES:update` | `SALES` | `components/SalesOrderDetail.tsx:1032`<br>`components/SalesOrderDetail.tsx:1047`<br>`components/sales/SampleImagesTab.tsx:86`<br>`components/sales/ContractBuilderModal.tsx:514` | `src/sales/sales.controller.ts:293` |
| `PUT /sales/comment/:id` | `PERM SALES:update` | `SALES` | `components/sales/SalesComments.tsx:141` | `src/sales/sales.controller.ts:145` |
| `PUT /sales/delivery/:deliveryId` | `PERM SALES:update` | `SALES` | `components/sales/SalesDeliveries.tsx:1420`<br>`components/sales/SalesDeliveries.tsx:1726`<br>`components/sales/SalesDeliveries.tsx:1767`<br>`components/sales/SalesDeliveries.tsx:2422` | `src/sales/sales.controller.ts:177` |

Chưa ghép route core: `GET /zns/orders/~/latest-log`, `POST /zns/deliveries/~/send-notice`, `POST /sales/delivery/~/email`, `POST /zns/orders/~/send-confirmation`.

### CustomersPage

Nguồn `frontend/src/pages/CustomersPage.tsx`. Menu `/customers` · Quản trị, Kinh doanh, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /customers/:id` | `PERM SALES:delete` | `CORE` | `pages/CustomersPage.tsx:136` | `src/customers/customers.controller.ts:36` |
| `GET /customers` | `PERM SALES:view` | `CORE` | `pages/CustomersPage.tsx:63` | `src/customers/customers.controller.ts:16` |
| `GET /customers/:id` | `PERM SALES:view` | `CORE` | `components/crm/CustomerEmailModal.tsx:48` | `src/customers/customers.controller.ts:34` |
| `GET /customers/:id/comments` | `PERM SALES:view` | `CORE` | `components/crm/LeadCarePanel.tsx:26` | `src/customers/customers.controller.ts:72` |
| `GET /customers/:id/orders` | `PERM SALES:view` | `CORE` | `pages/CustomersPage.tsx:78` | `src/customers/customers.controller.ts:59` |
| `GET /customers/:id/portrait-360` | `PERM SALES:view` | `CORE` | `components/crm/CustomerPortrait360Tab.tsx:77` | `src/customers/customers.controller.ts:98` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/CustomersPage.tsx:64` | `src/lookups/lookups.controller.ts:14` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `components/crm/LeadCarePanel.tsx:36` | `src/products/products.controller.ts:59` |
| `GET /upload/list` | `PERM CMS:view` | `CORE` | `components/common/RichTextEditor.tsx:290` | `src/upload/upload.controller.ts:26` |
| `POST /customers` | `PERM SALES:create` | `CORE` | `pages/CustomersPage.tsx:124` | `src/customers/customers.controller.ts:15` |
| `POST /customers/:id/comment` | `PERM SALES:create` | `CORE` | `components/crm/LeadCarePanel.tsx:51` | `src/customers/customers.controller.ts:78` |
| `POST /customers/:id/impersonate` | `PERM SALES:view` | `CORE` | `pages/CustomersPage.tsx:142` | `src/customers/customers.controller.ts:45` |
| `PUT /customers/:id` | `PERM SALES:update` | `CORE` | `pages/CustomersPage.tsx:121` | `src/customers/customers.controller.ts:35` |
| `PUT /customers/:id/portrait-notes` | `PERM SALES:update` | `CORE` | `components/crm/CustomerPortrait360Tab.tsx:97` | `src/customers/customers.controller.ts:104` |

Chưa ghép route core: `POST /ai/suggest-reply`, `POST /ai/customer-360-summary`.

### DashboardPage

Nguồn `frontend/src/pages/DashboardPage.tsx`. Menu `/` · Quản trị, Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /customers` | `PERM SALES:view` | `CORE` | `pages/DashboardPage.tsx:106`<br>`components/crm/LeadCareModal.tsx:38` | `src/customers/customers.controller.ts:16` |
| `GET /customers/:id/comments` | `PERM SALES:view` | `CORE` | `components/crm/LeadCarePanel.tsx:26` | `src/customers/customers.controller.ts:72` |
| `GET /me/entitlements` | `AUTH AUTH` | `CORE` | `hooks/useEntitlements.ts:61`<br>`hooks/useEntitlements.ts:112` | `src/common/packages/me-entitlements.controller.ts:59` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `components/crm/LeadCarePanel.tsx:36` | `src/products/products.controller.ts:59` |
| `GET /system/dashboard/stats` | `PERM DASHBOARD:view` | `CORE` | `pages/DashboardPage.tsx:51` | `src/system/dashboard.controller.ts:21` |
| `GET /system/logs` | `PERM USERS:view` | `CORE` | `pages/DashboardPage.tsx:65` | `src/system/system.controller.ts:63` |
| `GET /tasks` | `AUTH AUTH` | `CORE` | `pages/DashboardPage.tsx:86` | `src/tasks/tasks.controller.ts:24` |
| `POST /customers/:id/comment` | `PERM SALES:create` | `CORE` | `components/crm/LeadCarePanel.tsx:51` | `src/customers/customers.controller.ts:78` |

Chưa ghép route core: `POST /ai/suggest-reply`, `GET /alerts/summary`.

### DeliveriesManagementPage

Nguồn `frontend/src/pages/DeliveriesManagementPage.tsx`. Menu `/inventory/deliveries` · Quản trị, Kho, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /shipping/deliveries` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `pages/DeliveriesManagementPage.tsx:172` | `src/shipping/shipping.controller.ts:35` |
| `GET /shipping/delivery/:deliveryId/lalamove-order/:orderId` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `pages/DeliveriesManagementPage.tsx:249` | `src/shipping/shipping.controller.ts:476` |
| `GET /shipping/delivery/:deliveryId/tracking` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `pages/DeliveriesManagementPage.tsx:220` | `src/shipping/shipping.controller.ts:294` |
| `POST /shipping/delivery/:deliveryId/create-expense` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `pages/DeliveriesManagementPage.tsx:140` | `src/shipping/shipping.controller.ts:467` |
| `POST /shipping/delivery/:deliveryId/sync-carrier` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `pages/DeliveriesManagementPage.tsx:265` | `src/shipping/shipping.controller.ts:442` |

### DesignManagementPage

Nguồn `frontend/src/pages/DesignManagementPage.tsx`. Menu `/designs` · Quản trị, Mua hàng, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /purchasing` | `PERM PURCHASE:view` | `INVENTORY` | `components/production/UnifiedDesignWorkflow.tsx:514` | `src/purchasing/purchasing.controller.ts:22` |
| `POST /upload/image` | `AUTH AUTH` | `CORE` | `components/production/UnifiedDesignWorkflow.tsx:539`<br>`components/designs/DesignOrderDetail.tsx:72` | `src/upload/upload.controller.ts:136` |
| `PUT /purchasing/:id` | `PERM PURCHASE:update` | `INVENTORY` | `components/production/UnifiedDesignWorkflow.tsx:419` | `src/purchasing/purchasing.controller.ts:49` |

Chưa ghép route core: `GET /designs/print-designs`, `PUT /designs/print-designs/~`, `POST /designs/print-designs`, `GET /designs/orders/~`, `GET /designs/orders`, `DELETE /designs/orders/~`, `PUT /designs/orders/~`, `POST /designs/orders`, `PUT /designs/orders/~/status`.

### DiscussionDetailPage

Nguồn `frontend/src/pages/DiscussionDetailPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /discussions/:id` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionDetailPage.tsx:128` | `src/discussions/discussions.controller.ts:68` |
| `DELETE /discussions/comments/:commentId` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionDetailPage.tsx:170` | `src/discussions/discussions.controller.ts:93` |
| `GET /discussions/:id` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionDetailPage.tsx:51` | `src/discussions/discussions.controller.ts:50` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/DiscussionDetailPage.tsx:43` | `src/lookups/lookups.controller.ts:14` |
| `GET /upload/list` | `PERM CMS:view` | `CORE` | `components/common/RichTextEditor.tsx:290` | `src/upload/upload.controller.ts:26` |
| `POST /discussions/:id/comments` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionDetailPage.tsx:73` | `src/discussions/discussions.controller.ts:81` |
| `PUT /discussions/:id` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionDetailPage.tsx:107` | `src/discussions/discussions.controller.ts:62` |
| `PUT /discussions/:id/pin` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionDetailPage.tsx:89` | `src/discussions/discussions.controller.ts:74` |
| `PUT /discussions/comments/:commentId` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionDetailPage.tsx:149` | `src/discussions/discussions.controller.ts:87` |

### DiscussionsPage

Nguồn `frontend/src/pages/DiscussionsPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /discussions` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionsPage.tsx:71` | `src/discussions/discussions.controller.ts:33` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/DiscussionsPage.tsx:46` | `src/lookups/lookups.controller.ts:14` |
| `GET /upload/list` | `PERM CMS:view` | `CORE` | `components/common/RichTextEditor.tsx:290` | `src/upload/upload.controller.ts:26` |
| `GET /users/groups` | `PERM USERS:view` | `CORE` | `pages/DiscussionsPage.tsx:45` | `src/users/users.controller.ts:102` |
| `POST /discussions` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionsPage.tsx:111` | `src/discussions/discussions.controller.ts:56` |

### DocsPage

Nguồn `frontend/src/pages/DocsPage.tsx`. Menu `/docs` · Quản trị, Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự.

Không phát hiện lời gọi HTTP thuộc phạm vi rà trong trang hoặc các tệp phụ thuộc được lần theo.

### FinancePage

Nguồn `frontend/src/pages/FinancePage.tsx`. Menu `/finance` · Quản trị, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /finance/categories/:id` | `PERM FINANCE:delete` | `FINANCE` | `pages/FinancePage.tsx:340` | `src/finance/finance.controller.ts:21` |
| `DELETE /finance/transactions/:id` | `PERM FINANCE:delete` | `FINANCE` | `pages/FinancePage.tsx:340` | `src/finance/finance.controller.ts:35` |
| `GET /finance/cash-flow/alerts` | `PERM FINANCE:view` | `FINANCE` | `components/finance/CashFlowDashboard.tsx:76` | `src/finance/cash-flow.controller.ts:61` |
| `GET /finance/cash-flow/chart` | `PERM FINANCE:view` | `FINANCE` | `components/finance/CashFlowDashboard.tsx:73` | `src/finance/cash-flow.controller.ts:30` |
| `GET /finance/cash-flow/payables` | `PERM FINANCE:view` | `FINANCE` | `components/finance/CashFlowDashboard.tsx:75` | `src/finance/cash-flow.controller.ts:51` |
| `GET /finance/cash-flow/receivables` | `PERM FINANCE:view` | `FINANCE` | `components/finance/CashFlowDashboard.tsx:74` | `src/finance/cash-flow.controller.ts:41` |
| `GET /finance/cash-flow/summary` | `PERM FINANCE:view` | `FINANCE` | `components/finance/CashFlowDashboard.tsx:72` | `src/finance/cash-flow.controller.ts:20` |
| `GET /finance/categories` | `PERM FINANCE:view` | `FINANCE` | `pages/FinancePage.tsx:124` | `src/finance/finance.controller.ts:18` |
| `GET /finance/report` | `PERM FINANCE:view` | `FINANCE` | `pages/FinancePage.tsx:148` | `src/finance/finance.controller.ts:67` |
| `GET /finance/so-profit` | `PERM FINANCE:view` | `FINANCE` | `pages/FinancePage.tsx:157` | `src/finance/finance.controller.ts:73` |
| `GET /finance/summary` | `PERM FINANCE:view` | `FINANCE` | `pages/FinancePage.tsx:125` | `src/finance/finance.controller.ts:17` |
| `GET /finance/transactions` | `PERM FINANCE:view` | `FINANCE` | `pages/FinancePage.tsx:123` | `src/finance/finance.controller.ts:23` |
| `GET /lookups/customers` | `AUTH AUTH` | `CORE` | `pages/FinancePage.tsx:126` | `src/lookups/lookups.controller.ts:24` |
| `GET /lookups/project-tasks` | `AUTH AUTH` | `CORE` | `pages/FinancePage.tsx:85` | `src/lookups/lookups.controller.ts:63` |
| `GET /lookups/projects` | `AUTH AUTH` | `CORE` | `pages/FinancePage.tsx:128` | `src/lookups/lookups.controller.ts:58` |
| `GET /lookups/suppliers` | `AUTH AUTH` | `CORE` | `pages/FinancePage.tsx:127` | `src/lookups/lookups.controller.ts:29` |
| `GET /me/entitlements` | `AUTH AUTH` | `CORE` | `hooks/useEntitlements.ts:61`<br>`hooks/useEntitlements.ts:112` | `src/common/packages/me-entitlements.controller.ts:59` |
| `GET /sales` | `PERM SALES:view` | `SALES` | `pages/FinancePage.tsx:129` | `src/sales/sales.controller.ts:278` |
| `POST /finance/categories` | `PERM FINANCE:create` | `FINANCE` | `pages/FinancePage.tsx:262` | `src/finance/finance.controller.ts:19` |
| `POST /finance/transactions` | `PERM FINANCE:create` | `FINANCE` | `pages/FinancePage.tsx:201`<br>`components/documents/ScanReviewExpenseModal.tsx:99` | `src/finance/finance.controller.ts:33` |
| `PUT /finance/categories/:id` | `PERM FINANCE:update` | `FINANCE` | `pages/FinancePage.tsx:257` | `src/finance/finance.controller.ts:20` |
| `PUT /finance/transactions/:id` | `PERM FINANCE:update` | `FINANCE` | `pages/FinancePage.tsx:198`<br>`pages/FinancePage.tsx:292` | `src/finance/finance.controller.ts:34` |
| `PUT /finance/transactions/:id/approve` | `PERM FINANCE:update` | `FINANCE` | `pages/FinancePage.tsx:314` | `src/finance/finance.controller.ts:37` |

Chưa ghép route core: `POST /ai/documents`, `GET /ai/documents/~`, `PATCH /ai/documents/~`, `POST /ai/documents/~/link`, `GET /ai/documents/by-ref`, `GET /ai/documents/~/file`.

### HelpPage

Nguồn `frontend/src/pages/HelpPage.tsx`. Menu `/help` · Quản trị, Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /me/entitlements` | `AUTH AUTH` | `CORE` | `hooks/useEntitlements.ts:61`<br>`hooks/useEntitlements.ts:112` | `src/common/packages/me-entitlements.controller.ts:59` |
| `POST /help/feedback` | `AUTH AUTH` | `CORE` | `utils/helpFeedback.ts:46` | `src/help/help.controller.ts:39` |

### HRPage

Nguồn `frontend/src/pages/HRPage.tsx`. Menu `/hr` · Quản trị, Nhân sự.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /hr/assets/:id` | `PERM HR:delete` | `HR` | `components/hr/AssetsTab.tsx:52` | `src/hr/hr.controller.ts:234` |
| `DELETE /hr/attendances/:id` | `PERM HR:delete` | `HR` | `components/hr/AttendanceTab.tsx:88` | `src/hr/hr.controller.ts:133` |
| `DELETE /hr/employees/:id` | `PERM HR:delete` | `HR` | `components/hr/EmployeesTab.tsx:73` | `src/hr/hr.controller.ts:82` |
| `DELETE /hr/leaves/:id` | `PERM HR:delete` | `HR` | `components/hr/LeaveTab.tsx:88` | `src/hr/hr.controller.ts:166` |
| `DELETE /hr/payslips/:id` | `PERM HR:delete` | `HR` | `components/hr/PayslipTab.tsx:122` | `src/hr/hr.controller.ts:271` |
| `DELETE /hr/recruitment/jobs/:id` | `PERM HR:delete` | `HR` | `components/hr/RecruitmentTab.tsx:99` | `src/hr/hr.controller.ts:330` |
| `DELETE /hr/review-campaigns/:id` | `PERM HR:delete` | `HR` | `components/hr/Review360Tab.tsx:107` | `src/hr/hr.controller.ts:505` |
| `DELETE /hr/review-questions/:id` | `PERM HR:delete` | `HR` | `components/hr/Review360Tab.tsx:65` | `src/hr/hr.controller.ts:476` |
| `DELETE /hr/shifts/:id` | `PERM HR:delete` | `HR` | `components/hr/ShiftsTab.tsx:44` | `src/hr/hr.controller.ts:39` |
| `GET /hr/assets` | `PERM HR:view` | `HR` | `pages/HRPage.tsx:88` | `src/hr/hr.controller.ts:213` |
| `GET /hr/attendances` | `PERM HR:view` | `HR` | `pages/HRPage.tsx:74`<br>`components/hr/PayslipTab.tsx:82` | `src/hr/hr.controller.ts:90` |
| `GET /hr/balance/:employeeId` | `PERM HR:view` | `HR` | `components/hr/EmployeesTab.tsx:31`<br>`components/hr/LeaveTab.tsx:35` | `src/hr/hr.controller.ts:201` |
| `GET /hr/employees` | `PERM HR:view` | `HR` | `pages/HRPage.tsx:53` | `src/hr/hr.controller.ts:47` |
| `GET /hr/leaves` | `PERM HR:view` | `HR` | `pages/HRPage.tsx:81` | `src/hr/hr.controller.ts:141` |
| `GET /hr/payslips` | `PERM HR:view` | `HR` | `pages/HRPage.tsx:95` | `src/hr/hr.controller.ts:242` |
| `GET /hr/recruitment/assessments/:candidateId` | `PERM HR:view` | `HR` | `components/hr/RecruitmentTab.tsx:200` | `src/hr/hr.controller.ts:389` |
| `GET /hr/recruitment/candidates` | `PERM HR:view` | `HR` | `components/hr/RecruitmentTab.tsx:58` | `src/hr/hr.controller.ts:347` |
| `GET /hr/recruitment/interviews` | `PERM HR:view` | `HR` | `components/hr/RecruitmentTab.tsx:69` | `src/hr/hr.controller.ts:425` |
| `GET /hr/recruitment/jobs` | `PERM HR:view` | `HR` | `components/hr/RecruitmentTab.tsx:47` | `src/hr/hr.controller.ts:309` |
| `GET /hr/review-campaigns` | `PERM HR:view` | `HR` | `components/hr/Review360Tab.tsx:74` | `src/hr/hr.controller.ts:484` |
| `GET /hr/review-questions` | `PERM HR:view` | `HR` | `components/hr/Review360Tab.tsx:42` | `src/hr/hr.controller.ts:455` |
| `GET /hr/shifts` | `PERM HR:view` | `HR` | `pages/HRPage.tsx:67` | `src/hr/hr.controller.ts:18` |
| `GET /hr/trainings` | `PERM HR:view` | `HR` | `pages/HRPage.tsx:102` | `src/hr/hr.controller.ts:279` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/HRPage.tsx:60` | `src/lookups/lookups.controller.ts:14` |
| `GET /upload/list` | `PERM CMS:view` | `CORE` | `components/common/RichTextEditor.tsx:290` | `src/upload/upload.controller.ts:26` |
| `POST /finance/transactions` | `PERM FINANCE:create` | `FINANCE` | `components/hr/PayslipTab.tsx:131` | `src/finance/finance.controller.ts:33` |
| `POST /hr/assets` | `PERM HR:create` | `HR` | `components/hr/AssetsTab.tsx:30` | `src/hr/hr.controller.ts:220` |
| `POST /hr/attendances` | `PERM HR:create` | `HR` | `components/hr/AttendanceTab.tsx:64` | `src/hr/hr.controller.ts:119` |
| `POST /hr/check-in` | `PERM HR:create` | `HR` | `components/hr/AttendanceTab.tsx:24` | `src/hr/hr.controller.ts:105` |
| `POST /hr/check-out` | `PERM HR:create` | `HR` | `components/hr/AttendanceTab.tsx:32` | `src/hr/hr.controller.ts:112` |
| `POST /hr/employees` | `PERM HR:create` | `HR` | `components/hr/EmployeesTab.tsx:51` | `src/hr/hr.controller.ts:68` |
| `POST /hr/entitlements` | `PERM HR:create` | `HR` | `components/hr/LeaveTab.tsx:42` | `src/hr/hr.controller.ts:187` |
| `POST /hr/leaves` | `PERM HR:create` | `HR` | `components/hr/LeaveTab.tsx:68` | `src/hr/hr.controller.ts:148` |
| `POST /hr/payslips` | `PERM HR:create` | `HR` | `components/hr/PayslipTab.tsx:101` | `src/hr/hr.controller.ts:257` |
| `POST /hr/recruitment/assessments/:id/approve-interview` | `PERM HR:update` | `HR` | `components/hr/RecruitmentTab.tsx:210` | `src/hr/hr.controller.ts:403` |
| `POST /hr/recruitment/assessments/:id/reject` | `PERM HR:update` | `HR` | `components/hr/RecruitmentTab.tsx:223` | `src/hr/hr.controller.ts:414` |
| `POST /hr/recruitment/candidates/:id/generate-questions` | `PERM HR:update` | `HR` | `components/hr/RecruitmentTab.tsx:178` | `src/hr/hr.controller.ts:382` |
| `POST /hr/recruitment/candidates/:id/send-assessment` | `PERM HR:update` | `HR` | `components/hr/RecruitmentTab.tsx:122` | `src/hr/hr.controller.ts:375` |
| `POST /hr/recruitment/interviews` | `PERM HR:create` | `HR` | `components/hr/RecruitmentTab.tsx:145` | `src/hr/hr.controller.ts:432` |
| `POST /hr/recruitment/jobs` | `PERM HR:create` | `HR` | `components/hr/RecruitmentTab.tsx:84` | `src/hr/hr.controller.ts:316` |
| `POST /hr/recruitment/jobs/parse-requirements` | `PERM HR:create` | `HR` | `components/hr/RecruitmentTab.tsx:164` | `src/hr/hr.controller.ts:337` |
| `POST /hr/review-campaigns` | `PERM HR:create` | `HR` | `components/hr/Review360Tab.tsx:95` | `src/hr/hr.controller.ts:491` |
| `POST /hr/review-questions` | `PERM HR:create` | `HR` | `components/hr/Review360Tab.tsx:53` | `src/hr/hr.controller.ts:462` |
| `POST /hr/shifts` | `PERM HR:create` | `HR` | `components/hr/ShiftsTab.tsx:26` | `src/hr/hr.controller.ts:25` |
| `POST /hr/trainings` | `PERM HR:create` | `HR` | `components/hr/TrainingTab.tsx:31` | `src/hr/hr.controller.ts:286` |
| `PUT /hr/assets/:id` | `PERM HR:update` | `HR` | `components/hr/AssetsTab.tsx:27` | `src/hr/hr.controller.ts:227` |
| `PUT /hr/attendances/:id` | `PERM HR:update` | `HR` | `components/hr/AttendanceTab.tsx:61` | `src/hr/hr.controller.ts:126` |
| `PUT /hr/employees/:id` | `PERM HR:update` | `HR` | `components/hr/EmployeesTab.tsx:48` | `src/hr/hr.controller.ts:75` |
| `PUT /hr/leaves/:id/approve` | `PERM HR:update` | `HR` | `components/hr/LeaveTab.tsx:80` | `src/hr/hr.controller.ts:155` |
| `PUT /hr/payslips/:id` | `PERM HR:update` | `HR` | `components/hr/PayslipTab.tsx:98`<br>`components/hr/PayslipTab.tsx:141` | `src/hr/hr.controller.ts:264` |
| `PUT /hr/recruitment/jobs/:id` | `PERM HR:update` | `HR` | `components/hr/RecruitmentTab.tsx:81` | `src/hr/hr.controller.ts:323` |
| `PUT /hr/review-campaigns/:id` | `PERM HR:update` | `HR` | `components/hr/Review360Tab.tsx:92`<br>`components/hr/Review360Tab.tsx:117` | `src/hr/hr.controller.ts:498` |
| `PUT /hr/review-questions/:id` | `PERM HR:update` | `HR` | `components/hr/Review360Tab.tsx:50` | `src/hr/hr.controller.ts:469` |
| `PUT /hr/shifts/:id` | `PERM HR:update` | `HR` | `components/hr/ShiftsTab.tsx:23` | `src/hr/hr.controller.ts:32` |
| `PUT /hr/trainings/:id` | `PERM HR:update` | `HR` | `components/hr/TrainingTab.tsx:28` | `src/hr/hr.controller.ts:293` |

### SampleInventoryPage

Nguồn `frontend/src/pages/inventory/SampleInventoryPage.tsx`. Menu `/inventory/samples` · Quản trị, Kho, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /inventory/samples/transactions/:id` | `PERM INVENTORY:delete` | `INVENTORY` | `pages/inventory/SampleInventoryPage.tsx:165` | `src/inventory/samples/inventory-samples.controller.ts:68` |
| `GET /customers` | `PERM SALES:view` | `CORE` | `pages/inventory/SampleInventoryPage.tsx:49` | `src/customers/customers.controller.ts:16` |
| `GET /inventory/samples/stocks` | `PERM INVENTORY:view` | `INVENTORY` | `pages/inventory/SampleInventoryPage.tsx:71` | `src/inventory/samples/inventory-samples.controller.ts:74` |
| `GET /inventory/samples/transactions` | `PERM INVENTORY:view` | `INVENTORY` | `pages/inventory/SampleInventoryPage.tsx:83` | `src/inventory/samples/inventory-samples.controller.ts:15` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/inventory/SampleInventoryPage.tsx:61` | `src/products/products.controller.ts:59` |
| `GET /sales` | `PERM SALES:view` | `SALES` | `pages/inventory/SampleInventoryPage.tsx:50` | `src/sales/sales.controller.ts:278` |
| `POST /inventory/samples/transactions` | `PERM INVENTORY:create` | `INVENTORY` | `pages/inventory/SampleInventoryPage.tsx:116` | `src/inventory/samples/inventory-samples.controller.ts:21` |
| `POST /inventory/samples/transactions/:id/confirm` | `PERM INVENTORY:create` | `INVENTORY` | `pages/inventory/SampleInventoryPage.tsx:155` | `src/inventory/samples/inventory-samples.controller.ts:62` |
| `PUT /inventory/samples/transactions/:id` | `PERM INVENTORY:update` | `INVENTORY` | `pages/inventory/SampleInventoryPage.tsx:113` | `src/inventory/samples/inventory-samples.controller.ts:39` |

### InventoryPage

Nguồn `frontend/src/pages/InventoryPage.tsx`. Menu `/inventory` · Quản trị, Kho, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /inventory/goods-issue/:id` | `PERM INVENTORY:delete` | `INVENTORY` | `pages/InventoryPage.tsx:1023` | `src/inventory/inventory.controller.ts:208` |
| `DELETE /inventory/goods-receipt/:id` | `PERM INVENTORY:delete` | `INVENTORY` | `pages/InventoryPage.tsx:301` | `src/inventory/inventory.controller.ts:97` |
| `DELETE /inventory/shipping-carriers/:id` | `PERM INVENTORY:delete` | `INVENTORY` | `pages/InventoryPage.tsx:593` | `src/inventory/inventory.controller.ts:145` |
| `GET /inventory/deliveries/completed` | `PERM INVENTORY:view` | `INVENTORY` | `pages/InventoryPage.tsx:121` | `src/inventory/inventory.controller.ts:110` |
| `GET /inventory/deliveries/pending` | `PERM INVENTORY:view` | `INVENTORY` | `pages/InventoryPage.tsx:120` | `src/inventory/inventory.controller.ts:104` |
| `GET /inventory/goods-issue` | `PERM INVENTORY:view` | `INVENTORY` | `pages/InventoryPage.tsx:123` | `src/inventory/inventory.controller.ts:181` |
| `GET /inventory/goods-receipt/pending` | `PERM INVENTORY:view` | `INVENTORY` | `pages/InventoryPage.tsx:119` | `src/inventory/inventory.controller.ts:82` |
| `GET /inventory/history` | `PERM INVENTORY:view` | `INVENTORY` | `pages/InventoryPage.tsx:118` | `src/inventory/inventory.controller.ts:18` |
| `GET /inventory/shipping-carriers` | `PERM INVENTORY:view` | `INVENTORY` | `pages/InventoryPage.tsx:122` | `src/inventory/inventory.controller.ts:127` |
| `GET /inventory/stocks` | `PERM INVENTORY:view` | `INVENTORY` | `pages/InventoryPage.tsx:117` | `src/inventory/inventory.controller.ts:24` |
| `GET /lookups/suppliers` | `AUTH AUTH` | `CORE` | `pages/InventoryPage.tsx:124` | `src/lookups/lookups.controller.ts:29` |
| `GET /materials` | `PERM INVENTORY:view \| PURCHASE:view` | `INVENTORY` | `pages/InventoryPage.tsx:116` | `src/materials/materials.controller.ts:17` |
| `GET /me/entitlements` | `AUTH AUTH` | `CORE` | `hooks/useEntitlements.ts:61`<br>`hooks/useEntitlements.ts:112` | `src/common/packages/me-entitlements.controller.ts:59` |
| `GET /planning` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/InventoryPage.tsx:126` | `src/planning/planning.controller.ts:33` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/InventoryPage.tsx:115` | `src/products/products.controller.ts:59` |
| `GET /purchasing` | `PERM PURCHASE:view` | `INVENTORY` | `pages/InventoryPage.tsx:125`<br>`components/documents/ScanReviewGoodsReceiptModal.tsx:56` | `src/purchasing/purchasing.controller.ts:22` |
| `POST /inventory/adjust` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:153` | `src/inventory/inventory.controller.ts:29` |
| `POST /inventory/convert-btp` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:247` | `src/inventory/inventory.controller.ts:66` |
| `POST /inventory/deliveries/:id/confirm` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:312` | `src/inventory/inventory.controller.ts:116` |
| `POST /inventory/goods-issue/:id/confirm` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:513` | `src/inventory/inventory.controller.ts:196` |
| `POST /inventory/goods-issue/:id/delivered` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:1006` | `src/inventory/inventory.controller.ts:202` |
| `POST /inventory/goods-receipt/:id/confirm` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:290` | `src/inventory/inventory.controller.ts:91` |
| `POST /inventory/goods-receipt/draft` | `PERM INVENTORY:create` | `INVENTORY` | `components/documents/ScanReviewGoodsReceiptModal.tsx:145` | `src/inventory/inventory.controller.ts:76` |
| `POST /inventory/reset` | `PERM INVENTORY:delete` | `INVENTORY` | `pages/InventoryPage.tsx:742` | `src/inventory/inventory.controller.ts:47` |
| `POST /inventory/shipping-carriers` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:581` | `src/inventory/inventory.controller.ts:133` |
| `POST /inventory/transfer` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:214` | `src/inventory/inventory.controller.ts:55` |
| `PUT /inventory/goods-issue/:id` | `PERM INVENTORY:create` | `INVENTORY` | `pages/InventoryPage.tsx:550` | `src/inventory/inventory.controller.ts:162` |
| `PUT /inventory/shipping-carriers/:id` | `PERM INVENTORY:update` | `INVENTORY` | `pages/InventoryPage.tsx:578` | `src/inventory/inventory.controller.ts:139` |

Chưa ghép route core: `POST /ai/documents`, `GET /ai/documents/~`, `PATCH /ai/documents/~`, `POST /ai/documents/~/link`, `GET /ai/documents/by-ref`, `GET /ai/documents/~/file`.

### LoginPage

Nguồn `frontend/src/pages/LoginPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /public/meta` | `PUBLIC -` | `core` | `hooks/useDemoMode.ts:23` | `src/public/public.controller.ts:36` |
| `POST /auth/login` | `PUBLIC -` | `CORE` | `pages/LoginPage.tsx:47` | `src/auth/auth.controller.ts:29` |

### ManufacturersPage

Nguồn `frontend/src/pages/ManufacturersPage.tsx`. Menu `/manufacturers` · Quản trị, Kho, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /suppliers/:id` | `PERM INVENTORY:delete \| PURCHASE:delete` | `CORE` | `pages/ManufacturersPage.tsx:88` | `src/suppliers/suppliers.controller.ts:50` |
| `GET /inventory/supplier-stocks/:supplierId` | `PERM INVENTORY:view` | `INVENTORY` | `pages/ManufacturersPage.tsx:117` | `src/inventory/inventory.controller.ts:225` |
| `GET /materials` | `PERM INVENTORY:view \| PURCHASE:view` | `INVENTORY` | `pages/ManufacturersPage.tsx:52` | `src/materials/materials.controller.ts:17` |
| `GET /processes` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/ManufacturersPage.tsx:61`<br>`pages/ManufacturersPage.tsx:64` | `src/processes/processes.controller.ts:12` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/ManufacturersPage.tsx:56` | `src/products/products.controller.ts:59` |
| `GET /suppliers` | `PERM INVENTORY:view \| PURCHASE:view` | `CORE` | `pages/ManufacturersPage.tsx:45` | `src/suppliers/suppliers.controller.ts:24` |
| `POST /processes/seed` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/ManufacturersPage.tsx:63` | `src/processes/processes.controller.ts:21` |
| `POST /suppliers` | `PERM INVENTORY:create \| PURCHASE:create` | `CORE` | `pages/ManufacturersPage.tsx:82` | `src/suppliers/suppliers.controller.ts:18` |
| `POST /suppliers/price` | `PERM INVENTORY:create \| PURCHASE:create` | `CORE` | `pages/ManufacturersPage.tsx:131` | `src/suppliers/suppliers.controller.ts:71` |
| `PUT /suppliers/:id` | `PERM INVENTORY:update \| PURCHASE:update` | `CORE` | `pages/ManufacturersPage.tsx:81` | `src/suppliers/suppliers.controller.ts:44` |

Chưa ghép route core: `GET /suppliers/~/prices`, `DELETE /suppliers/price/~`.

### MarketingPage

Nguồn `frontend/src/pages/MarketingPage.tsx`. Menu `/marketing` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /marketing/campaigns/:id` | `PERM MARKETING:delete` | `MARKETING` | `pages/MarketingPage.tsx:86` | `src/marketing/marketing.controller.ts:61` |
| `GET /marketing/campaigns` | `PERM MARKETING:view` | `MARKETING` | `pages/MarketingPage.tsx:51` | `src/marketing/marketing.controller.ts:25` |
| `GET /marketing/dashboard` | `PERM MARKETING:view` | `MARKETING` | `pages/MarketingPage.tsx:53` | `src/marketing/marketing.controller.ts:17` |
| `GET /marketing/segments` | `PERM MARKETING:view` | `MARKETING` | `pages/MarketingPage.tsx:52` | `src/marketing/marketing.controller.ts:70` |
| `POST /marketing/campaigns` | `PERM MARKETING:create` | `MARKETING` | `pages/MarketingPage.tsx:74` | `src/marketing/marketing.controller.ts:37` |
| `PUT /marketing/campaigns/:id` | `PERM MARKETING:update` | `MARKETING` | `pages/MarketingPage.tsx:71` | `src/marketing/marketing.controller.ts:43` |
| `PUT /marketing/campaigns/:id/status` | `PERM MARKETING:update` | `MARKETING` | `pages/MarketingPage.tsx:96` | `src/marketing/marketing.controller.ts:52` |

Chưa ghép route core: `GET /tiktok/inbox/conversations`, `GET /tiktok/inbox/stats`, `POST /tiktok/inbox/sync`, `POST /tiktok/inbox/conversations/~/sync`, `GET /tiktok/inbox/conversations/~/messages`, `POST /tiktok/inbox/conversations/~/reply`, `GET /tiktok/comments`, `GET /tiktok/comments/stats`, `GET /tiktok/auth/channels`, `POST /tiktok/comments/sync`, `POST /tiktok/comments/~/reply`.

### MaterialsPage

Nguồn `frontend/src/pages/MaterialsPage.tsx`. Menu `/materials` · Quản trị, Kho, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /materials/:id` | `PERM INVENTORY:delete` | `INVENTORY` | `pages/MaterialsPage.tsx:56` | `src/materials/materials.controller.ts:29` |
| `GET /materials` | `PERM INVENTORY:view \| PURCHASE:view` | `INVENTORY` | `pages/MaterialsPage.tsx:25` | `src/materials/materials.controller.ts:17` |
| `POST /materials` | `PERM INVENTORY:create` | `INVENTORY` | `pages/MaterialsPage.tsx:47` | `src/materials/materials.controller.ts:21` |
| `PUT /materials/:id` | `PERM INVENTORY:update` | `INVENTORY` | `pages/MaterialsPage.tsx:44` | `src/materials/materials.controller.ts:25` |

### PackageLockedPage

Nguồn `frontend/src/pages/PackageLockedPage.tsx`. Không có mục menu trực tiếp trong App.

Không phát hiện lời gọi HTTP thuộc phạm vi rà trong trang hoặc các tệp phụ thuộc được lần theo.

### PackingSpecsPage

Nguồn `frontend/src/pages/PackingSpecsPage.tsx`. Menu `/packing-specs` · Quản trị, Mua hàng, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /products/packing-specs/:id` | `PERM PRODUCT:delete` | `CORE` | `pages/PackingSpecsPage.tsx:172` | `src/products/products.controller.ts:51` |
| `GET /categories` | `PERM PRODUCT:view` | `CORE` | `pages/PackingSpecsPage.tsx:81` | `src/categories/categories.controller.ts:13` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/PackingSpecsPage.tsx:82` | `src/products/products.controller.ts:59` |
| `GET /products/packing-specs` | `PERM PRODUCT:view` | `CORE` | `pages/PackingSpecsPage.tsx:80` | `src/products/products.controller.ts:27` |
| `POST /products/packing-specs` | `PERM PRODUCT:create` | `CORE` | `pages/PackingSpecsPage.tsx:156` | `src/products/products.controller.ts:37` |
| `PUT /products/packing-specs/:id` | `PERM PRODUCT:update` | `CORE` | `pages/PackingSpecsPage.tsx:153` | `src/products/products.controller.ts:44` |

### PlanningPage

Nguồn `frontend/src/pages/PlanningPage.tsx`. Menu `/planning` · Quản trị, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /inventory/goods-issue/:id` | `PERM INVENTORY:delete` | `INVENTORY` | `components/planning/PfoDetailTabs.tsx:384` | `src/inventory/inventory.controller.ts:208` |
| `DELETE /planning/pfo/:id` | `PERM PRODUCTION:delete` | `PRODUCTION` | `pages/PlanningPage.tsx:243` | `src/planning/planning.controller.ts:95` |
| `GET /categories` | `PERM PRODUCT:view` | `CORE` | `components/planning/ProductDemandDashboard.tsx:23` | `src/categories/categories.controller.ts:13` |
| `GET /lookups/products` | `AUTH AUTH` | `CORE` | `components/planning/DraftProductionOrderModal.tsx:48` | `src/lookups/lookups.controller.ts:19` |
| `GET /lookups/suppliers` | `AUTH AUTH` | `CORE` | `pages/PlanningPage.tsx:68` | `src/lookups/lookups.controller.ts:29` |
| `GET /planning` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/PlanningPage.tsx:67` | `src/planning/planning.controller.ts:33` |
| `GET /planning/demand/gc` | `PERM PRODUCTION:view` | `PRODUCTION` | `components/planning/ProductDemandDashboard.tsx:22` | `src/planning/planning.controller.ts:55` |
| `GET /planning/demand/npl` | `PERM PRODUCTION:view` | `PRODUCTION` | `components/planning/MaterialDemandDashboard.tsx:18` | `src/planning/planning.controller.ts:49` |
| `GET /planning/pfo/:id` | `PERM PRODUCTION:view \| PURCHASE:view` | `PRODUCTION` | `pages/PlanningPage.tsx:110` | `src/planning/planning.controller.ts:89` |
| `GET /planning/pfo/:id/pos` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/PlanningPage.tsx:111`<br>`components/planning/PfoKanbanBoard.tsx:145` | `src/planning/planning.controller.ts:168` |
| `GET /planning/pfo/:id/preview-btp` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/PlanningPage.tsx:140` | `src/planning/planning.controller.ts:120` |
| `GET /planning/pfo/:id/pxks` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/PlanningPage.tsx:112`<br>`components/planning/PfoKanbanBoard.tsx:146` | `src/planning/planning.controller.ts:174` |
| `GET /planning/pfo/suggestions` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/PlanningPage.tsx:66` | `src/planning/planning.controller.ts:61` |
| `POST /planning/:id/confirm-bookings` | `PERM PRODUCTION:update` | `PRODUCTION` | `components/planning/PfoDetailTabs.tsx:311` | `src/planning/planning.controller.ts:196` |
| `POST /planning/pfo/:id/calculate-bom` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/PlanningPage.tsx:164` | `src/planning/planning.controller.ts:126` |
| `POST /planning/pfo/:id/generate-pos` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/PlanningPage.tsx:220` | `src/planning/planning.controller.ts:162` |
| `POST /planning/pfo/:id/process-routing` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/PlanningPage.tsx:186` | `src/planning/planning.controller.ts:155` |
| `POST /planning/pfo/:id/save-requirements` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/PlanningPage.tsx:204`<br>`pages/PlanningPage.tsx:218` | `src/planning/planning.controller.ts:136` |
| `POST /planning/pfo/generate` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/PlanningPage.tsx:100` | `src/planning/planning.controller.ts:67` |
| `POST /sales/:id/delivery` | `PERM SALES:create` | `SALES` | `components/planning/PendingOrdersTab.tsx:83`<br>`components/planning/PfoDetailTabs.tsx:706` | `src/sales/sales.controller.ts:173` |
| `PUT /planning/pfo/:id/custom-quantities` | `PERM PRODUCTION:update` | `PRODUCTION` | `components/planning/PfoDetailTabs.tsx:262` | `src/planning/planning.controller.ts:113` |
| `PUT /planning/pfo/:id/status` | `PERM PRODUCTION:update` | `PRODUCTION` | `components/planning/PfoKanbanBoard.tsx:170` | `src/planning/planning.controller.ts:101` |

Chưa ghép route core: `PUT /purchasing/po/~/semi-finished-products`.

### PortalDashboardPage

Nguồn `frontend/src/pages/PortalDashboardPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /public/portal/dashboard/:slug` | `PUBLIC -` | `SALES` | `pages/PortalDashboardPage.tsx:211` | `src/public/portal.controller.ts:283` |
| `GET /public/portal/product-stats/:slug` | `PUBLIC -` | `SALES` | `pages/PortalDashboardPage.tsx:172` | `src/public/portal.controller.ts:603` |
| `GET /public/portal/promotion/:slug/:id` | `PUBLIC -` | `SALES` | `pages/PortalDashboardPage.tsx:303` | `src/public/portal.controller.ts:491` |
| `POST /public/portal/promotion/:slug/:id/order` | `PUBLIC -` | `SALES` | `pages/PortalDashboardPage.tsx:363` | `src/public/portal.controller.ts:519` |
| `POST /public/portal/reorder/:slug` | `PUBLIC -` | `SALES` | `pages/PortalDashboardPage.tsx:267` | `src/public/portal.controller.ts:394` |

### PortalLoginPage

Nguồn `frontend/src/pages/PortalLoginPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `POST /public/portal/request-otp` | `PUBLIC -` | `SALES` | `pages/PortalLoginPage.tsx:24` | `src/public/portal.controller.ts:74` |
| `POST /public/portal/verify-otp` | `PUBLIC -` | `SALES` | `pages/PortalLoginPage.tsx:53` | `src/public/portal.controller.ts:193` |

### PortalPurchasePage

Nguồn `frontend/src/pages/PortalPurchasePage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /purchasing/portal/:uuid` | `PUBLIC -` | `INVENTORY` | `pages/PortalPurchasePage.tsx:41` | `src/purchasing/purchasing.controller.ts:79` |
| `GET /system/company` | `PUBLIC -` | `CORE` | `pages/PortalPurchasePage.tsx:50` | `src/system/system.controller.ts:32` |
| `POST /purchasing/portal/:uuid/action` | `PUBLIC -` | `INVENTORY` | `pages/PortalPurchasePage.tsx:60` | `src/purchasing/purchasing.controller.ts:84` |

### PortalQuotePage

Nguồn `frontend/src/pages/PortalQuotePage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /public/portal/quote/:uuid/comment/:commentId` | `PUBLIC -` | `SALES` | `pages/PortalQuotePage.tsx:684` | `src/public/public.controller.ts:274` |
| `GET /public/portal/quote/:uuid` | `PUBLIC -` | `SALES` | `pages/PortalQuotePage.tsx:117` | `src/public/public.controller.ts:133` |
| `POST /public/portal/quote/:uuid/action` | `PUBLIC -` | `SALES` | `pages/PortalQuotePage.tsx:144`<br>`pages/PortalQuotePage.tsx:176` | `src/public/public.controller.ts:244` |
| `POST /public/portal/quote/:uuid/comment` | `PUBLIC -` | `SALES` | `pages/PortalQuotePage.tsx:188` | `src/public/public.controller.ts:267` |

### PortalRecruitmentPage

Nguồn `frontend/src/pages/PortalRecruitmentPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /public/recruitment/portal/:token` | `PUBLIC -` | `HR` | `pages/PortalRecruitmentPage.tsx:27` | `src/public/public.controller.ts:91` |
| `POST /public/recruitment/portal/:token/submit-assessment` | `PUBLIC -` | `HR` | `pages/PortalRecruitmentPage.tsx:59` | `src/public/public.controller.ts:115` |

### PortalSupplierDashboard

Nguồn `frontend/src/pages/PortalSupplierDashboard.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /purchasing/supplier-portal/:uuid` | `PUBLIC -` | `INVENTORY` | `pages/PortalSupplierDashboard.tsx:40` | `src/purchasing/purchasing.controller.ts:90` |
| `GET /purchasing/supplier-portal/:uuid/outsourcing-materials/:poId` | `PUBLIC -` | `INVENTORY` | `pages/PortalSupplierDashboard.tsx:126` | `src/purchasing/purchasing.controller.ts:95` |
| `POST /purchasing/portal/:uuid/action` | `PUBLIC -` | `INVENTORY` | `pages/PortalSupplierDashboard.tsx:112`<br>`pages/PortalSupplierDashboard.tsx:144` | `src/purchasing/purchasing.controller.ts:84` |

### PosPage

Nguồn `frontend/src/pages/PosPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /customers` | `PERM SALES:view` | `CORE` | `pages/PosPage.tsx:56` | `src/customers/customers.controller.ts:16` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/PosPage.tsx:55` | `src/products/products.controller.ts:59` |
| `GET /system/company` | `PUBLIC -` | `CORE` | `pages/PosPage.tsx:57` | `src/system/system.controller.ts:32` |
| `GET /system/config/:key` | `PUBLIC -` | `CORE` | `pages/PosPage.tsx:58` | `src/system/system.controller.ts:97` |
| `POST /sales/pos/checkout` | `PERM SALES:create` | `SALES` | `pages/PosPage.tsx:145` | `src/sales/sales.controller.ts:25` |

### PriceListPage

Nguồn `frontend/src/pages/PriceListPage.tsx`. Menu `/sales/pricelist` · Quản trị, Kinh doanh, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/PriceListPage.tsx:38` | `src/products/products.controller.ts:59` |
| `GET /sales/price-lists` | `PERM SALES:view` | `SALES` | `pages/PriceListPage.tsx:37` | `src/sales/sales.controller.ts:38` |
| `GET /sales/price-lists/:id/rules` | `PERM SALES:view` | `SALES` | `pages/PriceListPage.tsx:79` | `src/sales/sales.controller.ts:48` |
| `GET /users/groups` | `PERM USERS:view` | `CORE` | `pages/PriceListPage.tsx:39` | `src/users/users.controller.ts:102` |
| `POST /sales/price-lists` | `PERM SALES:create` | `SALES` | `pages/PriceListPage.tsx:63` | `src/sales/sales.controller.ts:33` |
| `POST /sales/price-lists/:id/rules` | `PERM SALES:create` | `SALES` | `pages/PriceListPage.tsx:87` | `src/sales/sales.controller.ts:43` |

Chưa ghép route core: `GET /products/~/sku`, `POST /ai/pricing`.

### PrintReportDashboard

Nguồn `frontend/src/pages/PrintReportDashboard.tsx`. Menu `/print-production` · Quản trị, Mua hàng, Sản xuất.

Chưa ghép route core: `GET /reports/print-production`.

### ProcessesPage

Nguồn `frontend/src/pages/ProcessesPage.tsx`. Menu `/processes` · Quản trị, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /processes/:id` | `PERM PRODUCTION:delete` | `PRODUCTION` | `pages/ProcessesPage.tsx:41` | `src/processes/processes.controller.ts:18` |
| `GET /processes` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/ProcessesPage.tsx:16` | `src/processes/processes.controller.ts:12` |
| `POST /processes` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/ProcessesPage.tsx:33` | `src/processes/processes.controller.ts:14` |
| `PUT /processes/:id` | `PERM PRODUCTION:update` | `PRODUCTION` | `pages/ProcessesPage.tsx:32` | `src/processes/processes.controller.ts:16` |

### ProductionDashboardPage

Nguồn `frontend/src/pages/ProductionDashboardPage.tsx`. Menu `/production-dashboard` · Quản trị, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /planning` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/ProductionDashboardPage.tsx:24` | `src/planning/planning.controller.ts:33` |
| `GET /production/assignments` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/ProductionDashboardPage.tsx:27` | `src/production/production.controller.ts:76` |
| `GET /purchasing` | `PERM PURCHASE:view` | `INVENTORY` | `pages/ProductionDashboardPage.tsx:25` | `src/purchasing/purchasing.controller.ts:22` |
| `GET /qc/summary` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/ProductionDashboardPage.tsx:26` | `src/qc/qc.controller.ts:37` |

### ProductionRoutePage

Nguồn `frontend/src/pages/ProductionRoutePage.tsx`. Menu `/routes` · Quản trị, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /lookups/suppliers` | `AUTH AUTH` | `CORE` | `pages/ProductionRoutePage.tsx:28` | `src/lookups/lookups.controller.ts:29` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/ProductionRoutePage.tsx:23` | `src/products/products.controller.ts:59` |
| `GET /products/:id/routings` | `PERM PRODUCT:view \| PRODUCTION:view \| PURCHASE:view` | `CORE` | `pages/ProductionRoutePage.tsx:42` | `src/products/products.controller.ts:169` |
| `GET /products/calculate-cost/:sku` | `PERM PRODUCT:view \| PRODUCTION:view` | `CORE` | `pages/ProductionRoutePage.tsx:76` | `src/products/products.controller.ts:304` |
| `POST /products/:id/routings` | `PERM PRODUCT:update` | `CORE` | `pages/ProductionRoutePage.tsx:71` | `src/products/products.controller.ts:180` |

### ProductsPage

Nguồn `frontend/src/pages/ProductsPage.tsx`. Menu `/products` · Quản trị, Mua hàng, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /products/:id` | `PERM PRODUCT:delete` | `CORE` | `pages/ProductsPage.tsx:255` | `src/products/products.controller.ts:160` |
| `GET /categories` | `PERM PRODUCT:view` | `CORE` | `pages/ProductsPage.tsx:148` | `src/categories/categories.controller.ts:13` |
| `GET /materials` | `PERM INVENTORY:view \| PURCHASE:view` | `INVENTORY` | `pages/ProductsPage.tsx:154` | `src/materials/materials.controller.ts:17` |
| `GET /planning/booking-stats` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/ProductsPage.tsx:188` | `src/planning/planning.controller.ts:37` |
| `GET /planning/bookings/:sku` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/ProductsPage.tsx:125` | `src/planning/planning.controller.ts:41` |
| `GET /processes` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/ProductsPage.tsx:166` | `src/processes/processes.controller.ts:12` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/ProductsPage.tsx:145`<br>`components/products/ProductPatternTab.tsx:89` | `src/products/products.controller.ts:59` |
| `GET /products/:id` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/ProductsPage.tsx:200`<br>`pages/ProductsPage.tsx:332` | `src/products/products.controller.ts:90` |
| `GET /products/:id/logistics` | `PERM PRODUCT:view` | `CORE` | `pages/ProductsPage.tsx:216` | `src/products/products.controller.ts:183` |
| `GET /products/:id/pattern` | `PERM PRODUCT:view` | `CORE` | `components/products/ProductPatternTab.tsx:101`<br>`components/products/ProductPatternTab.tsx:123` | `src/products/products.controller.ts:189` |
| `GET /products/:id/routings` | `PERM PRODUCT:view \| PRODUCTION:view \| PURCHASE:view` | `CORE` | `pages/ProductsPage.tsx:212` | `src/products/products.controller.ts:169` |
| `GET /products/:id/sales-history` | `PERM PRODUCT:view` | `CORE` | `components/products/ProductSalesHistoryTab.tsx:23` | `src/products/products.controller.ts:320` |
| `GET /products/:sku/boms` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/ProductsPage.tsx:209`<br>`components/products/ProductSemiFinishedTab.tsx:65` | `src/products/products.controller.ts:203` |
| `GET /products/calculate-cost/:sku` | `PERM PRODUCT:view \| PRODUCTION:view` | `CORE` | `pages/ProductsPage.tsx:328`<br>`components/products/ProductSemiFinishedTab.tsx:290` | `src/products/products.controller.ts:304` |
| `GET /products/combo/:sku` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/ProductsPage.tsx:219` | `src/products/products.controller.ts:239` |
| `GET /purchasing` | `PERM PURCHASE:view` | `INVENTORY` | `components/production/UnifiedDesignWorkflow.tsx:514` | `src/purchasing/purchasing.controller.ts:22` |
| `GET /suppliers` | `PERM INVENTORY:view \| PURCHASE:view` | `CORE` | `pages/ProductsPage.tsx:163` | `src/suppliers/suppliers.controller.ts:24` |
| `GET /system/config/:key` | `PUBLIC -` | `CORE` | `pages/ProductsPage.tsx:1182` | `src/system/system.controller.ts:97` |
| `POST /planning/sync-booking-stock` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/ProductsPage.tsx:803` | `src/planning/planning.controller.ts:45` |
| `POST /products` | `PERM PRODUCT:create` | `CORE` | `pages/ProductsPage.tsx:241`<br>`components/products/ProductSemiFinishedTab.tsx:259` | `src/products/products.controller.ts:122` |
| `POST /products/:id/boms` | `PERM PRODUCT:update` | `CORE` | `components/products/ProductBOMTab.tsx:61`<br>`components/products/ProductBOMTab.tsx:78`<br>`components/products/ProductSemiFinishedTab.tsx:276` | `src/products/products.controller.ts:233` |
| `POST /products/:id/components` | `PERM PRODUCT:create` | `CORE` | `components/products/ProductSemiFinishedTab.tsx:287` | `src/products/products.controller.ts:274` |
| `POST /products/:id/logistics` | `PERM PRODUCT:update` | `CORE` | `components/products/ProductLogisticsTab.tsx:33`<br>`components/products/ProductLogisticsTab.tsx:49` | `src/products/products.controller.ts:185` |
| `POST /products/:id/pattern` | `PERM PRODUCT:update` | `CORE` | `components/products/ProductPatternTab.tsx:170` | `src/products/products.controller.ts:191` |
| `POST /products/:id/routings` | `PERM PRODUCT:update` | `CORE` | `components/products/ProductRoutingTab.tsx:57`<br>`components/products/ProductRoutingTab.tsx:76` | `src/products/products.controller.ts:180` |
| `POST /products/calculate-all-costs` | `PERM PRODUCT:view` | `CORE` | `pages/ProductsPage.tsx:782` | `src/products/products.controller.ts:314` |
| `POST /products/copy-bom` | `PERM PRODUCT:create` | `CORE` | `components/products/ProductVariantsTab.tsx:48` | `src/products/products.controller.ts:280` |
| `POST /products/copy-logistics` | `PERM PRODUCT:create` | `CORE` | `components/products/ProductVariantsTab.tsx:48` | `src/products/products.controller.ts:292` |
| `POST /products/copy-routings` | `PERM PRODUCT:create` | `CORE` | `components/products/ProductVariantsTab.tsx:48` | `src/products/products.controller.ts:286` |
| `POST /products/copy-semi-finished` | `PERM PRODUCT:create` | `CORE` | `components/products/ProductVariantsTab.tsx:48` | `src/products/products.controller.ts:298` |
| `POST /products/create-variant` | `PERM PRODUCT:create` | `CORE` | `pages/ProductsPage.tsx:316` | `src/products/products.controller.ts:163` |
| `POST /upload/image` | `AUTH AUTH` | `CORE` | `components/production/UnifiedDesignWorkflow.tsx:539` | `src/upload/upload.controller.ts:136` |
| `PUT /products/:id` | `PERM PRODUCT:update` | `CORE` | `pages/ProductsPage.tsx:236`<br>`pages/ProductsPage.tsx:261`<br>`components/products/ProductSemiFinishedTab.tsx:264` | `src/products/products.controller.ts:141` |
| `PUT /purchasing/:id` | `PERM PURCHASE:update` | `INVENTORY` | `components/production/UnifiedDesignWorkflow.tsx:419` | `src/purchasing/purchasing.controller.ts:49` |

Chưa ghép route core: `GET /designs/print-designs`, `POST /designs/print-designs`, `PUT /designs/print-designs/~`, `GET /designs/orders/~`.

### ProfilePage

Nguồn `frontend/src/pages/ProfilePage.tsx`. Menu `/profile` · Quản trị, Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /hr/me` | `AUTH selfOr(HR:view)` | `HR` | `pages/ProfilePage.tsx:53` | `src/hr/hr-me.controller.ts:38` |
| `GET /hr/me/assets` | `AUTH selfOr(HR:view)` | `HR` | `pages/ProfilePage.tsx:62` | `src/hr/hr-me.controller.ts:143` |
| `GET /hr/me/attendances` | `AUTH selfOr(HR:view)` | `HR` | `pages/ProfilePage.tsx:59` | `src/hr/hr-me.controller.ts:44` |
| `GET /hr/me/balance` | `AUTH selfOr(HR:view)` | `HR` | `pages/ProfilePage.tsx:63` | `src/hr/hr-me.controller.ts:150` |
| `GET /hr/me/leaves` | `AUTH selfOr(HR:view)` | `HR` | `pages/ProfilePage.tsx:60` | `src/hr/hr-me.controller.ts:73` |
| `GET /hr/me/payslips` | `AUTH selfOr(HR:view)` | `HR` | `pages/ProfilePage.tsx:61` | `src/hr/hr-me.controller.ts:114` |
| `GET /hr/me/reviews` | `AUTH selfOr(HR:view)` | `HR` | `components/hr/EmployeeReviewTab.tsx:35` | `src/hr/hr-me.controller.ts:175` |
| `POST /hr/me/check-in` | `AUTH selfOr(HR:create)` | `HR` | `pages/ProfilePage.tsx:99` | `src/hr/hr-me.controller.ts:161` |
| `POST /hr/me/check-out` | `AUTH selfOr(HR:create)` | `HR` | `pages/ProfilePage.tsx:108` | `src/hr/hr-me.controller.ts:168` |
| `POST /hr/me/leaves` | `AUTH selfOr(HR:create)` | `HR` | `pages/ProfilePage.tsx:117` | `src/hr/hr-me.controller.ts:98` |
| `POST /hr/me/reviews/:id/submit` | `AUTH selfOr(HR:create)` | `HR` | `components/hr/EmployeeReviewTab.tsx:57` | `src/hr/hr-me.controller.ts:182` |

Chưa ghép route core: `GET /alerts/prefs`, `PUT /alerts/prefs`.

### ProjectDetailPage

Nguồn `frontend/src/pages/ProjectDetailPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /projects/milestones/:milestoneId` | `PERM PROJECTS:delete` | `PROJECTS` | `pages/ProjectDetailPage.tsx:88` | `src/projects/projects.controller.ts:106` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/ProjectDetailPage.tsx:52` | `src/lookups/lookups.controller.ts:14` |
| `GET /projects/:id` | `PERM PROJECTS:view` | `PROJECTS` | `pages/ProjectDetailPage.tsx:51` | `src/projects/projects.controller.ts:43` |
| `GET /projects/:id/cost-summary` | `PERM PROJECTS:view` | `PROJECTS` | `pages/ProjectDetailPage.tsx:53` | `src/projects/projects.controller.ts:80` |
| `GET /tasks/:id/logs` | `AUTH AUTH` | `CORE` | `components/TaskTimer.tsx:35` | `src/tasks/tasks.controller.ts:72` |
| `POST /projects/:id/milestones` | `PERM PROJECTS:create` | `PROJECTS` | `pages/ProjectDetailPage.tsx:77` | `src/projects/projects.controller.ts:88` |
| `POST /tasks` | `AUTH AUTH` | `CORE` | `pages/ProjectDetailPage.tsx:107` | `src/tasks/tasks.controller.ts:42` |
| `POST /tasks/:id/start-timer` | `AUTH AUTH` | `CORE` | `components/TaskTimer.tsx:64` | `src/tasks/tasks.controller.ts:60` |
| `POST /tasks/:id/stop-timer` | `AUTH AUTH` | `CORE` | `components/TaskTimer.tsx:78` | `src/tasks/tasks.controller.ts:66` |
| `PUT /projects/:id` | `PERM PROJECTS:update` | `PROJECTS` | `pages/ProjectDetailPage.tsx:119` | `src/projects/projects.controller.ts:57` |
| `PUT /projects/milestones/:milestoneId` | `PERM PROJECTS:update` | `PROJECTS` | `pages/ProjectDetailPage.tsx:74`<br>`components/ProjectGantt.tsx:101` | `src/projects/projects.controller.ts:95` |
| `PUT /tasks/:id` | `AUTH AUTH` | `CORE` | `pages/ProjectDetailPage.tsx:104`<br>`components/ProjectGantt.tsx:103` | `src/tasks/tasks.controller.ts:48` |

### ProjectsPage

Nguồn `frontend/src/pages/ProjectsPage.tsx`. Menu `/projects` · Quản trị, Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /projects/:id` | `PERM PROJECTS:delete` | `PROJECTS` | `pages/ProjectsPage.tsx:88` | `src/projects/projects.controller.ts:64` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/ProjectsPage.tsx:55` | `src/lookups/lookups.controller.ts:14` |
| `GET /projects` | `PERM PROJECTS:view` | `PROJECTS` | `pages/ProjectsPage.tsx:54` | `src/projects/projects.controller.ts:36` |
| `POST /projects` | `PERM PROJECTS:create` | `PROJECTS` | `pages/ProjectsPage.tsx:77` | `src/projects/projects.controller.ts:50` |
| `PUT /projects/:id` | `PERM PROJECTS:update` | `PROJECTS` | `pages/ProjectsPage.tsx:74` | `src/projects/projects.controller.ts:57` |

### PromotionPage

Nguồn `frontend/src/pages/PromotionPage.tsx`. Menu `/sales/promotions` · Quản trị, Kinh doanh, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /sales/promotions/:id` | `PERM SALES:delete` | `SALES` | `pages/PromotionPage.tsx:139` | `src/sales/sales.controller.ts:124` |
| `GET /customers` | `PERM SALES:view` | `CORE` | `pages/PromotionPage.tsx:60` | `src/customers/customers.controller.ts:16` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/PromotionPage.tsx:61` | `src/products/products.controller.ts:59` |
| `GET /sales/promotions` | `PERM SALES:view` | `SALES` | `pages/PromotionPage.tsx:48` | `src/sales/sales.controller.ts:98` |
| `POST /sales/promotions` | `PERM SALES:create` | `SALES` | `pages/PromotionPage.tsx:123` | `src/sales/sales.controller.ts:112` |
| `PUT /sales/promotions/:id` | `PERM SALES:update` | `SALES` | `pages/PromotionPage.tsx:120` | `src/sales/sales.controller.ts:117` |

### PurchasingPage

Nguồn `frontend/src/pages/PurchasingPage.tsx`. Menu `/purchasing` · Quản trị, Mua hàng, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /finance/transactions/:id` | `PERM FINANCE:delete` | `FINANCE` | `components/purchasing/POPayments.tsx:122` | `src/finance/finance.controller.ts:35` |
| `DELETE /inventory/goods-issue/:id` | `PERM INVENTORY:delete` | `INVENTORY` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:200` | `src/inventory/inventory.controller.ts:208` |
| `DELETE /purchasing/:id` | `PERM PURCHASE:delete` | `INVENTORY` | `pages/PurchasingPage.tsx:133` | `src/purchasing/purchasing.controller.ts:60` |
| `DELETE /purchasing/pooled/all` | `PERM PURCHASE:delete` | `INVENTORY` | `pages/PurchasingPage.tsx:969` | `src/purchasing/purchasing.controller.ts:33` |
| `DELETE /upload/files/:filename` | `PERM CMS:delete` | `CORE` | `components/common/AttachmentUpload.tsx:75` | `src/upload/upload.controller.ts:307` |
| `GET /finance/history/:refCode` | `PERM FINANCE:view` | `FINANCE` | `components/purchasing/POPayments.tsx:34` | `src/finance/finance.controller.ts:82` |
| `GET /inventory/goods-issue` | `PERM INVENTORY:view` | `INVENTORY` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:111` | `src/inventory/inventory.controller.ts:181` |
| `GET /inventory/goods-issue/unlinked/:pfoId` | `PERM INVENTORY:view` | `INVENTORY` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:120` | `src/inventory/inventory.controller.ts:169` |
| `GET /inventory/goods-receipt/po/:poId` | `PERM INVENTORY:view \| PURCHASE:view` | `INVENTORY` | `pages/PurchasingPage.tsx:530`<br>`pages/PurchasingPage.tsx:554` | `src/inventory/inventory.controller.ts:86` |
| `GET /lookups/project-tasks` | `AUTH AUTH` | `CORE` | `pages/PurchasingPage.tsx:76` | `src/lookups/lookups.controller.ts:63` |
| `GET /lookups/projects` | `AUTH AUTH` | `CORE` | `pages/PurchasingPage.tsx:115` | `src/lookups/lookups.controller.ts:58` |
| `GET /lookups/suppliers` | `AUTH AUTH` | `CORE` | `pages/PurchasingPage.tsx:114` | `src/lookups/lookups.controller.ts:29` |
| `GET /me/entitlements` | `AUTH AUTH` | `CORE` | `hooks/useEntitlements.ts:61`<br>`hooks/useEntitlements.ts:112` | `src/common/packages/me-entitlements.controller.ts:59` |
| `GET /planning/pfo/:id` | `PERM PRODUCTION:view \| PURCHASE:view` | `PRODUCTION` | `pages/PurchasingPage.tsx:286` | `src/planning/planning.controller.ts:89` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/PurchasingPage.tsx:113` | `src/products/products.controller.ts:59` |
| `GET /products/:sku/boms` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `components/purchasing/POBtpTab.tsx:210` | `src/products/products.controller.ts:203` |
| `GET /products/combo/:sku` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `components/purchasing/POBtpTab.tsx:202` | `src/products/products.controller.ts:239` |
| `GET /purchasing` | `PERM PURCHASE:view` | `INVENTORY` | `pages/PurchasingPage.tsx:105` | `src/purchasing/purchasing.controller.ts:22` |
| `GET /purchasing/:id` | `PERM PURCHASE:view` | `INVENTORY` | `pages/PurchasingPage.tsx:377`<br>`pages/PurchasingPage.tsx:2032` | `src/purchasing/purchasing.controller.ts:41` |
| `GET /purchasing/:id/outsourcing-materials` | `PERM PURCHASE:view` | `INVENTORY` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:53`<br>`components/purchasing/POBtpTab.tsx:181` | `src/purchasing/purchasing.controller.ts:68` |
| `GET /purchasing/:id/payment-history` | `PERM PURCHASE:view` | `INVENTORY` | `components/purchasing/POPayments.tsx:29` | `src/purchasing/purchasing.controller.ts:45` |
| `GET /purchasing/available-for-pooling` | `PERM PURCHASE:view` | `INVENTORY` | `pages/PurchasingPage.tsx:708` | `src/purchasing/purchasing.controller.ts:31` |
| `GET /purchasing/pooled/:id/aggregate` | `PERM PURCHASE:view` | `INVENTORY` | `pages/PurchasingPage.tsx:391` | `src/purchasing/purchasing.controller.ts:37` |
| `GET /system/company` | `PUBLIC -` | `CORE` | `pages/PurchasingPage.tsx:116` | `src/system/system.controller.ts:32` |
| `POST /finance/payment/po` | `PERM FINANCE:create` | `FINANCE` | `components/purchasing/POPayments.tsx:97` | `src/finance/finance.controller.ts:92` |
| `POST /inventory/goods-issue` | `PERM INVENTORY:create` | `INVENTORY` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:152` | `src/inventory/inventory.controller.ts:155` |
| `POST /inventory/goods-issue/:id/confirm` | `PERM INVENTORY:create` | `INVENTORY` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:183` | `src/inventory/inventory.controller.ts:196` |
| `POST /inventory/goods-issue/:id/delivered` | `PERM INVENTORY:create` | `INVENTORY` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:192` | `src/inventory/inventory.controller.ts:202` |
| `POST /inventory/goods-issue/:id/link-po` | `PERM INVENTORY:create` | `INVENTORY` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:210` | `src/inventory/inventory.controller.ts:175` |
| `POST /inventory/goods-receipt/draft` | `PERM INVENTORY:create` | `INVENTORY` | `pages/PurchasingPage.tsx:584`<br>`pages/PurchasingPage.tsx:858` | `src/inventory/inventory.controller.ts:76` |
| `POST /planning/pfo/:id/request-material` | `PERM PRODUCTION:create` | `PRODUCTION` | `components/purchasing/OutsourcingMaterialIssueModal.tsx:295` | `src/planning/planning.controller.ts:142` |
| `POST /purchasing` | `PERM PURCHASE:create` | `INVENTORY` | `components/documents/ScanReviewPurchaseOrderModal.tsx:138` | `src/purchasing/purchasing.controller.ts:18` |
| `POST /purchasing/batch-delete` | `PERM PURCHASE:create` | `INVENTORY` | `pages/PurchasingPage.tsx:141` | `src/purchasing/purchasing.controller.ts:54` |
| `POST /purchasing/create-pooled` | `PERM PURCHASE:create` | `INVENTORY` | `pages/PurchasingPage.tsx:759` | `src/purchasing/purchasing.controller.ts:35` |
| `POST /upload/file` | `AUTH AUTH` | `CORE` | `components/common/AttachmentUpload.tsx:51` | `src/upload/upload.controller.ts:206` |
| `PUT /purchasing/:id` | `PERM PURCHASE:update` | `INVENTORY` | `pages/PurchasingPage.tsx:774`<br>`components/purchasing/OutsourcingMaterialIssueModal.tsx:90`<br>`components/purchasing/OutsourcingMaterialIssueModal.tsx:150`<br>`components/purchasing/OutsourcingMaterialIssueModal.tsx:242`<br>`components/purchasing/OutsourcingMaterialIssueModal.tsx:268`<br>`components/purchasing/OutsourcingMaterialIssueModal.tsx:280`<br>`components/purchasing/POBtpTab.tsx:376` | `src/purchasing/purchasing.controller.ts:49` |

Chưa ghép route core: `GET /designs/print-designs`, `PUT /purchasing/~/status`, `GET /planning/~`, `POST /ai/documents`, `GET /ai/documents/~`, `PATCH /ai/documents/~`, `POST /ai/documents/~/link`, `GET /ai/documents/by-ref`, `GET /ai/documents/~/file`.

### QCPage

Nguồn `frontend/src/pages/QCPage.tsx`. Menu `/qc` · Quản trị, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /qc/:id` | `PERM PRODUCTION:delete` | `PRODUCTION` | `pages/QCPage.tsx:167` | `src/qc/qc.controller.ts:81` |
| `DELETE /qc/defects/:defectId` | `PERM PRODUCTION:delete` | `PRODUCTION` | `pages/QCPage.tsx:143` | `src/qc/qc.controller.ts:75` |
| `GET /lookups/suppliers` | `AUTH AUTH` | `CORE` | `pages/QCPage.tsx:64` | `src/lookups/lookups.controller.ts:29` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/QCPage.tsx:66` | `src/lookups/lookups.controller.ts:14` |
| `GET /purchasing` | `PERM PURCHASE:view` | `INVENTORY` | `pages/QCPage.tsx:65` | `src/purchasing/purchasing.controller.ts:22` |
| `GET /qc` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/QCPage.tsx:62` | `src/qc/qc.controller.ts:21` |
| `GET /qc/:id` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/QCPage.tsx:175` | `src/qc/qc.controller.ts:49` |
| `GET /qc/summary` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/QCPage.tsx:63` | `src/qc/qc.controller.ts:37` |
| `POST /qc` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/QCPage.tsx:81` | `src/qc/qc.controller.ts:15` |
| `POST /qc/:id/complete` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/QCPage.tsx:156` | `src/qc/qc.controller.ts:62` |
| `POST /qc/:id/defects` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/QCPage.tsx:110` | `src/qc/qc.controller.ts:69` |
| `POST /qc/:id/start` | `PERM PRODUCTION:create` | `PRODUCTION` | `pages/QCPage.tsx:95` | `src/qc/qc.controller.ts:56` |
| `POST /upload/image` | `AUTH AUTH` | `CORE` | `pages/QCPage.tsx:131` | `src/upload/upload.controller.ts:136` |

### RbacLogPage

Nguồn `frontend/src/pages/RbacLogPage.tsx`. Menu `/system/rbac` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /auth/rbac/mode` | `PERM SYSTEM:view` | `CORE` | `pages/RbacLogPage.tsx:133` | `src/auth/rbac.controller.ts:28` |
| `GET /auth/rbac/readiness` | `PERM SYSTEM:view` | `CORE` | `pages/RbacLogPage.tsx:152` | `src/auth/rbac.controller.ts:43` |
| `GET /auth/rbac/report` | `PERM SYSTEM:view` | `CORE` | `pages/RbacLogPage.tsx:170` | `src/auth/rbac.controller.ts:51` |
| `GET /auth/rbac/unclassified` | `PERM SYSTEM:view` | `CORE` | `pages/RbacLogPage.tsx:191` | `src/auth/rbac.controller.ts:63` |
| `PUT /auth/rbac/mode` | `PERM SYSTEM:update` | `CORE` | `pages/RbacLogPage.tsx:219`<br>`pages/RbacLogPage.tsx:258` | `src/auth/rbac.controller.ts:35` |

### BodFollowUpPage

Nguồn `frontend/src/pages/sales/BodFollowUpPage.tsx`. Menu `/sales/bod-follow-up` · Quản trị, Kinh doanh, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /customers` | `PERM SALES:view` | `CORE` | `pages/sales/BodFollowUpPage.tsx:80` | `src/customers/customers.controller.ts:16` |
| `GET /planning` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/sales/BodFollowUpPage.tsx:81` | `src/planning/planning.controller.ts:33` |
| `GET /planning/pfo/:id` | `PERM PRODUCTION:view \| PURCHASE:view` | `PRODUCTION` | `pages/sales/BodFollowUpPage.tsx:176` | `src/planning/planning.controller.ts:89` |
| `GET /planning/pfo/:id/pos` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/sales/BodFollowUpPage.tsx:177` | `src/planning/planning.controller.ts:168` |
| `GET /planning/pfo/:id/pxks` | `PERM PRODUCTION:view` | `PRODUCTION` | `pages/sales/BodFollowUpPage.tsx:178` | `src/planning/planning.controller.ts:174` |
| `GET /sales` | `PERM SALES:view` | `SALES` | `pages/sales/BodFollowUpPage.tsx:79` | `src/sales/sales.controller.ts:278` |
| `GET /upload/list` | `PERM CMS:view` | `CORE` | `components/common/RichTextEditor.tsx:290` | `src/upload/upload.controller.ts:26` |
| `PUT /customers/:id/bod-follow-up` | `PERM SALES:update` | `CORE` | `pages/sales/BodFollowUpPage.tsx:244` | `src/customers/customers.controller.ts:65` |
| `PUT /sales/:id/bod-follow-up` | `PERM SALES:update` | `SALES` | `pages/sales/BodFollowUpPage.tsx:246` | `src/sales/sales.controller.ts:306` |

### SalesPage

Nguồn `frontend/src/pages/SalesPage.tsx`. Menu `/orders` · Quản trị, Kinh doanh, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /finance/transactions/:id` | `PERM FINANCE:delete` | `FINANCE` | `components/sales/SalesPayments.tsx:166` | `src/finance/finance.controller.ts:35` |
| `DELETE /sales/:id` | `PERM SALES:delete` | `SALES` | `components/SalesOrderDetail.tsx:1133` | `src/sales/sales.controller.ts:352` |
| `DELETE /sales/:id/checklist/:itemId` | `PERM SALES:delete` | `SALES` | `components/SalesChecklistPanel.tsx:102` | `src/sales/sales.controller.ts:399` |
| `DELETE /sales/:id/vat-invoice/:ikey` | `PERM SALES:update \| FINANCE:update` | `SALES` | `components/SalesOrderDetail.tsx:334` | `src/sales/sales.controller.ts:218` |
| `DELETE /sales/delivery/:deliveryId` | `PERM SALES:delete` | `SALES` | `components/sales/SalesDeliveries.tsx:727` | `src/sales/sales.controller.ts:345` |
| `DELETE /upload/files/:filename` | `PERM CMS:delete` | `CORE` | `components/common/AttachmentUpload.tsx:75` | `src/upload/upload.controller.ts:307` |
| `GET /customers` | `PERM SALES:view` | `CORE` | `pages/SalesPage.tsx:128` | `src/customers/customers.controller.ts:16` |
| `GET /customers/:id` | `PERM SALES:view` | `CORE` | `components/SalesOrderDetail.tsx:839` | `src/customers/customers.controller.ts:34` |
| `GET /lookups/suppliers` | `AUTH AUTH` | `CORE` | `components/sales/SalesDeliveries.tsx:279` | `src/lookups/lookups.controller.ts:29` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/SalesPage.tsx:129`<br>`components/QuickTaskModal.tsx:43`<br>`components/sales/SalesComments.tsx:99` | `src/lookups/lookups.controller.ts:14` |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/SalesPage.tsx:127` | `src/products/products.controller.ts:59` |
| `GET /products/combo/:sku` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `components/sales/SalesDeliveries.tsx:1044` | `src/products/products.controller.ts:239` |
| `GET /products/packing-specs` | `PERM PRODUCT:view` | `CORE` | `components/sales/SalesDeliveries.tsx:312` | `src/products/products.controller.ts:27` |
| `GET /public/proxy-image` | `AUTH AUTH` | `core` | `components/SalesOrderDetail.tsx:456` | `src/public/public.controller.ts:282` |
| `GET /sales` | `PERM SALES:view` | `SALES` | `pages/SalesPage.tsx:126`<br>`components/SalesOrderDetail.tsx:685`<br>`components/SalesOrderDetail.tsx:817`<br>`components/SalesOrderDetail.tsx:884` | `src/sales/sales.controller.ts:278` |
| `GET /sales/:code/payment-history` | `PERM SALES:view` | `SALES` | `components/sales/SalesPayments.tsx:40` | `src/sales/sales.controller.ts:185` |
| `GET /sales/:id/activities` | `PERM SALES:view` | `SALES` | `components/sales/SalesActivityLogsTab.tsx:25` | `src/sales/sales.controller.ts:163` |
| `GET /sales/:id/checklist` | `PERM SALES:view` | `SALES` | `components/SalesChecklistPanel.tsx:57` | `src/sales/sales.controller.ts:371` |
| `GET /sales/:id/comments` | `PERM SALES:view` | `SALES` | `components/sales/SalesComments.tsx:89` | `src/sales/sales.controller.ts:135` |
| `GET /sales/:id/deliveries` | `PERM SALES:view` | `SALES` | `components/sales/SalesDeliveries.tsx:272` | `src/sales/sales.controller.ts:169` |
| `GET /sales/:id/easyinvoice-pdf` | `PERM SALES:view` | `SALES` | `components/SalesOrderDetail.tsx:274` | `src/sales/sales.controller.ts:225` |
| `GET /sales/:id/revisions` | `PERM SALES:view` | `SALES` | `components/SalesOrderDetail.tsx:616` | `src/sales/sales.controller.ts:341` |
| `GET /sales/:id/vat-invoice-status` | `PERM SALES:view` | `SALES` | `components/SalesOrderDetail.tsx:251` | `src/sales/sales.controller.ts:197` |
| `GET /sales/:idOrCode` | `PERM SALES:view` | `SALES` | `pages/SalesPage.tsx:81`<br>`pages/SalesPage.tsx:175`<br>`pages/SalesPage.tsx:605`<br>`components/SalesOrderDetail.tsx:903`<br>`components/SalesOrderDetail.tsx:917` | `src/sales/sales.controller.ts:285` |
| `GET /shipping/config` | `PERM SYSTEM:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:195` | `src/shipping/shipping.controller.ts:233` |
| `GET /shipping/delivery/:deliveryId/tracking` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:531` | `src/shipping/shipping.controller.ts:294` |
| `GET /shipping/ghtk/pick-addresses` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:300` | `src/shipping/shipping.controller.ts:267` |
| `GET /shipping/lalamove/config` | `PERM SYSTEM:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:743` | `src/shipping/shipping.controller.ts:369` |
| `GET /system/company` | `PUBLIC -` | `CORE` | `components/sales/SalesPayments.tsx:50`<br>`components/sales/SalesDeliveries.tsx:1019` | `src/system/system.controller.ts:32` |
| `GET /system/config/:key` | `PUBLIC -` | `CORE` | `components/SalesOrderDetail.tsx:692`<br>`components/SalesOrderDetail.tsx:722`<br>`components/SalesOrderDetail.tsx:723`<br>`components/SalesOrderDetail.tsx:724`<br>`components/SalesOrderDetail.tsx:748`<br>`components/sales/SalesDeliveries.tsx:1020`<br>`components/sales/ImageLinkCell.tsx:21` | `src/system/system.controller.ts:97` |
| `GET /system/seller-info` | `AUTH AUTH` | `CORE` | `components/sales/ContractBuilderModal.tsx:90` | `src/system/system.controller.ts:44` |
| `GET /system/templates` | `PERM SYSTEM:view \| SALES:view` | `CORE` | `components/SalesOrderDetail.tsx:607` | `src/system/system.controller.ts:111` |
| `POST /customers/:id/credits` | `PERM SALES:create` | `CORE` | `components/sales/SalesPayments.tsx:111` | `src/customers/customers.controller.ts:91` |
| `POST /finance/payment` | `PERM FINANCE:create` | `FINANCE` | `components/sales/SalesPayments.tsx:96` | `src/finance/finance.controller.ts:89` |
| `POST /finance/transactions` | `PERM FINANCE:create` | `FINANCE` | `components/sales/SalesPayments.tsx:123` | `src/finance/finance.controller.ts:33` |
| `POST /projects/from-so/:soId` | `PERM PROJECTS:create` | `PROJECTS` | `components/SalesOrderDetail.tsx:1095` | `src/projects/projects.controller.ts:72` |
| `POST /sales` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1035` | `src/sales/sales.controller.ts:273` |
| `POST /sales/:id/approve-samples` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1055` | `src/sales/sales.controller.ts:322` |
| `POST /sales/:id/book-items` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1109`<br>`components/sales/SalesDeliveries.tsx:1141` | `src/sales/sales.controller.ts:360` |
| `POST /sales/:id/cancel` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1067` | `src/sales/sales.controller.ts:330` |
| `POST /sales/:id/checklist/add` | `PERM SALES:view` | `SALES` | `components/SalesChecklistPanel.tsx:87` | `src/sales/sales.controller.ts:387` |
| `POST /sales/:id/checklist/sync` | `PERM SALES:view` | `SALES` | `components/SalesChecklistPanel.tsx:113` | `src/sales/sales.controller.ts:405` |
| `POST /sales/:id/checklist/toggle/:itemId` | `PERM SALES:view` | `SALES` | `components/SalesChecklistPanel.tsx:74` | `src/sales/sales.controller.ts:381` |
| `POST /sales/:id/comment` | `PERM SALES:create` | `SALES` | `components/sales/SalesComments.tsx:148` | `src/sales/sales.controller.ts:139` |
| `POST /sales/:id/delivery` | `PERM SALES:create` | `SALES` | `components/sales/SalesDeliveries.tsx:1770` | `src/sales/sales.controller.ts:173` |
| `POST /sales/:id/issue-vat-invoice` | `PERM SALES:update \| FINANCE:update` | `SALES` | `components/SalesOrderDetail.tsx:219` | `src/sales/sales.controller.ts:190` |
| `POST /sales/:id/revision` | `PERM SALES:create` | `SALES` | `components/SalesOrderDetail.tsx:1081`<br>`components/sales/ContractBuilderModal.tsx:522` | `src/sales/sales.controller.ts:335` |
| `POST /sales/:id/vat-invoice-email` | `PERM SALES:update \| FINANCE:update` | `SALES` | `components/SalesOrderDetail.tsx:306` | `src/sales/sales.controller.ts:211` |
| `POST /sales/comment/:id/toggle` | `PERM SALES:create` | `SALES` | `components/sales/SalesComments.tsx:170` | `src/sales/sales.controller.ts:151` |
| `POST /shipping/config` | `PERM SYSTEM:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:253` | `src/shipping/shipping.controller.ts:249` |
| `POST /shipping/delivery/:deliveryId/cancel-ghtk` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:549` | `src/shipping/shipping.controller.ts:288` |
| `POST /shipping/delivery/:deliveryId/cancel-lalamove` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:967` | `src/shipping/shipping.controller.ts:503` |
| `POST /shipping/delivery/:deliveryId/lalamove-priority-fee` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:987` | `src/shipping/shipping.controller.ts:494` |
| `POST /shipping/delivery/:deliveryId/push-ghtk` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:602`<br>`components/sales/SalesDeliveries.tsx:1801` | `src/shipping/shipping.controller.ts:279` |
| `POST /shipping/delivery/:deliveryId/push-lalamove` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:927`<br>`components/sales/SalesDeliveries.tsx:1838` | `src/shipping/shipping.controller.ts:427` |
| `POST /shipping/delivery/:deliveryId/sync-lalamove` | `PERM SALES:create \| INVENTORY:create` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:909` | `src/shipping/shipping.controller.ts:436` |
| `POST /shipping/ghtk/estimate-fee` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:473` | `src/shipping/shipping.controller.ts:273` |
| `POST /shipping/ghtk/parse-address` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:394` | `src/shipping/shipping.controller.ts:261` |
| `POST /shipping/lalamove/estimate-fee` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:872` | `src/shipping/shipping.controller.ts:421` |
| `POST /shipping/lalamove/geocode` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:815`<br>`components/sales/SalesDeliveries.tsx:841` | `src/shipping/shipping.controller.ts:409` |
| `POST /shipping/lalamove/quotation` | `PERM SALES:view \| INVENTORY:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:760` | `src/shipping/shipping.controller.ts:415` |
| `POST /shipping/test-connection` | `PERM SYSTEM:view` | `INVENTORY` | `components/sales/SalesDeliveries.tsx:222` | `src/shipping/shipping.controller.ts:255` |
| `POST /tasks` | `AUTH AUTH` | `CORE` | `components/QuickTaskModal.tsx:48` | `src/tasks/tasks.controller.ts:42` |
| `POST /upload/file` | `AUTH AUTH` | `CORE` | `components/common/AttachmentUpload.tsx:51` | `src/upload/upload.controller.ts:206` |
| `POST /upload/image` | `AUTH AUTH` | `CORE` | `components/sales/SalesComments.tsx:237` | `src/upload/upload.controller.ts:136` |
| `PUT /finance/transactions/:id` | `PERM FINANCE:update` | `FINANCE` | `components/sales/SalesPayments.tsx:86`<br>`components/sales/SalesPayments.tsx:155`<br>`components/sales/SalesPayments.tsx:221` | `src/finance/finance.controller.ts:34` |
| `PUT /sales/:id` | `PERM SALES:update` | `SALES` | `components/SalesOrderDetail.tsx:1032`<br>`components/SalesOrderDetail.tsx:1047`<br>`components/sales/SampleImagesTab.tsx:86`<br>`components/sales/ContractBuilderModal.tsx:514` | `src/sales/sales.controller.ts:293` |
| `PUT /sales/comment/:id` | `PERM SALES:update` | `SALES` | `components/sales/SalesComments.tsx:141` | `src/sales/sales.controller.ts:145` |
| `PUT /sales/delivery/:deliveryId` | `PERM SALES:update` | `SALES` | `components/sales/SalesDeliveries.tsx:1420`<br>`components/sales/SalesDeliveries.tsx:1726`<br>`components/sales/SalesDeliveries.tsx:1767`<br>`components/sales/SalesDeliveries.tsx:2422` | `src/sales/sales.controller.ts:177` |

Chưa ghép route core: `GET /zns/orders/~/latest-log`, `POST /zns/deliveries/~/send-notice`, `POST /sales/delivery/~/email`, `POST /zns/orders/~/send-confirmation`.

### SalesStrategyDashboard

Nguồn `frontend/src/pages/SalesStrategyDashboard.tsx`. Menu `/sales/strategy` · Quản trị, Kinh doanh, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/SalesStrategyDashboard.tsx:44` | `src/lookups/lookups.controller.ts:14` |
| `GET /sales/analytics` | `PERM SALES:view` | `SALES` | `pages/SalesStrategyDashboard.tsx:36` | `src/sales/sales.controller.ts:63` |
| `POST /sales/analytics/push-reminder` | `PERM SALES:view` | `SALES` | `pages/SalesStrategyDashboard.tsx:165` | `src/sales/sales.controller.ts:75` |

### SocialChannelsPage

Nguồn `frontend/src/pages/SocialChannelsPage.tsx`. Menu `/social/channels` · Quản trị.

Chưa ghép route core: `GET /social/channels`, `GET /social/channels/~/stats`, `PUT /social/channels/~`, `POST /social/channels`, `DELETE /social/channels/~`.

### SocialOrdersPage

Nguồn `frontend/src/pages/SocialOrdersPage.tsx`. Menu `/social/orders` · Quản trị.

Chưa ghép route core: `GET /social/orders`, `POST /social/orders/~/sync`.

### SubscriptionPage

Nguồn `frontend/src/pages/SubscriptionPage.tsx`. Menu `/subscription` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /system/subscription` | `AUTH AUTH` | `CORE` | `hooks/useSubscription.tsx:52`<br>`hooks/useSubscription.tsx:80` | `src/system/system-subscription.controller.ts:36` |

### SuppliersPage

Nguồn `frontend/src/pages/SuppliersPage.tsx`. Menu `/suppliers` · Quản trị, Kho, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /suppliers/:id` | `PERM INVENTORY:delete \| PURCHASE:delete` | `CORE` | `pages/SuppliersPage.tsx:62` | `src/suppliers/suppliers.controller.ts:50` |
| `DELETE /suppliers/material-price/:id` | `PERM INVENTORY:delete \| PURCHASE:delete` | `CORE` | `pages/SuppliersPage.tsx:129` | `src/suppliers/suppliers.controller.ts:64` |
| `GET /materials` | `PERM INVENTORY:view \| PURCHASE:view` | `INVENTORY` | `pages/SuppliersPage.tsx:44` | `src/materials/materials.controller.ts:17` |
| `GET /purchasing` | `PERM PURCHASE:view` | `INVENTORY` | `pages/SuppliersPage.tsx:90`<br>`pages/SuppliersPage.tsx:270` | `src/purchasing/purchasing.controller.ts:22` |
| `GET /suppliers` | `PERM INVENTORY:view \| PURCHASE:view` | `CORE` | `pages/SuppliersPage.tsx:41` | `src/suppliers/suppliers.controller.ts:24` |
| `GET /suppliers/:id` | `PERM INVENTORY:view \| PURCHASE:view` | `CORE` | `pages/SuppliersPage.tsx:107` | `src/suppliers/suppliers.controller.ts:30` |
| `GET /suppliers/:id/transactions` | `PERM INVENTORY:view \| PURCHASE:view` | `CORE` | `pages/SuppliersPage.tsx:101` | `src/suppliers/suppliers.controller.ts:37` |
| `GET /upload/list` | `PERM CMS:view` | `CORE` | `components/common/RichTextEditor.tsx:290` | `src/upload/upload.controller.ts:26` |
| `POST /finance/payment/bulk-po` | `PERM FINANCE:create` | `FINANCE` | `pages/SuppliersPage.tsx:332` | `src/finance/finance.controller.ts:99` |
| `POST /suppliers` | `PERM INVENTORY:create \| PURCHASE:create` | `CORE` | `pages/SuppliersPage.tsx:56` | `src/suppliers/suppliers.controller.ts:18` |
| `POST /suppliers/:id/material-price` | `PERM INVENTORY:create \| PURCHASE:create` | `CORE` | `pages/SuppliersPage.tsx:113` | `src/suppliers/suppliers.controller.ts:58` |
| `PUT /suppliers/:id` | `PERM INVENTORY:update \| PURCHASE:update` | `CORE` | `pages/SuppliersPage.tsx:55`<br>`pages/SuppliersPage.tsx:219` | `src/suppliers/suppliers.controller.ts:44` |

### SystemSettingsPage

Nguồn `frontend/src/pages/SystemSettingsPage.tsx`. Menu `/system/settings` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /system/api-tokens/:id` | `PERM USERS:delete` | `CORE` | `pages/SystemSettingsPage.tsx:2729` | `src/system/system.controller.ts:89` |
| `DELETE /system/email-templates/:id` | `PERM SYSTEM:delete` | `CORE` | `pages/SystemSettingsPage.tsx:2426` | `src/system/system.controller.ts:132` |
| `DELETE /system/templates/:id` | `PERM SYSTEM:delete` | `CORE` | `pages/SystemSettingsPage.tsx:903` | `src/system/system.controller.ts:119` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `components/system/ChatbotConfigTab.tsx:124` | `src/lookups/lookups.controller.ts:14` |
| `GET /shipping/config` | `PERM SYSTEM:view` | `INVENTORY` | `pages/SystemSettingsPage.tsx:1905` | `src/shipping/shipping.controller.ts:233` |
| `GET /shipping/lalamove/config` | `PERM SYSTEM:view` | `INVENTORY` | `pages/SystemSettingsPage.tsx:2094` | `src/shipping/shipping.controller.ts:369` |
| `GET /system/api-tokens` | `PERM USERS:view` | `CORE` | `pages/SystemSettingsPage.tsx:2710` | `src/system/system.controller.ts:73` |
| `GET /system/company` | `PUBLIC -` | `CORE` | `pages/SystemSettingsPage.tsx:245` | `src/system/system.controller.ts:32` |
| `GET /system/config/:key` | `PUBLIC -` | `CORE` | `pages/SystemSettingsPage.tsx:441`<br>`pages/SystemSettingsPage.tsx:442`<br>`pages/SystemSettingsPage.tsx:443`<br>`pages/SystemSettingsPage.tsx:444`<br>`pages/SystemSettingsPage.tsx:445`<br>`pages/SystemSettingsPage.tsx:854`<br>`pages/SystemSettingsPage.tsx:1128`<br>`pages/SystemSettingsPage.tsx:1129`<br>`pages/SystemSettingsPage.tsx:1130`<br>`pages/SystemSettingsPage.tsx:1268`<br>`pages/SystemSettingsPage.tsx:1269`<br>`pages/SystemSettingsPage.tsx:1270`<br>`pages/SystemSettingsPage.tsx:1409`<br>`pages/SystemSettingsPage.tsx:2821`<br>`pages/SystemSettingsPage.tsx:2854` | `src/system/system.controller.ts:97` |
| `GET /system/easyinvoice` | `PERM SYSTEM:view` | `CORE` | `pages/SystemSettingsPage.tsx:1808` | `src/system/system.controller.ts:51` |
| `GET /system/email-templates` | `PERM SYSTEM:view` | `CORE` | `pages/SystemSettingsPage.tsx:2405` | `src/system/system.controller.ts:124` |
| `GET /system/smtp` | `PERM SYSTEM:view` | `CORE` | `pages/SystemSettingsPage.tsx:1730` | `src/system/system.controller.ts:14` |
| `GET /system/so-project-template` | `PERM SYSTEM:view` | `CORE` | `pages/SystemSettingsPage.tsx:2526` | `src/system/system.controller.ts:155` |
| `GET /system/templates` | `PERM SYSTEM:view \| SALES:view` | `CORE` | `pages/SystemSettingsPage.tsx:866` | `src/system/system.controller.ts:111` |
| `GET /upload/list` | `PERM CMS:view` | `CORE` | `components/common/RichTextEditor.tsx:290` | `src/upload/upload.controller.ts:26` |
| `POST /shipping/config` | `PERM SYSTEM:create` | `INVENTORY` | `pages/SystemSettingsPage.tsx:1962` | `src/shipping/shipping.controller.ts:249` |
| `POST /shipping/lalamove/config` | `PERM SYSTEM:create` | `INVENTORY` | `pages/SystemSettingsPage.tsx:2163` | `src/shipping/shipping.controller.ts:391` |
| `POST /shipping/lalamove/test-connection` | `PERM SYSTEM:view` | `INVENTORY` | `pages/SystemSettingsPage.tsx:2122` | `src/shipping/shipping.controller.ts:397` |
| `POST /shipping/test-connection` | `PERM SYSTEM:view` | `INVENTORY` | `pages/SystemSettingsPage.tsx:1929` | `src/shipping/shipping.controller.ts:255` |
| `POST /system/api-tokens` | `PERM USERS:create` | `CORE` | `pages/SystemSettingsPage.tsx:2720` | `src/system/system.controller.ts:81` |
| `POST /system/company` | `PERM SYSTEM:create` | `CORE` | `pages/SystemSettingsPage.tsx:267` | `src/system/system.controller.ts:38` |
| `POST /system/config` | `PERM SYSTEM:update` | `CORE` | `pages/SystemSettingsPage.tsx:467`<br>`pages/SystemSettingsPage.tsx:472`<br>`pages/SystemSettingsPage.tsx:506`<br>`pages/SystemSettingsPage.tsx:523`<br>`pages/SystemSettingsPage.tsx:879`<br>`pages/SystemSettingsPage.tsx:1148`<br>`pages/SystemSettingsPage.tsx:1153`<br>`pages/SystemSettingsPage.tsx:1288`<br>`pages/SystemSettingsPage.tsx:1293`<br>`pages/SystemSettingsPage.tsx:1432`<br>`pages/SystemSettingsPage.tsx:2829`<br>`pages/SystemSettingsPage.tsx:2862` | `src/system/system.controller.ts:104` |
| `POST /system/easyinvoice` | `PERM SYSTEM:create` | `CORE` | `pages/SystemSettingsPage.tsx:1823` | `src/system/system.controller.ts:57` |
| `POST /system/email-templates` | `PERM SYSTEM:create` | `CORE` | `pages/SystemSettingsPage.tsx:2417` | `src/system/system.controller.ts:128` |
| `POST /system/smtp` | `PERM SYSTEM:create` | `CORE` | `pages/SystemSettingsPage.tsx:1764` | `src/system/system.controller.ts:20` |
| `POST /system/smtp/test` | `PERM SYSTEM:create` | `CORE` | `pages/SystemSettingsPage.tsx:1744` | `src/system/system.controller.ts:26` |
| `POST /system/so-project-template` | `PERM SYSTEM:create` | `CORE` | `pages/SystemSettingsPage.tsx:2537` | `src/system/system.controller.ts:159` |
| `POST /system/templates` | `PERM SYSTEM:create` | `CORE` | `pages/SystemSettingsPage.tsx:894` | `src/system/system.controller.ts:115` |
| `POST /upload/image` | `AUTH AUTH` | `CORE` | `pages/SystemSettingsPage.tsx:501`<br>`components/system/ChatbotConfigTab.tsx:156` | `src/upload/upload.controller.ts:136` |

Chưa ghép route core: `GET /zns/config`, `GET /zns/logs`, `POST /zns/config`, `POST /zns/refresh-token`, `POST /zns/test-connection`, `GET /chatbot/admin/config`, `GET /chatbot/admin/status`, `PUT /chatbot/admin/config`, `GET /alerts/settings`, `GET /alerts/runs`, `PUT /alerts/settings`, `POST /alerts/run`.

### TasksPage

Nguồn `frontend/src/pages/TasksPage.tsx`. Không có mục menu trực tiếp trong App.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /tasks/:id` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:126` | `src/tasks/tasks.controller.ts:54` |
| `GET /lookups/projects` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:51` | `src/lookups/lookups.controller.ts:58` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:50` | `src/lookups/lookups.controller.ts:14` |
| `GET /tasks` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:49` | `src/tasks/tasks.controller.ts:24` |
| `POST /tasks` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:117` | `src/tasks/tasks.controller.ts:42` |
| `PUT /tasks/:id` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:114` | `src/tasks/tasks.controller.ts:48` |

### TikTokCommentsPage

Nguồn `frontend/src/pages/TikTokCommentsPage.tsx`. Không có mục menu trực tiếp trong App.

Chưa ghép route core: `GET /tiktok/comments`, `GET /tiktok/comments/stats`, `GET /tiktok/auth/channels`, `POST /tiktok/comments/sync`, `POST /tiktok/comments/~/reply`.

### TikTokInboxPage

Nguồn `frontend/src/pages/TikTokInboxPage.tsx`. Không có mục menu trực tiếp trong App.

Chưa ghép route core: `GET /tiktok/inbox/conversations`, `GET /tiktok/inbox/stats`, `POST /tiktok/inbox/sync`, `POST /tiktok/inbox/conversations/~/sync`, `GET /tiktok/inbox/conversations/~/messages`, `POST /tiktok/inbox/conversations/~/reply`.

### UploadPage

Nguồn `frontend/src/pages/UploadPage.tsx`. Menu `/upload` · Quản trị, Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /upload/template/:type` | `AUTH AUTH` | `CORE` | `components/ExcelUploadModal.tsx:23` | `src/upload/upload.controller.ts:274` |
| `POST /upload/boms` | `PERM INVENTORY:create \| PRODUCT:create` | `CORE` | `components/ExcelUploadModal.tsx:43` | `src/upload/upload.controller.ts:162` |
| `POST /upload/combos` | `PERM PRODUCT:create` | `CORE` | `components/ExcelUploadModal.tsx:43` | `src/upload/upload.controller.ts:170` |
| `POST /upload/customers` | `PERM SALES:create` | `CORE` | `components/ExcelUploadModal.tsx:43` | `src/upload/upload.controller.ts:179` |
| `POST /upload/materials` | `PERM INVENTORY:create \| PRODUCT:create` | `CORE` | `components/ExcelUploadModal.tsx:43` | `src/upload/upload.controller.ts:125` |
| `POST /upload/products` | `PERM PRODUCT:create` | `CORE` | `components/ExcelUploadModal.tsx:43` | `src/upload/upload.controller.ts:144` |
| `POST /upload/sales` | `PERM SALES:create` | `CORE` | `components/ExcelUploadModal.tsx:43` | `src/upload/upload.controller.ts:197` |
| `POST /upload/suppliers` | `PERM INVENTORY:create` | `CORE` | `components/ExcelUploadModal.tsx:43` | `src/upload/upload.controller.ts:188` |

### UserGroupsPage

Nguồn `frontend/src/pages/UserGroupsPage.tsx`. Menu `/users/groups` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /auth/permission-catalog` | `AUTH AUTH` | `CORE` | `pages/UserGroupsPage.tsx:37` | `src/auth/auth.controller.ts:73` |
| `GET /users/groups` | `PERM USERS:view` | `CORE` | `pages/UserGroupsPage.tsx:26` | `src/users/users.controller.ts:102` |
| `POST /users/groups` | `PERM USERS:create` | `CORE` | `pages/UserGroupsPage.tsx:123` | `src/users/users.controller.ts:116` |
| `POST /users/groups/:id/permissions` | `PERM USERS:create` | `CORE` | `pages/UserGroupsPage.tsx:120` | `src/users/users.controller.ts:124` |

### UsersPage

Nguồn `frontend/src/pages/UsersPage.tsx`. Menu `/users` · Quản trị.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /system/subscription` | `AUTH AUTH` | `CORE` | `hooks/useSubscription.tsx:52`<br>`hooks/useSubscription.tsx:80` | `src/system/system-subscription.controller.ts:36` |
| `GET /users` | `AUTH AUTH` | `CORE` | `pages/UsersPage.tsx:36` | `src/users/users.controller.ts:37` |
| `GET /users/groups` | `PERM USERS:view` | `CORE` | `pages/UsersPage.tsx:37` | `src/users/users.controller.ts:102` |
| `GET /users/online` | `AUTH AUTH` | `CORE` | `pages/UsersPage.tsx:26` | `src/users/users.controller.ts:54` |
| `POST /users` | `PERM USERS:create` | `CORE` | `pages/UsersPage.tsx:60` | `src/users/users.controller.ts:69` |
| `POST /users/:id/change-password` | `AUTH AUTH` | `CORE` | `pages/UsersPage.tsx:112` | `src/users/users.controller.ts:90` |
| `PUT /users/:id` | `PERM USERS:update` | `CORE` | `pages/UsersPage.tsx:56` | `src/users/users.controller.ts:76` |

### WebsiteProductsPage

Nguồn `frontend/src/pages/WebsiteProductsPage.tsx`. Menu `/website-products` · Quản trị, Mua hàng, Sản xuất.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `GET /products` | `PERM PRODUCT:view \| PURCHASE:view \| PRODUCTION:view \| SALES:view \| INVENTORY:view` | `CORE` | `pages/WebsiteProductsPage.tsx:40` | `src/products/products.controller.ts:59` |
| `PUT /products/:id` | `PERM PRODUCT:update` | `CORE` | `pages/WebsiteProductsPage.tsx:51`<br>`pages/WebsiteProductsPage.tsx:65`<br>`pages/WebsiteProductsPage.tsx:78` | `src/products/products.controller.ts:141` |

### WorkSpacePage

Nguồn `frontend/src/pages/WorkSpacePage.tsx`. Menu `/workspace` · Quản trị, Kinh doanh, Kho, Mua hàng, Sản xuất, Kế toán, Nhân sự.

| API backend | Tier / quyền | Gói | Vị trí frontend | Backend |
| --- | --- | --- | --- | --- |
| `DELETE /tasks/:id` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:126` | `src/tasks/tasks.controller.ts:54` |
| `GET /discussions` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionsPage.tsx:71` | `src/discussions/discussions.controller.ts:33` |
| `GET /lookups/projects` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:51` | `src/lookups/lookups.controller.ts:58` |
| `GET /lookups/users` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:50`<br>`pages/DiscussionsPage.tsx:46` | `src/lookups/lookups.controller.ts:14` |
| `GET /me/entitlements` | `AUTH AUTH` | `CORE` | `hooks/useEntitlements.ts:61`<br>`hooks/useEntitlements.ts:112` | `src/common/packages/me-entitlements.controller.ts:59` |
| `GET /tasks` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:49` | `src/tasks/tasks.controller.ts:24` |
| `GET /upload/list` | `PERM CMS:view` | `CORE` | `components/common/RichTextEditor.tsx:290` | `src/upload/upload.controller.ts:26` |
| `GET /users/groups` | `PERM USERS:view` | `CORE` | `pages/DiscussionsPage.tsx:45` | `src/users/users.controller.ts:102` |
| `POST /discussions` | `AUTH AUTH` | `PROJECTS` | `pages/DiscussionsPage.tsx:111` | `src/discussions/discussions.controller.ts:56` |
| `POST /tasks` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:117` | `src/tasks/tasks.controller.ts:42` |
| `PUT /tasks/:id` | `AUTH AUTH` | `CORE` | `pages/TasksPage.tsx:114` | `src/tasks/tasks.controller.ts:48` |

## Lời gọi chưa ghép với inventory core

Các API AI, thiết kế, chatbot, social/TikTok, ZNS và báo cáo in cần đối chiếu hợp đồng add-on ở môi trường lắp đặt. Các URL core chưa ghép cần xác nhận bằng hợp đồng route, middleware hoặc cấu hình gateway. Chưa có căn cứ tính các dòng này là 403 do RBAC.

| Frontend | Lời gọi | Màn hình |
| --- | --- | --- |
| `frontend/src/components/AiPricingModal.tsx:33` | `POST '/ai/pricing'` | PriceListPage |
| `frontend/src/components/crm/CustomerPortrait360Tab.tsx:111` | `POST '/ai/customer-360-summary'` | CustomersPage |
| `frontend/src/components/crm/LeadCarePanel.tsx:68` | `POST `/ai/suggest-reply`` | CustomersPage, DashboardPage |
| `frontend/src/components/dashboard/AlertsSummaryWidget.tsx:52` | `GET '/alerts/summary'` | DashboardPage |
| `frontend/src/components/designs/DesignDashboard.tsx:26` | `GET '/designs/orders'` | DesignManagementPage |
| `frontend/src/components/designs/DesignOrderDetail.tsx:43` | `GET `/designs/orders/${orderId}`` | DesignManagementPage |
| `frontend/src/components/designs/DesignOrderDetail.tsx:53` | `PUT `/designs/orders/${orderId}/status`` | DesignManagementPage |
| `frontend/src/components/designs/DesignOrderDetail.tsx:74` | `PUT `/designs/orders/${orderId}`` | DesignManagementPage |
| `frontend/src/components/designs/DesignOrderForm.tsx:38` | `PUT `/designs/orders/${initialValues.id}`` | DesignManagementPage |
| `frontend/src/components/designs/DesignOrderForm.tsx:41` | `POST '/designs/orders'` | DesignManagementPage |
| `frontend/src/components/designs/DesignOrderList.tsx:28` | `GET '/designs/orders'` | DesignManagementPage |
| `frontend/src/components/designs/DesignOrderList.tsx:38` | `DELETE `/designs/orders/${id}`` | DesignManagementPage |
| `frontend/src/components/designs/PrintSheetManager.tsx:20` | `GET '/designs/orders?status=SENT_TO_PRINT,PRINTING,PRINT_DONE'` | DesignManagementPage |
| `frontend/src/components/documents/documentScanApi.ts:43` | `POST '/ai/documents'` | AlertsPage, FinancePage, InventoryPage, PurchasingPage |
| `frontend/src/components/documents/documentScanApi.ts:71` | `GET `/ai/documents/${id}`` | AlertsPage, FinancePage, InventoryPage, PurchasingPage |
| `frontend/src/components/documents/documentScanApi.ts:86` | `PATCH `/ai/documents/${id}`` | AlertsPage, FinancePage, InventoryPage, PurchasingPage |
| `frontend/src/components/documents/documentScanApi.ts:98` | `POST `/ai/documents/${id}/link`` | AlertsPage, FinancePage, InventoryPage, PurchasingPage |
| `frontend/src/components/documents/documentScanApi.ts:113` | `GET '/ai/documents/by-ref'` | AlertsPage, FinancePage, InventoryPage, PurchasingPage |
| `frontend/src/components/documents/documentScanApi.ts:130` | `GET `/ai/documents/${id}/file`` | AlertsPage, FinancePage, InventoryPage, PurchasingPage |
| `frontend/src/components/planning/PfoDetailTabs.tsx:735` | `PUT `/purchasing/po/${selectedPoGc.id}/semi-finished-products`` | PlanningPage |
| `frontend/src/components/production/UnifiedDesignWorkflow.tsx:354` | `GET '/designs/print-designs'` | DesignManagementPage, ProductsPage |
| `frontend/src/components/production/UnifiedDesignWorkflow.tsx:409` | `PUT `/designs/print-designs/${initialMarker.id}`` | DesignManagementPage, ProductsPage |
| `frontend/src/components/production/UnifiedDesignWorkflow.tsx:413` | `POST '/designs/print-designs'` | DesignManagementPage, ProductsPage |
| `frontend/src/components/production/UnifiedDesignWorkflow.tsx:637` | `GET `/designs/print-designs?product_id=${selectedItem.product_id}`` | DesignManagementPage, ProductsPage |
| `frontend/src/components/production/UnifiedDesignWorkflow.tsx:1023` | `GET `/designs/orders/${r.design_order_id}`` | DesignManagementPage, ProductsPage |
| `frontend/src/components/products/ProductPatternTab.tsx:45` | `GET `/designs/print-designs?category_id=${editingItem.category_id}`` | ProductsPage |
| `frontend/src/components/products/ProductPatternTab.tsx:65` | `POST '/designs/print-designs'` | ProductsPage |
| `frontend/src/components/products/ProductPatternTab.tsx:76` | `GET `/designs/print-designs?product_id=${editingItem.id}`` | ProductsPage |
| `frontend/src/components/sales/SalesDeliveries.tsx:1420` | `POST `/zns/deliveries/${selectedDeliveryForZns.id}/send-notice`` | CrmPage, SalesPage |
| `frontend/src/components/sales/SalesDeliveries.tsx:2544` | `POST `/sales/delivery/${r.id}/email`` | CrmPage, SalesPage |
| `frontend/src/components/sales/SendZnsModal.tsx:37` | `GET `/zns/orders/${order.id}/latest-log`` | CrmPage, SalesPage |
| `frontend/src/components/sales/SendZnsModal.tsx:58` | `POST `/zns/orders/${order.id}/send-confirmation`` | CrmPage, SalesPage |
| `frontend/src/components/SalesOrderDetail.tsx:680` | `GET `/zns/orders/${initialData.id}/latest-log`` | CrmPage, SalesPage |
| `frontend/src/components/SalesOrderDetail.tsx:2196` | `GET `/zns/orders/${initialData.id}/latest-log`` | CrmPage, SalesPage |
| `frontend/src/components/settings/AlertAdminSettingsTab.tsx:70` | `GET '/alerts/settings'` | SystemSettingsPage |
| `frontend/src/components/settings/AlertAdminSettingsTab.tsx:116` | `GET '/alerts/runs?limit=15'` | SystemSettingsPage |
| `frontend/src/components/settings/AlertAdminSettingsTab.tsx:168` | `PUT '/alerts/settings'` | SystemSettingsPage |
| `frontend/src/components/settings/AlertAdminSettingsTab.tsx:191` | `POST '/alerts/run'` | SystemSettingsPage |
| `frontend/src/components/settings/AlertUserPrefsTab.tsx:35` | `GET '/alerts/prefs'` | ProfilePage |
| `frontend/src/components/settings/AlertUserPrefsTab.tsx:70` | `PUT '/alerts/prefs'` | ProfilePage |
| `frontend/src/components/settings/ZnsConfigTab.tsx:22` | `GET '/zns/config'` | SystemSettingsPage |
| `frontend/src/components/settings/ZnsConfigTab.tsx:47` | `GET '/zns/logs?limit=25'` | SystemSettingsPage |
| `frontend/src/components/settings/ZnsConfigTab.tsx:64` | `POST '/zns/config'` | SystemSettingsPage |
| `frontend/src/components/settings/ZnsConfigTab.tsx:77` | `POST '/zns/refresh-token'` | SystemSettingsPage |
| `frontend/src/components/settings/ZnsConfigTab.tsx:94` | `POST '/zns/test-connection'` | SystemSettingsPage |
| `frontend/src/components/system/ChatbotConfigTab.tsx:122` | `GET '/chatbot/admin/config'` | SystemSettingsPage |
| `frontend/src/components/system/ChatbotConfigTab.tsx:123` | `GET '/chatbot/admin/status'` | SystemSettingsPage |
| `frontend/src/components/system/ChatbotConfigTab.tsx:194` | `PUT '/chatbot/admin/config'` | SystemSettingsPage |
| `frontend/src/components/system/ChatbotConfigTab.tsx:199` | `GET '/chatbot/admin/status'` | SystemSettingsPage |
| `frontend/src/pages/ActivatePage.tsx:56` | `POST '/auth/activate'` | ActivatePage |
| `frontend/src/pages/AiDashboardPage.tsx:17` | `GET '/ai/analytics'` | AiDashboardPage |
| `frontend/src/pages/AiDashboardPage.tsx:18` | `GET '/ai/proactive'` | AiDashboardPage |
| `frontend/src/pages/AlertsPage.tsx:126` | `GET '/alerts'` | AlertsPage |
| `frontend/src/pages/AlertsPage.tsx:155` | `POST `/alerts/${id}/acknowledge`` | AlertsPage |
| `frontend/src/pages/AlertsPage.tsx:171` | `POST `/alerts/${id}/snooze`` | AlertsPage |
| `frontend/src/pages/chatbot/ChatbotInboxPage.tsx:140` | `GET '/chatbot/admin/inbox/outbox'` | ChatbotInboxPage |
| `frontend/src/pages/chatbot/ChatbotInboxPage.tsx:151` | `POST '/chatbot/admin/inbox/outbox/run'` | ChatbotInboxPage |
| `frontend/src/pages/chatbot/ChatbotInboxPage.tsx:171` | `GET '/chatbot/admin/inbox/conversations'` | ChatbotInboxPage |
| `frontend/src/pages/chatbot/ChatbotInboxPage.tsx:192` | `GET `/chatbot/admin/inbox/conversations/${convId}`` | ChatbotInboxPage |
| `frontend/src/pages/chatbot/ChatbotInboxPage.tsx:239` | `POST `/chatbot/admin/inbox/conversations/${selectedId}/take`` | ChatbotInboxPage |
| `frontend/src/pages/chatbot/ChatbotInboxPage.tsx:252` | `POST `/chatbot/admin/inbox/conversations/${selectedId}/release`` | ChatbotInboxPage |
| `frontend/src/pages/chatbot/ChatbotInboxPage.tsx:266` | `POST `/chatbot/admin/inbox/conversations/${selectedId}/messages`` | ChatbotInboxPage |
| `frontend/src/pages/chatbot/ChatbotRequestsPage.tsx:137` | `GET '/chatbot/admin/inbox/requests'` | ChatbotRequestsPage |
| `frontend/src/pages/chatbot/ChatbotRequestsPage.tsx:157` | `GET `/chatbot/admin/inbox/requests/${reqId}`` | ChatbotRequestsPage |
| `frontend/src/pages/chatbot/ChatbotRequestsPage.tsx:198` | `PUT `/chatbot/admin/inbox/requests/${detail.id}`` | ChatbotRequestsPage |
| `frontend/src/pages/ManufacturersPage.tsx:106` | `GET `/suppliers/${id}/prices`` | ManufacturersPage |
| `frontend/src/pages/ManufacturersPage.tsx:149` | `DELETE `/suppliers/price/${priceId}`` | ManufacturersPage |
| `frontend/src/pages/PriceListPage.tsx:103` | `GET `/products/${prod.value}/sku`` | PriceListPage |
| `frontend/src/pages/PrintReportDashboard.tsx:24` | `GET '/reports/print-production'` | PrintReportDashboard |
| `frontend/src/pages/PurchasingPage.tsx:118` | `GET `/designs/print-designs`` | PurchasingPage |
| `frontend/src/pages/PurchasingPage.tsx:124` | `PUT `/purchasing/${id}/status`` | PurchasingPage |
| `frontend/src/pages/PurchasingPage.tsx:290` | `GET `/planning/${pfoId}`` | PurchasingPage |
| `frontend/src/pages/PurchasingPage.tsx:1859` | `GET `/designs/print-designs`` | PurchasingPage |
| `frontend/src/pages/SocialChannelsPage.tsx:31` | `GET '/social/channels'` | SocialChannelsPage |
| `frontend/src/pages/SocialChannelsPage.tsx:35` | `GET `/social/channels/${channel.id}/stats`` | SocialChannelsPage |
| `frontend/src/pages/SocialChannelsPage.tsx:51` | `PUT `/social/channels/${editingItem.id}`` | SocialChannelsPage |
| `frontend/src/pages/SocialChannelsPage.tsx:54` | `POST '/social/channels'` | SocialChannelsPage |
| `frontend/src/pages/SocialChannelsPage.tsx:66` | `DELETE `/social/channels/${id}`` | SocialChannelsPage |
| `frontend/src/pages/SocialOrdersPage.tsx:45` | `GET url` | SocialOrdersPage |
| `frontend/src/pages/SocialOrdersPage.tsx:59` | `POST `/social/orders/${orderId}/sync`` | SocialOrdersPage |
| `frontend/src/pages/TikTokCommentsPage.tsx:70` | `GET '/tiktok/comments'` | MarketingPage, TikTokCommentsPage |
| `frontend/src/pages/TikTokCommentsPage.tsx:71` | `GET '/tiktok/comments/stats'` | MarketingPage, TikTokCommentsPage |
| `frontend/src/pages/TikTokCommentsPage.tsx:72` | `GET '/tiktok/auth/channels'` | MarketingPage, TikTokCommentsPage |
| `frontend/src/pages/TikTokCommentsPage.tsx:94` | `POST '/tiktok/comments/sync'` | MarketingPage, TikTokCommentsPage |
| `frontend/src/pages/TikTokCommentsPage.tsx:112` | `POST `/tiktok/comments/${selectedComment.id}/reply`` | MarketingPage, TikTokCommentsPage |
| `frontend/src/pages/TikTokInboxPage.tsx:64` | `GET '/tiktok/inbox/conversations'` | MarketingPage, TikTokInboxPage |
| `frontend/src/pages/TikTokInboxPage.tsx:65` | `GET '/tiktok/inbox/stats'` | MarketingPage, TikTokInboxPage |
| `frontend/src/pages/TikTokInboxPage.tsx:78` | `POST '/tiktok/inbox/sync'` | MarketingPage, TikTokInboxPage |
| `frontend/src/pages/TikTokInboxPage.tsx:92` | `POST `/tiktok/inbox/conversations/${conv.id}/sync`` | MarketingPage, TikTokInboxPage |
| `frontend/src/pages/TikTokInboxPage.tsx:93` | `GET `/tiktok/inbox/conversations/${conv.id}/messages`` | MarketingPage, TikTokInboxPage |
| `frontend/src/pages/TikTokInboxPage.tsx:98` | `GET `/tiktok/inbox/conversations/${conv.id}/messages`` | MarketingPage, TikTokInboxPage |
| `frontend/src/pages/TikTokInboxPage.tsx:111` | `POST `/tiktok/inbox/conversations/${selectedConv.id}/reply`` | MarketingPage, TikTokInboxPage |
| `frontend/src/pages/TikTokInboxPage.tsx:116` | `GET `/tiktok/inbox/conversations/${selectedConv.id}/messages`` | MarketingPage, TikTokInboxPage |

## Khoảng trống kiểm thử role matrix

So sánh method + route đã chuẩn hóa với `mainApis` và `deniedApis`. Hai mảng hiện chỉ chạy GET. Kiểm thử riêng `lookupApis` tiếp tục bao phủ lookup theo nhóm và được giữ ngoài danh sách dưới. Dòng dự kiến cho phép nên bổ sung vào `mainApis` khi có fixture thích hợp. Dòng phải chặn nên thêm vào `deniedApis` hoặc kiểm thử tích hợp riêng theo method. Các GET hiện nằm ở phía đối diện quyền dự kiến được đánh dấu để kiểm tra lại.

### Quản trị

| API | Trang | Đề xuất kỳ vọng |
| --- | --- | --- |
| `DELETE /announcements/:id` | AnnouncementsPage | Cho qua RBAC |
| `DELETE /categories/:id` | CategoriesPage | Cho qua RBAC |
| `DELETE /customers/:id` | CrmPage, CustomersPage | Cho qua RBAC |
| `DELETE /discussions/:id` | DiscussionDetailPage | Cho qua RBAC |
| `DELETE /discussions/comments/:commentId` | DiscussionDetailPage | Cho qua RBAC |
| `DELETE /finance/categories/:id` | FinancePage | Cho qua RBAC |
| `DELETE /finance/transactions/:id` | CrmPage, FinancePage, PurchasingPage, SalesPage | Cho qua RBAC |
| `DELETE /hr/assets/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/attendances/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/employees/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/leaves/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/payslips/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/recruitment/jobs/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/review-campaigns/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/review-questions/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/shifts/:id` | HRPage | Cho qua RBAC |
| `DELETE /inventory/goods-issue/:id` | InventoryPage, PlanningPage, PurchasingPage | Cho qua RBAC |
| `DELETE /inventory/goods-receipt/:id` | InventoryPage | Cho qua RBAC |
| `DELETE /inventory/samples/transactions/:id` | SampleInventoryPage | Cho qua RBAC |
| `DELETE /inventory/shipping-carriers/:id` | InventoryPage | Cho qua RBAC |
| `DELETE /marketing/campaigns/:id` | MarketingPage | Cho qua RBAC |
| `DELETE /materials/:id` | MaterialsPage | Cho qua RBAC |
| `DELETE /planning/pfo/:id` | PlanningPage | Cho qua RBAC |
| `DELETE /processes/:id` | ProcessesPage | Cho qua RBAC |
| `DELETE /products/:id` | CombosPage, ProductsPage | Cho qua RBAC |
| `DELETE /products/packing-specs/:id` | PackingSpecsPage | Cho qua RBAC |
| `DELETE /projects/:id` | ProjectsPage | Cho qua RBAC |
| `DELETE /projects/milestones/:milestoneId` | ProjectDetailPage | Cho qua RBAC |
| `DELETE /public/portal/quote/:uuid/comment/:commentId` | PortalQuotePage | Cho qua RBAC |
| `DELETE /purchasing/:id` | PurchasingPage | Cho qua RBAC |
| `DELETE /purchasing/pooled/all` | PurchasingPage | Cho qua RBAC |
| `DELETE /qc/:id` | QCPage | Cho qua RBAC |
| `DELETE /qc/defects/:defectId` | QCPage | Cho qua RBAC |
| `DELETE /sales/:id` | CrmPage, SalesPage | Cho qua RBAC |
| `DELETE /sales/:id/checklist/:itemId` | CrmPage, SalesPage | Cho qua RBAC |
| `DELETE /sales/:id/vat-invoice/:ikey` | CrmPage, SalesPage | Cho qua RBAC |
| `DELETE /sales/delivery/:deliveryId` | CrmPage, SalesPage | Cho qua RBAC |
| `DELETE /sales/promotions/:id` | PromotionPage | Cho qua RBAC |
| `DELETE /sales/quote/:id` | CrmPage | Cho qua RBAC |
| `DELETE /suppliers/:id` | ManufacturersPage, SuppliersPage | Cho qua RBAC |
| `DELETE /suppliers/material-price/:id` | SuppliersPage | Cho qua RBAC |
| `DELETE /system/api-tokens/:id` | SystemSettingsPage | Cho qua RBAC |
| `DELETE /system/email-templates/:id` | SystemSettingsPage | Cho qua RBAC |
| `DELETE /system/templates/:id` | SystemSettingsPage | Cho qua RBAC |
| `DELETE /tasks/:id` | TasksPage, WorkSpacePage | Cho qua RBAC |
| `DELETE /upload/files/:filename` | CrmPage, PurchasingPage, SalesPage | Cho qua RBAC |
| `GET /announcements` | AnnouncementsPage | Cho qua RBAC |
| `GET /auth/permission-catalog` | UserGroupsPage | Cho qua RBAC |
| `GET /auth/rbac/report` | RbacLogPage | Cho qua RBAC |
| `GET /auth/rbac/unclassified` | RbacLogPage | Cho qua RBAC |
| `GET /categories` | CategoriesPage, PackingSpecsPage, PlanningPage, ProductsPage | Cho qua RBAC |
| `GET /customers/:id/comments` | CustomersPage, DashboardPage | Cho qua RBAC |
| `GET /customers/:id/portrait-360` | CustomersPage | Cho qua RBAC |
| `GET /discussions/:id` | DiscussionDetailPage | Cho qua RBAC |
| `GET /finance/cash-flow/alerts` | FinancePage | Cho qua RBAC |
| `GET /finance/cash-flow/chart` | FinancePage | Cho qua RBAC |
| `GET /finance/cash-flow/payables` | FinancePage | Cho qua RBAC |
| `GET /finance/cash-flow/receivables` | FinancePage | Cho qua RBAC |
| `GET /finance/cash-flow/summary` | FinancePage | Cho qua RBAC |
| `GET /finance/history/:refCode` | PurchasingPage | Cho qua RBAC |
| `GET /finance/report` | FinancePage | Cho qua RBAC |
| `GET /hr/me` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/assets` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/attendances` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/balance` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/payslips` | ProfilePage | Cho qua RBAC |
| `GET /hr/recruitment/assessments/:candidateId` | HRPage | Cho qua RBAC |
| `GET /inventory/goods-issue/unlinked/:pfoId` | PurchasingPage | Cho qua RBAC |
| `GET /inventory/samples/stocks` | SampleInventoryPage | Cho qua RBAC |
| `GET /inventory/samples/transactions` | SampleInventoryPage | Cho qua RBAC |
| `GET /inventory/supplier-stocks/:supplierId` | ManufacturersPage | Cho qua RBAC |
| `GET /marketing/campaigns` | MarketingPage | Cho qua RBAC |
| `GET /marketing/dashboard` | MarketingPage | Cho qua RBAC |
| `GET /marketing/segments` | MarketingPage | Cho qua RBAC |
| `GET /me/entitlements` | AlertsPage, DashboardPage, FinancePage, HelpPage, InventoryPage, PurchasingPage, WorkSpacePage | Cho qua RBAC |
| `GET /planning/booking-stats` | ProductsPage | Cho qua RBAC |
| `GET /planning/bookings/:sku` | ProductsPage | Cho qua RBAC |
| `GET /planning/demand/gc` | PlanningPage | Cho qua RBAC |
| `GET /planning/demand/npl` | PlanningPage | Cho qua RBAC |
| `GET /processes` | ManufacturersPage, ProcessesPage, ProductsPage | Cho qua RBAC |
| `GET /products/:id` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/logistics` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/pattern` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/sales-history` | ProductsPage | Cho qua RBAC |
| `GET /products/:sku/boms` | ProductsPage, PurchasingPage | Cho qua RBAC |
| `GET /products/combo/:sku` | CombosPage, CrmPage, ProductsPage, PurchasingPage, SalesPage | Cho qua RBAC |
| `GET /products/packing-specs` | CrmPage, PackingSpecsPage, SalesPage | Cho qua RBAC |
| `GET /public/meta` | LoginPage | Cho qua RBAC |
| `GET /public/portal/dashboard/:slug` | PortalDashboardPage | Cho qua RBAC |
| `GET /public/portal/product-stats/:slug` | PortalDashboardPage | Cho qua RBAC |
| `GET /public/portal/promotion/:slug/:id` | PortalDashboardPage | Cho qua RBAC |
| `GET /public/portal/quote/:uuid` | PortalQuotePage | Cho qua RBAC |
| `GET /public/proxy-image` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /public/recruitment/portal/:token` | PortalRecruitmentPage | Cho qua RBAC |
| `GET /purchasing/:id/outsourcing-materials` | PurchasingPage | Cho qua RBAC |
| `GET /purchasing/:id/payment-history` | PurchasingPage | Cho qua RBAC |
| `GET /purchasing/portal/:uuid` | PortalPurchasePage | Cho qua RBAC |
| `GET /purchasing/supplier-portal/:uuid` | PortalSupplierDashboard | Cho qua RBAC |
| `GET /purchasing/supplier-portal/:uuid/outsourcing-materials/:poId` | PortalSupplierDashboard | Cho qua RBAC |
| `GET /qc` | QCPage | Cho qua RBAC |
| `GET /qc/:id` | QCPage | Cho qua RBAC |
| `GET /sales/:code/payment-history` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/activities` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/checklist` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/comments` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/deliveries` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/easyinvoice-pdf` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/revisions` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/vat-invoice-status` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/analytics` | BodDashboard, SalesStrategyDashboard | Cho qua RBAC |
| `GET /sales/price-lists` | PriceListPage | Cho qua RBAC |
| `GET /sales/price-lists/:id/rules` | PriceListPage | Cho qua RBAC |
| `GET /sales/promotions` | PromotionPage | Cho qua RBAC |
| `GET /shipping/config` | CrmPage, SalesPage, SystemSettingsPage | Cho qua RBAC |
| `GET /shipping/deliveries` | DeliveriesManagementPage | Cho qua RBAC |
| `GET /shipping/delivery/:deliveryId/lalamove-order/:orderId` | DeliveriesManagementPage | Cho qua RBAC |
| `GET /shipping/delivery/:deliveryId/tracking` | CrmPage, DeliveriesManagementPage, SalesPage | Cho qua RBAC |
| `GET /shipping/ghtk/pick-addresses` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /shipping/lalamove/config` | CrmPage, SalesPage, SystemSettingsPage | Cho qua RBAC |
| `GET /suppliers` | ManufacturersPage, ProductsPage, SuppliersPage | Cho qua RBAC |
| `GET /suppliers/:id` | SuppliersPage | Cho qua RBAC |
| `GET /suppliers/:id/transactions` | SuppliersPage | Cho qua RBAC |
| `GET /system/api-tokens` | SystemSettingsPage | Cho qua RBAC |
| `GET /system/config/:key` | CrmPage, PosPage, ProductsPage, SalesPage, SystemSettingsPage | Cho qua RBAC |
| `GET /system/easyinvoice` | SystemSettingsPage | Cho qua RBAC |
| `GET /system/email-templates` | SystemSettingsPage | Cho qua RBAC |
| `GET /system/seller-info` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /system/smtp` | SystemSettingsPage | Cho qua RBAC |
| `GET /system/so-project-template` | SystemSettingsPage | Cho qua RBAC |
| `GET /system/subscription` | SubscriptionPage, UsersPage | Cho qua RBAC |
| `GET /tasks/:id/logs` | ProjectDetailPage | Cho qua RBAC |
| `GET /upload/list` | CustomersPage, DiscussionDetailPage, DiscussionsPage, HRPage, BodFollowUpPage, SuppliersPage, SystemSettingsPage, WorkSpacePage | Cho qua RBAC |
| `GET /upload/template/:type` | UploadPage | Cho qua RBAC |
| `POST /announcements` | AnnouncementsPage | Cho qua RBAC |
| `POST /auth/login` | LoginPage | Cho qua RBAC |
| `POST /categories` | CategoriesPage | Cho qua RBAC |
| `POST /categories/:id/sync-size` | CategoriesPage | Cho qua RBAC |
| `POST /customers` | CrmPage, CustomersPage | Cho qua RBAC |
| `POST /customers/:id/comment` | CustomersPage, DashboardPage | Cho qua RBAC |
| `POST /customers/:id/credits` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /customers/:id/follow` | CrmPage | Cho qua RBAC |
| `POST /customers/:id/impersonate` | CustomersPage | Cho qua RBAC |
| `POST /discussions` | DiscussionsPage, WorkSpacePage | Cho qua RBAC |
| `POST /discussions/:id/comments` | DiscussionDetailPage | Cho qua RBAC |
| `POST /finance/categories` | FinancePage | Cho qua RBAC |
| `POST /finance/payment` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /finance/payment/bulk-po` | SuppliersPage | Cho qua RBAC |
| `POST /finance/payment/po` | PurchasingPage | Cho qua RBAC |
| `POST /finance/transactions` | CrmPage, FinancePage, HRPage, SalesPage | Cho qua RBAC |
| `POST /help/feedback` | HelpPage | Cho qua RBAC |
| `POST /hr/assets` | HRPage | Cho qua RBAC |
| `POST /hr/attendances` | HRPage | Cho qua RBAC |
| `POST /hr/check-in` | HRPage | Cho qua RBAC |
| `POST /hr/check-out` | HRPage | Cho qua RBAC |
| `POST /hr/employees` | HRPage | Cho qua RBAC |
| `POST /hr/entitlements` | HRPage | Cho qua RBAC |
| `POST /hr/leaves` | HRPage | Cho qua RBAC |
| `POST /hr/me/check-in` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/check-out` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/reviews/:id/submit` | ProfilePage | Cho qua RBAC |
| `POST /hr/payslips` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/assessments/:id/approve-interview` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/assessments/:id/reject` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/candidates/:id/generate-questions` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/candidates/:id/send-assessment` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/interviews` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/jobs` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/jobs/parse-requirements` | HRPage | Cho qua RBAC |
| `POST /hr/review-campaigns` | HRPage | Cho qua RBAC |
| `POST /hr/review-questions` | HRPage | Cho qua RBAC |
| `POST /hr/shifts` | HRPage | Cho qua RBAC |
| `POST /hr/trainings` | HRPage | Cho qua RBAC |
| `POST /inventory/adjust` | InventoryPage | Cho qua RBAC |
| `POST /inventory/convert-btp` | InventoryPage | Cho qua RBAC |
| `POST /inventory/deliveries/:id/confirm` | InventoryPage | Cho qua RBAC |
| `POST /inventory/goods-issue` | PurchasingPage | Cho qua RBAC |
| `POST /inventory/goods-issue/:id/confirm` | InventoryPage, PurchasingPage | Cho qua RBAC |
| `POST /inventory/goods-issue/:id/delivered` | InventoryPage, PurchasingPage | Cho qua RBAC |
| `POST /inventory/goods-issue/:id/link-po` | PurchasingPage | Cho qua RBAC |
| `POST /inventory/goods-receipt/:id/confirm` | InventoryPage | Cho qua RBAC |
| `POST /inventory/goods-receipt/draft` | InventoryPage, PurchasingPage | Cho qua RBAC |
| `POST /inventory/reset` | InventoryPage | Cho qua RBAC |
| `POST /inventory/samples/transactions` | SampleInventoryPage | Cho qua RBAC |
| `POST /inventory/samples/transactions/:id/confirm` | SampleInventoryPage | Cho qua RBAC |
| `POST /inventory/shipping-carriers` | InventoryPage | Cho qua RBAC |
| `POST /inventory/transfer` | InventoryPage | Cho qua RBAC |
| `POST /marketing/campaigns` | MarketingPage | Cho qua RBAC |
| `POST /materials` | MaterialsPage | Cho qua RBAC |
| `POST /planning/:id/confirm-bookings` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/:id/calculate-bom` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/:id/generate-pos` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/:id/process-routing` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/:id/request-material` | PurchasingPage | Cho qua RBAC |
| `POST /planning/pfo/:id/save-requirements` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/generate` | PlanningPage | Cho qua RBAC |
| `POST /planning/sync-booking-stock` | ProductsPage | Cho qua RBAC |
| `POST /processes` | ProcessesPage | Cho qua RBAC |
| `POST /processes/seed` | ManufacturersPage | Cho qua RBAC |
| `POST /products` | CombosPage, ProductsPage | Cho qua RBAC |
| `POST /products/:id/boms` | ProductsPage | Cho qua RBAC |
| `POST /products/:id/components` | CombosPage, ProductsPage | Cho qua RBAC |
| `POST /products/:id/logistics` | ProductsPage | Cho qua RBAC |
| `POST /products/:id/pattern` | ProductsPage | Cho qua RBAC |
| `POST /products/:id/routings` | ProductionRoutePage, ProductsPage | Cho qua RBAC |
| `POST /products/calculate-all-costs` | ProductsPage | Cho qua RBAC |
| `POST /products/copy-bom` | ProductsPage | Cho qua RBAC |
| `POST /products/copy-logistics` | ProductsPage | Cho qua RBAC |
| `POST /products/copy-routings` | ProductsPage | Cho qua RBAC |
| `POST /products/copy-semi-finished` | ProductsPage | Cho qua RBAC |
| `POST /products/create-variant` | ProductsPage | Cho qua RBAC |
| `POST /products/packing-specs` | PackingSpecsPage | Cho qua RBAC |
| `POST /projects` | ProjectsPage | Cho qua RBAC |
| `POST /projects/:id/milestones` | ProjectDetailPage | Cho qua RBAC |
| `POST /projects/from-so/:soId` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /public/portal/promotion/:slug/:id/order` | PortalDashboardPage | Cho qua RBAC |
| `POST /public/portal/quote/:uuid/action` | PortalQuotePage | Cho qua RBAC |
| `POST /public/portal/quote/:uuid/comment` | PortalQuotePage | Cho qua RBAC |
| `POST /public/portal/reorder/:slug` | PortalDashboardPage | Cho qua RBAC |
| `POST /public/portal/request-otp` | PortalLoginPage | Cho qua RBAC |
| `POST /public/portal/verify-otp` | PortalLoginPage | Cho qua RBAC |
| `POST /public/recruitment/portal/:token/submit-assessment` | PortalRecruitmentPage | Cho qua RBAC |
| `POST /purchasing` | PurchasingPage | Cho qua RBAC |
| `POST /purchasing/batch-delete` | PurchasingPage | Cho qua RBAC |
| `POST /purchasing/create-pooled` | PurchasingPage | Cho qua RBAC |
| `POST /purchasing/portal/:uuid/action` | PortalPurchasePage, PortalSupplierDashboard | Cho qua RBAC |
| `POST /qc` | QCPage | Cho qua RBAC |
| `POST /qc/:id/complete` | QCPage | Cho qua RBAC |
| `POST /qc/:id/defects` | QCPage | Cho qua RBAC |
| `POST /qc/:id/start` | QCPage | Cho qua RBAC |
| `POST /sales` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/approve-samples` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/book-items` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/cancel` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/checklist/add` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/checklist/sync` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/checklist/toggle/:itemId` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/comment` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/convert` | CrmPage | Cho qua RBAC |
| `POST /sales/:id/delivery` | CrmPage, PlanningPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/issue-vat-invoice` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/revision` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/vat-invoice-email` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/analytics/push-reminder` | SalesStrategyDashboard | Cho qua RBAC |
| `POST /sales/comment/:id/toggle` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/pos/checkout` | PosPage | Cho qua RBAC |
| `POST /sales/price-lists` | PriceListPage | Cho qua RBAC |
| `POST /sales/price-lists/:id/rules` | PriceListPage | Cho qua RBAC |
| `POST /sales/promotions` | PromotionPage | Cho qua RBAC |
| `POST /shipping/config` | CrmPage, SalesPage, SystemSettingsPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/cancel-ghtk` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/cancel-lalamove` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/create-expense` | DeliveriesManagementPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/lalamove-priority-fee` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/push-ghtk` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/push-lalamove` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/sync-carrier` | DeliveriesManagementPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/sync-lalamove` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/ghtk/estimate-fee` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/ghtk/parse-address` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/config` | SystemSettingsPage | Cho qua RBAC |
| `POST /shipping/lalamove/estimate-fee` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/geocode` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/quotation` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/test-connection` | SystemSettingsPage | Cho qua RBAC |
| `POST /shipping/test-connection` | CrmPage, SalesPage, SystemSettingsPage | Cho qua RBAC |
| `POST /suppliers` | ManufacturersPage, SuppliersPage | Cho qua RBAC |
| `POST /suppliers/:id/material-price` | SuppliersPage | Cho qua RBAC |
| `POST /suppliers/price` | ManufacturersPage | Cho qua RBAC |
| `POST /system/api-tokens` | SystemSettingsPage | Cho qua RBAC |
| `POST /system/company` | SystemSettingsPage | Cho qua RBAC |
| `POST /system/config` | SystemSettingsPage | Cho qua RBAC |
| `POST /system/easyinvoice` | SystemSettingsPage | Cho qua RBAC |
| `POST /system/email-templates` | SystemSettingsPage | Cho qua RBAC |
| `POST /system/smtp` | SystemSettingsPage | Cho qua RBAC |
| `POST /system/smtp/test` | SystemSettingsPage | Cho qua RBAC |
| `POST /system/so-project-template` | SystemSettingsPage | Cho qua RBAC |
| `POST /system/templates` | SystemSettingsPage | Cho qua RBAC |
| `POST /tasks` | CrmPage, ProjectDetailPage, SalesPage, TasksPage, WorkSpacePage | Cho qua RBAC |
| `POST /tasks/:id/start-timer` | ProjectDetailPage | Cho qua RBAC |
| `POST /tasks/:id/stop-timer` | ProjectDetailPage | Cho qua RBAC |
| `POST /upload/boms` | UploadPage | Cho qua RBAC |
| `POST /upload/combos` | UploadPage | Cho qua RBAC |
| `POST /upload/customers` | UploadPage | Cho qua RBAC |
| `POST /upload/file` | CrmPage, PurchasingPage, SalesPage | Cho qua RBAC |
| `POST /upload/image` | CrmPage, DesignManagementPage, ProductsPage, QCPage, SalesPage, SystemSettingsPage | Cho qua RBAC |
| `POST /upload/materials` | UploadPage | Cho qua RBAC |
| `POST /upload/products` | UploadPage | Cho qua RBAC |
| `POST /upload/sales` | UploadPage | Cho qua RBAC |
| `POST /upload/suppliers` | UploadPage | Cho qua RBAC |
| `POST /users` | UsersPage | Cho qua RBAC |
| `POST /users/:id/change-password` | UsersPage | Cho qua RBAC |
| `POST /users/groups` | UserGroupsPage | Cho qua RBAC |
| `POST /users/groups/:id/permissions` | UserGroupsPage | Cho qua RBAC |
| `PUT /announcements/:id` | AnnouncementsPage | Cho qua RBAC |
| `PUT /auth/rbac/mode` | RbacLogPage | Cho qua RBAC |
| `PUT /categories/:id` | CategoriesPage | Cho qua RBAC |
| `PUT /customers/:id` | CrmPage, CustomersPage | Cho qua RBAC |
| `PUT /customers/:id/bod-follow-up` | BodFollowUpPage | Cho qua RBAC |
| `PUT /customers/:id/portrait-notes` | CustomersPage | Cho qua RBAC |
| `PUT /discussions/:id` | DiscussionDetailPage | Cho qua RBAC |
| `PUT /discussions/:id/pin` | DiscussionDetailPage | Cho qua RBAC |
| `PUT /discussions/comments/:commentId` | DiscussionDetailPage | Cho qua RBAC |
| `PUT /finance/categories/:id` | FinancePage | Cho qua RBAC |
| `PUT /finance/transactions/:id` | CrmPage, FinancePage, SalesPage | Cho qua RBAC |
| `PUT /finance/transactions/:id/approve` | FinancePage | Cho qua RBAC |
| `PUT /hr/assets/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/attendances/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/employees/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/leaves/:id/approve` | HRPage | Cho qua RBAC |
| `PUT /hr/payslips/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/recruitment/jobs/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/review-campaigns/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/review-questions/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/shifts/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/trainings/:id` | HRPage | Cho qua RBAC |
| `PUT /inventory/goods-issue/:id` | InventoryPage | Cho qua RBAC |
| `PUT /inventory/samples/transactions/:id` | SampleInventoryPage | Cho qua RBAC |
| `PUT /inventory/shipping-carriers/:id` | InventoryPage | Cho qua RBAC |
| `PUT /marketing/campaigns/:id` | MarketingPage | Cho qua RBAC |
| `PUT /marketing/campaigns/:id/status` | MarketingPage | Cho qua RBAC |
| `PUT /materials/:id` | MaterialsPage | Cho qua RBAC |
| `PUT /planning/pfo/:id/custom-quantities` | PlanningPage | Cho qua RBAC |
| `PUT /planning/pfo/:id/status` | PlanningPage | Cho qua RBAC |
| `PUT /processes/:id` | ProcessesPage | Cho qua RBAC |
| `PUT /products/:id` | CombosPage, ProductsPage, WebsiteProductsPage | Cho qua RBAC |
| `PUT /products/packing-specs/:id` | PackingSpecsPage | Cho qua RBAC |
| `PUT /projects/:id` | ProjectDetailPage, ProjectsPage | Cho qua RBAC |
| `PUT /projects/milestones/:milestoneId` | ProjectDetailPage | Cho qua RBAC |
| `PUT /purchasing/:id` | DesignManagementPage, ProductsPage, PurchasingPage | Cho qua RBAC |
| `PUT /sales/:id` | CrmPage, SalesPage | Cho qua RBAC |
| `PUT /sales/:id/bod-follow-up` | BodFollowUpPage | Cho qua RBAC |
| `PUT /sales/comment/:id` | CrmPage, SalesPage | Cho qua RBAC |
| `PUT /sales/delivery/:deliveryId` | CrmPage, SalesPage | Cho qua RBAC |
| `PUT /sales/promotions/:id` | PromotionPage | Cho qua RBAC |
| `PUT /suppliers/:id` | ManufacturersPage, SuppliersPage | Cho qua RBAC |
| `PUT /tasks/:id` | ProjectDetailPage, TasksPage, WorkSpacePage | Cho qua RBAC |
| `PUT /users/:id` | UsersPage | Cho qua RBAC |

### Kinh doanh

| API | Trang | Đề xuất kỳ vọng |
| --- | --- | --- |
| `DELETE /customers/:id` | CrmPage, CustomersPage | Cho qua RBAC |
| `DELETE /finance/transactions/:id` | CrmPage, SalesPage | 403 |
| `DELETE /projects/:id` | ProjectsPage | Cho qua RBAC |
| `DELETE /sales/:id` | CrmPage, SalesPage | Cho qua RBAC |
| `DELETE /sales/:id/checklist/:itemId` | CrmPage, SalesPage | Cho qua RBAC |
| `DELETE /sales/:id/vat-invoice/:ikey` | CrmPage, SalesPage | Cho qua RBAC |
| `DELETE /sales/delivery/:deliveryId` | CrmPage, SalesPage | Cho qua RBAC |
| `DELETE /sales/promotions/:id` | PromotionPage | Cho qua RBAC |
| `DELETE /sales/quote/:id` | CrmPage | Cho qua RBAC |
| `DELETE /tasks/:id` | WorkSpacePage | Cho qua RBAC |
| `DELETE /upload/files/:filename` | CrmPage, SalesPage | 403 |
| `GET /customers/:id/comments` | CustomersPage, DashboardPage | Cho qua RBAC |
| `GET /customers/:id/portrait-360` | CustomersPage | Cho qua RBAC |
| `GET /hr/me` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/assets` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/attendances` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/balance` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/payslips` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/reviews` | ProfilePage | Cho qua RBAC |
| `GET /me/entitlements` | AlertsPage, DashboardPage, HelpPage, WorkSpacePage | Cho qua RBAC |
| `GET /planning/pfo/:id` | BodFollowUpPage | 403 |
| `GET /planning/pfo/:id/pos` | BodFollowUpPage | 403 |
| `GET /planning/pfo/:id/pxks` | BodFollowUpPage | 403 |
| `GET /products/combo/:sku` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /products/packing-specs` | CrmPage, SalesPage | 403 |
| `GET /public/proxy-image` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:code/payment-history` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/activities` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/checklist` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/comments` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/deliveries` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/easyinvoice-pdf` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/revisions` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/vat-invoice-status` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/analytics` | BodDashboard, SalesStrategyDashboard | Cho qua RBAC |
| `GET /sales/price-lists` | PriceListPage | Cho qua RBAC |
| `GET /sales/price-lists/:id/rules` | PriceListPage | Cho qua RBAC |
| `GET /sales/promotions` | PromotionPage | Cho qua RBAC |
| `GET /shipping/config` | CrmPage, SalesPage | 403 |
| `GET /shipping/delivery/:deliveryId/tracking` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /shipping/ghtk/pick-addresses` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /shipping/lalamove/config` | CrmPage, SalesPage | 403 |
| `GET /system/config/:key` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /system/seller-info` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /upload/list` | CustomersPage, BodFollowUpPage, WorkSpacePage | 403 |
| `GET /upload/template/:type` | UploadPage | Cho qua RBAC |
| `POST /customers` | CrmPage, CustomersPage | Cho qua RBAC |
| `POST /customers/:id/comment` | CustomersPage, DashboardPage | Cho qua RBAC |
| `POST /customers/:id/credits` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /customers/:id/follow` | CrmPage | Cho qua RBAC |
| `POST /customers/:id/impersonate` | CustomersPage | Cho qua RBAC |
| `POST /discussions` | WorkSpacePage | Cho qua RBAC |
| `POST /finance/payment` | CrmPage, SalesPage | 403 |
| `POST /finance/transactions` | CrmPage, SalesPage | 403 |
| `POST /help/feedback` | HelpPage | Cho qua RBAC |
| `POST /hr/me/check-in` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/check-out` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/reviews/:id/submit` | ProfilePage | Cho qua RBAC |
| `POST /projects` | ProjectsPage | Cho qua RBAC |
| `POST /projects/from-so/:soId` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/approve-samples` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/book-items` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/cancel` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/checklist/add` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/checklist/sync` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/checklist/toggle/:itemId` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/comment` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/convert` | CrmPage | Cho qua RBAC |
| `POST /sales/:id/delivery` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/issue-vat-invoice` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/revision` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/vat-invoice-email` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/analytics/push-reminder` | SalesStrategyDashboard | Cho qua RBAC |
| `POST /sales/comment/:id/toggle` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/price-lists` | PriceListPage | Cho qua RBAC |
| `POST /sales/price-lists/:id/rules` | PriceListPage | Cho qua RBAC |
| `POST /sales/promotions` | PromotionPage | Cho qua RBAC |
| `POST /shipping/config` | CrmPage, SalesPage | 403 |
| `POST /shipping/delivery/:deliveryId/cancel-ghtk` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/cancel-lalamove` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/lalamove-priority-fee` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/push-ghtk` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/push-lalamove` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/sync-lalamove` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/ghtk/estimate-fee` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/ghtk/parse-address` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/estimate-fee` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/geocode` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/quotation` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/test-connection` | CrmPage, SalesPage | 403 |
| `POST /tasks` | CrmPage, SalesPage, WorkSpacePage | Cho qua RBAC |
| `POST /upload/boms` | UploadPage | 403 |
| `POST /upload/combos` | UploadPage | 403 |
| `POST /upload/customers` | UploadPage | Cho qua RBAC |
| `POST /upload/file` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /upload/image` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /upload/materials` | UploadPage | 403 |
| `POST /upload/products` | UploadPage | 403 |
| `POST /upload/sales` | UploadPage | Cho qua RBAC |
| `POST /upload/suppliers` | UploadPage | 403 |
| `PUT /customers/:id` | CrmPage, CustomersPage | Cho qua RBAC |
| `PUT /customers/:id/bod-follow-up` | BodFollowUpPage | Cho qua RBAC |
| `PUT /customers/:id/portrait-notes` | CustomersPage | Cho qua RBAC |
| `PUT /finance/transactions/:id` | CrmPage, SalesPage | 403 |
| `PUT /projects/:id` | ProjectsPage | Cho qua RBAC |
| `PUT /sales/:id` | CrmPage, SalesPage | Cho qua RBAC |
| `PUT /sales/:id/bod-follow-up` | BodFollowUpPage | Cho qua RBAC |
| `PUT /sales/comment/:id` | CrmPage, SalesPage | Cho qua RBAC |
| `PUT /sales/delivery/:deliveryId` | CrmPage, SalesPage | Cho qua RBAC |
| `PUT /sales/promotions/:id` | PromotionPage | Cho qua RBAC |
| `PUT /tasks/:id` | WorkSpacePage | Cho qua RBAC |

### Kho

| API | Trang | Đề xuất kỳ vọng |
| --- | --- | --- |
| `DELETE /inventory/goods-issue/:id` | InventoryPage | Cho qua RBAC |
| `DELETE /inventory/goods-receipt/:id` | InventoryPage | Cho qua RBAC |
| `DELETE /inventory/samples/transactions/:id` | SampleInventoryPage | Cho qua RBAC |
| `DELETE /inventory/shipping-carriers/:id` | InventoryPage | Cho qua RBAC |
| `DELETE /materials/:id` | MaterialsPage | Cho qua RBAC |
| `DELETE /suppliers/:id` | ManufacturersPage, SuppliersPage | Cho qua RBAC |
| `DELETE /suppliers/material-price/:id` | SuppliersPage | Cho qua RBAC |
| `DELETE /tasks/:id` | WorkSpacePage | Cho qua RBAC |
| `GET /customers` | SampleInventoryPage | 403 |
| `GET /hr/me` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/assets` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/attendances` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/balance` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/payslips` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/reviews` | ProfilePage | Cho qua RBAC |
| `GET /inventory/samples/stocks` | SampleInventoryPage | Cho qua RBAC |
| `GET /inventory/samples/transactions` | SampleInventoryPage | Cho qua RBAC |
| `GET /inventory/supplier-stocks/:supplierId` | ManufacturersPage | Cho qua RBAC |
| `GET /me/entitlements` | AlertsPage, DashboardPage, HelpPage, InventoryPage, WorkSpacePage | Cho qua RBAC |
| `GET /processes` | ManufacturersPage | 403 |
| `GET /projects` | ProjectsPage | 403 |
| `GET /shipping/deliveries` | DeliveriesManagementPage | Cho qua RBAC |
| `GET /shipping/delivery/:deliveryId/lalamove-order/:orderId` | DeliveriesManagementPage | Cho qua RBAC |
| `GET /shipping/delivery/:deliveryId/tracking` | DeliveriesManagementPage | Cho qua RBAC |
| `GET /suppliers` | ManufacturersPage, SuppliersPage | Cho qua RBAC |
| `GET /suppliers/:id` | SuppliersPage | Cho qua RBAC |
| `GET /suppliers/:id/transactions` | SuppliersPage | Cho qua RBAC |
| `GET /upload/list` | SuppliersPage, WorkSpacePage | 403 |
| `GET /upload/template/:type` | UploadPage | Cho qua RBAC |
| `POST /discussions` | WorkSpacePage | Cho qua RBAC |
| `POST /finance/payment/bulk-po` | SuppliersPage | 403 |
| `POST /help/feedback` | HelpPage | Cho qua RBAC |
| `POST /hr/me/check-in` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/check-out` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/reviews/:id/submit` | ProfilePage | Cho qua RBAC |
| `POST /inventory/adjust` | InventoryPage | Cho qua RBAC |
| `POST /inventory/convert-btp` | InventoryPage | Cho qua RBAC |
| `POST /inventory/deliveries/:id/confirm` | InventoryPage | Cho qua RBAC |
| `POST /inventory/goods-issue/:id/confirm` | InventoryPage | Cho qua RBAC |
| `POST /inventory/goods-issue/:id/delivered` | InventoryPage | Cho qua RBAC |
| `POST /inventory/goods-receipt/:id/confirm` | InventoryPage | Cho qua RBAC |
| `POST /inventory/goods-receipt/draft` | InventoryPage | Cho qua RBAC |
| `POST /inventory/reset` | InventoryPage | Cho qua RBAC |
| `POST /inventory/samples/transactions` | SampleInventoryPage | Cho qua RBAC |
| `POST /inventory/samples/transactions/:id/confirm` | SampleInventoryPage | Cho qua RBAC |
| `POST /inventory/shipping-carriers` | InventoryPage | Cho qua RBAC |
| `POST /inventory/transfer` | InventoryPage | Cho qua RBAC |
| `POST /materials` | MaterialsPage | Cho qua RBAC |
| `POST /processes/seed` | ManufacturersPage | 403 |
| `POST /shipping/delivery/:deliveryId/create-expense` | DeliveriesManagementPage | Cho qua RBAC |
| `POST /shipping/delivery/:deliveryId/sync-carrier` | DeliveriesManagementPage | Cho qua RBAC |
| `POST /suppliers` | ManufacturersPage, SuppliersPage | Cho qua RBAC |
| `POST /suppliers/:id/material-price` | SuppliersPage | Cho qua RBAC |
| `POST /suppliers/price` | ManufacturersPage | Cho qua RBAC |
| `POST /tasks` | WorkSpacePage | Cho qua RBAC |
| `POST /upload/boms` | UploadPage | Cho qua RBAC |
| `POST /upload/combos` | UploadPage | 403 |
| `POST /upload/customers` | UploadPage | 403 |
| `POST /upload/materials` | UploadPage | Cho qua RBAC |
| `POST /upload/products` | UploadPage | 403 |
| `POST /upload/sales` | UploadPage | 403 |
| `POST /upload/suppliers` | UploadPage | Cho qua RBAC |
| `PUT /inventory/goods-issue/:id` | InventoryPage | Cho qua RBAC |
| `PUT /inventory/samples/transactions/:id` | SampleInventoryPage | Cho qua RBAC |
| `PUT /inventory/shipping-carriers/:id` | InventoryPage | Cho qua RBAC |
| `PUT /materials/:id` | MaterialsPage | Cho qua RBAC |
| `PUT /suppliers/:id` | ManufacturersPage, SuppliersPage | Cho qua RBAC |
| `PUT /tasks/:id` | WorkSpacePage | Cho qua RBAC |

### Mua hàng

| API | Trang | Đề xuất kỳ vọng |
| --- | --- | --- |
| `DELETE /categories/:id` | CategoriesPage | 403 |
| `DELETE /finance/transactions/:id` | PurchasingPage | 403 |
| `DELETE /inventory/goods-issue/:id` | PurchasingPage | 403 |
| `DELETE /products/:id` | CombosPage, ProductsPage | 403 |
| `DELETE /products/packing-specs/:id` | PackingSpecsPage | 403 |
| `DELETE /purchasing/:id` | PurchasingPage | Cho qua RBAC |
| `DELETE /purchasing/pooled/all` | PurchasingPage | Cho qua RBAC |
| `DELETE /tasks/:id` | WorkSpacePage | Cho qua RBAC |
| `DELETE /upload/files/:filename` | PurchasingPage | 403 |
| `GET /categories` | CategoriesPage, PackingSpecsPage, ProductsPage | Cho qua RBAC |
| `GET /finance/history/:refCode` | PurchasingPage | 403 |
| `GET /hr/me` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/assets` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/attendances` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/balance` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/payslips` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/reviews` | ProfilePage | Cho qua RBAC |
| `GET /inventory/goods-issue` | PurchasingPage | 403 |
| `GET /inventory/goods-issue/unlinked/:pfoId` | PurchasingPage | 403 |
| `GET /materials` | ProductsPage | Cho qua RBAC |
| `GET /me/entitlements` | AlertsPage, DashboardPage, HelpPage, PurchasingPage, WorkSpacePage | Cho qua RBAC |
| `GET /planning/booking-stats` | ProductsPage | 403 |
| `GET /planning/bookings/:sku` | ProductsPage | 403 |
| `GET /processes` | ProductsPage | 403 |
| `GET /products/:id` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/logistics` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/pattern` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/routings` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/sales-history` | ProductsPage | Cho qua RBAC |
| `GET /products/:sku/boms` | ProductsPage, PurchasingPage | Cho qua RBAC |
| `GET /products/calculate-cost/:sku` | ProductsPage | Cho qua RBAC |
| `GET /products/combo/:sku` | CombosPage, ProductsPage, PurchasingPage | Cho qua RBAC |
| `GET /products/packing-specs` | PackingSpecsPage | Cho qua RBAC |
| `GET /projects` | ProjectsPage | 403 |
| `GET /purchasing/:id/outsourcing-materials` | PurchasingPage | Cho qua RBAC |
| `GET /purchasing/:id/payment-history` | PurchasingPage | Cho qua RBAC |
| `GET /suppliers` | ProductsPage | Cho qua RBAC |
| `GET /system/config/:key` | ProductsPage | Cho qua RBAC |
| `GET /upload/list` | WorkSpacePage | 403 |
| `GET /upload/template/:type` | UploadPage | Cho qua RBAC |
| `POST /categories` | CategoriesPage | 403 |
| `POST /categories/:id/sync-size` | CategoriesPage | 403 |
| `POST /discussions` | WorkSpacePage | Cho qua RBAC |
| `POST /finance/payment/po` | PurchasingPage | 403 |
| `POST /help/feedback` | HelpPage | Cho qua RBAC |
| `POST /hr/me/check-in` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/check-out` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/reviews/:id/submit` | ProfilePage | Cho qua RBAC |
| `POST /inventory/goods-issue` | PurchasingPage | 403 |
| `POST /inventory/goods-issue/:id/confirm` | PurchasingPage | 403 |
| `POST /inventory/goods-issue/:id/delivered` | PurchasingPage | 403 |
| `POST /inventory/goods-issue/:id/link-po` | PurchasingPage | 403 |
| `POST /inventory/goods-receipt/draft` | PurchasingPage | 403 |
| `POST /planning/pfo/:id/request-material` | PurchasingPage | 403 |
| `POST /planning/sync-booking-stock` | ProductsPage | 403 |
| `POST /products` | CombosPage, ProductsPage | 403 |
| `POST /products/:id/boms` | ProductsPage | 403 |
| `POST /products/:id/components` | CombosPage, ProductsPage | 403 |
| `POST /products/:id/logistics` | ProductsPage | 403 |
| `POST /products/:id/pattern` | ProductsPage | 403 |
| `POST /products/:id/routings` | ProductsPage | 403 |
| `POST /products/calculate-all-costs` | ProductsPage | Cho qua RBAC |
| `POST /products/copy-bom` | ProductsPage | 403 |
| `POST /products/copy-logistics` | ProductsPage | 403 |
| `POST /products/copy-routings` | ProductsPage | 403 |
| `POST /products/copy-semi-finished` | ProductsPage | 403 |
| `POST /products/create-variant` | ProductsPage | 403 |
| `POST /products/packing-specs` | PackingSpecsPage | 403 |
| `POST /purchasing` | PurchasingPage | Cho qua RBAC |
| `POST /purchasing/batch-delete` | PurchasingPage | Cho qua RBAC |
| `POST /purchasing/create-pooled` | PurchasingPage | Cho qua RBAC |
| `POST /tasks` | WorkSpacePage | Cho qua RBAC |
| `POST /upload/boms` | UploadPage | 403 |
| `POST /upload/combos` | UploadPage | 403 |
| `POST /upload/customers` | UploadPage | 403 |
| `POST /upload/file` | PurchasingPage | Cho qua RBAC |
| `POST /upload/image` | DesignManagementPage, ProductsPage | Cho qua RBAC |
| `POST /upload/materials` | UploadPage | 403 |
| `POST /upload/products` | UploadPage | 403 |
| `POST /upload/sales` | UploadPage | 403 |
| `POST /upload/suppliers` | UploadPage | 403 |
| `PUT /categories/:id` | CategoriesPage | 403 |
| `PUT /products/:id` | CombosPage, ProductsPage, WebsiteProductsPage | 403 |
| `PUT /products/packing-specs/:id` | PackingSpecsPage | 403 |
| `PUT /purchasing/:id` | DesignManagementPage, ProductsPage, PurchasingPage | Cho qua RBAC |
| `PUT /tasks/:id` | WorkSpacePage | Cho qua RBAC |

### Sản xuất

| API | Trang | Đề xuất kỳ vọng |
| --- | --- | --- |
| `DELETE /categories/:id` | CategoriesPage | 403 |
| `DELETE /inventory/goods-issue/:id` | PlanningPage | 403 |
| `DELETE /inventory/goods-receipt/:id` | InventoryPage | 403 |
| `DELETE /inventory/samples/transactions/:id` | SampleInventoryPage | 403 |
| `DELETE /materials/:id` | MaterialsPage | 403 |
| `DELETE /planning/pfo/:id` | PlanningPage | Cho qua RBAC |
| `DELETE /processes/:id` | ProcessesPage | Cho qua RBAC |
| `DELETE /products/:id` | CombosPage, ProductsPage | 403 |
| `DELETE /products/packing-specs/:id` | PackingSpecsPage | 403 |
| `DELETE /qc/:id` | QCPage | Cho qua RBAC |
| `DELETE /qc/defects/:defectId` | QCPage | Cho qua RBAC |
| `DELETE /suppliers/:id` | ManufacturersPage, SuppliersPage | 403 |
| `DELETE /suppliers/material-price/:id` | SuppliersPage | 403 |
| `DELETE /tasks/:id` | WorkSpacePage | Cho qua RBAC |
| `GET /categories` | CategoriesPage, PackingSpecsPage, PlanningPage, ProductsPage | Cho qua RBAC |
| `GET /customers` | SampleInventoryPage | 403 |
| `GET /hr/me` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/assets` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/attendances` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/balance` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/payslips` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/reviews` | ProfilePage | Cho qua RBAC |
| `GET /inventory/deliveries/completed` | InventoryPage | Cho qua RBAC |
| `GET /inventory/deliveries/pending` | InventoryPage | Cho qua RBAC |
| `GET /inventory/goods-issue` | InventoryPage | Cho qua RBAC |
| `GET /inventory/goods-receipt/pending` | InventoryPage | Cho qua RBAC |
| `GET /inventory/history` | InventoryPage | Cho qua RBAC |
| `GET /inventory/samples/stocks` | SampleInventoryPage | Cho qua RBAC |
| `GET /inventory/samples/transactions` | SampleInventoryPage | Cho qua RBAC |
| `GET /inventory/shipping-carriers` | InventoryPage | Cho qua RBAC |
| `GET /inventory/supplier-stocks/:supplierId` | ManufacturersPage | Cho qua RBAC |
| `GET /me/entitlements` | AlertsPage, DashboardPage, HelpPage, InventoryPage, WorkSpacePage | Cho qua RBAC |
| `GET /planning/booking-stats` | ProductsPage | Cho qua RBAC |
| `GET /planning/bookings/:sku` | ProductsPage | Cho qua RBAC |
| `GET /planning/demand/gc` | PlanningPage | Cho qua RBAC |
| `GET /planning/demand/npl` | PlanningPage | Cho qua RBAC |
| `GET /processes` | ManufacturersPage, ProcessesPage, ProductsPage | Cho qua RBAC |
| `GET /products/:id` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/logistics` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/pattern` | ProductsPage | Cho qua RBAC |
| `GET /products/:id/sales-history` | ProductsPage | Cho qua RBAC |
| `GET /products/:sku/boms` | ProductsPage | Cho qua RBAC |
| `GET /products/combo/:sku` | CombosPage, ProductsPage | Cho qua RBAC |
| `GET /products/packing-specs` | PackingSpecsPage | Cho qua RBAC |
| `GET /projects` | ProjectsPage | 403 |
| `GET /qc` | QCPage | Cho qua RBAC |
| `GET /qc/:id` | QCPage | Cho qua RBAC |
| `GET /shipping/deliveries` | DeliveriesManagementPage | Cho qua RBAC |
| `GET /shipping/delivery/:deliveryId/lalamove-order/:orderId` | DeliveriesManagementPage | Cho qua RBAC |
| `GET /shipping/delivery/:deliveryId/tracking` | DeliveriesManagementPage | Cho qua RBAC |
| `GET /suppliers` | ManufacturersPage, ProductsPage, SuppliersPage | Cho qua RBAC |
| `GET /suppliers/:id` | SuppliersPage | Cho qua RBAC |
| `GET /suppliers/:id/transactions` | SuppliersPage | Cho qua RBAC |
| `GET /system/config/:key` | ProductsPage | Cho qua RBAC |
| `GET /upload/list` | SuppliersPage, WorkSpacePage | 403 |
| `GET /upload/template/:type` | UploadPage | Cho qua RBAC |
| `POST /categories` | CategoriesPage | 403 |
| `POST /categories/:id/sync-size` | CategoriesPage | 403 |
| `POST /discussions` | WorkSpacePage | Cho qua RBAC |
| `POST /finance/payment/bulk-po` | SuppliersPage | 403 |
| `POST /help/feedback` | HelpPage | Cho qua RBAC |
| `POST /hr/me/check-in` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/check-out` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/reviews/:id/submit` | ProfilePage | Cho qua RBAC |
| `POST /inventory/adjust` | InventoryPage | 403 |
| `POST /inventory/convert-btp` | InventoryPage | 403 |
| `POST /inventory/deliveries/:id/confirm` | InventoryPage | 403 |
| `POST /inventory/goods-issue/:id/confirm` | InventoryPage | 403 |
| `POST /inventory/goods-issue/:id/delivered` | InventoryPage | 403 |
| `POST /inventory/goods-receipt/:id/confirm` | InventoryPage | 403 |
| `POST /inventory/goods-receipt/draft` | InventoryPage | 403 |
| `POST /inventory/reset` | InventoryPage | 403 |
| `POST /inventory/samples/transactions` | SampleInventoryPage | 403 |
| `POST /inventory/samples/transactions/:id/confirm` | SampleInventoryPage | 403 |
| `POST /inventory/transfer` | InventoryPage | 403 |
| `POST /materials` | MaterialsPage | 403 |
| `POST /planning/:id/confirm-bookings` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/:id/calculate-bom` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/:id/generate-pos` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/:id/process-routing` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/:id/save-requirements` | PlanningPage | Cho qua RBAC |
| `POST /planning/pfo/generate` | PlanningPage | Cho qua RBAC |
| `POST /planning/sync-booking-stock` | ProductsPage | Cho qua RBAC |
| `POST /processes` | ProcessesPage | Cho qua RBAC |
| `POST /processes/seed` | ManufacturersPage | Cho qua RBAC |
| `POST /products` | CombosPage, ProductsPage | 403 |
| `POST /products/:id/boms` | ProductsPage | 403 |
| `POST /products/:id/components` | CombosPage, ProductsPage | 403 |
| `POST /products/:id/logistics` | ProductsPage | 403 |
| `POST /products/:id/pattern` | ProductsPage | 403 |
| `POST /products/:id/routings` | ProductionRoutePage, ProductsPage | 403 |
| `POST /products/calculate-all-costs` | ProductsPage | Cho qua RBAC |
| `POST /products/copy-bom` | ProductsPage | 403 |
| `POST /products/copy-logistics` | ProductsPage | 403 |
| `POST /products/copy-routings` | ProductsPage | 403 |
| `POST /products/copy-semi-finished` | ProductsPage | 403 |
| `POST /products/create-variant` | ProductsPage | 403 |
| `POST /products/packing-specs` | PackingSpecsPage | 403 |
| `POST /qc` | QCPage | Cho qua RBAC |
| `POST /qc/:id/complete` | QCPage | Cho qua RBAC |
| `POST /qc/:id/defects` | QCPage | Cho qua RBAC |
| `POST /qc/:id/start` | QCPage | Cho qua RBAC |
| `POST /sales/:id/delivery` | PlanningPage | 403 |
| `POST /shipping/delivery/:deliveryId/create-expense` | DeliveriesManagementPage | 403 |
| `POST /shipping/delivery/:deliveryId/sync-carrier` | DeliveriesManagementPage | 403 |
| `POST /suppliers` | ManufacturersPage, SuppliersPage | 403 |
| `POST /suppliers/:id/material-price` | SuppliersPage | 403 |
| `POST /suppliers/price` | ManufacturersPage | 403 |
| `POST /tasks` | WorkSpacePage | Cho qua RBAC |
| `POST /upload/boms` | UploadPage | 403 |
| `POST /upload/combos` | UploadPage | 403 |
| `POST /upload/customers` | UploadPage | 403 |
| `POST /upload/image` | DesignManagementPage, ProductsPage, QCPage | Cho qua RBAC |
| `POST /upload/materials` | UploadPage | 403 |
| `POST /upload/products` | UploadPage | 403 |
| `POST /upload/sales` | UploadPage | 403 |
| `POST /upload/suppliers` | UploadPage | 403 |
| `PUT /categories/:id` | CategoriesPage | 403 |
| `PUT /inventory/samples/transactions/:id` | SampleInventoryPage | 403 |
| `PUT /materials/:id` | MaterialsPage | 403 |
| `PUT /planning/pfo/:id/custom-quantities` | PlanningPage | Cho qua RBAC |
| `PUT /planning/pfo/:id/status` | PlanningPage | Cho qua RBAC |
| `PUT /processes/:id` | ProcessesPage | Cho qua RBAC |
| `PUT /products/:id` | CombosPage, ProductsPage, WebsiteProductsPage | 403 |
| `PUT /products/packing-specs/:id` | PackingSpecsPage | 403 |
| `PUT /purchasing/:id` | DesignManagementPage, ProductsPage | 403 |
| `PUT /suppliers/:id` | ManufacturersPage, SuppliersPage | 403 |
| `PUT /tasks/:id` | WorkSpacePage | Cho qua RBAC |

### Kế toán

| API | Trang | Đề xuất kỳ vọng |
| --- | --- | --- |
| `DELETE /customers/:id` | CrmPage, CustomersPage | 403 |
| `DELETE /finance/categories/:id` | FinancePage | Cho qua RBAC |
| `DELETE /finance/transactions/:id` | CrmPage, FinancePage, PurchasingPage, SalesPage | Cho qua RBAC |
| `DELETE /inventory/goods-issue/:id` | PurchasingPage | 403 |
| `DELETE /sales/:id` | CrmPage, SalesPage | 403 |
| `DELETE /sales/:id/checklist/:itemId` | CrmPage, SalesPage | 403 |
| `DELETE /sales/:id/vat-invoice/:ikey` | CrmPage, SalesPage | Cho qua RBAC với FINANCE:update (Q11 = C) |
| `DELETE /sales/delivery/:deliveryId` | CrmPage, SalesPage | 403 |
| `DELETE /sales/promotions/:id` | PromotionPage | 403 |
| `DELETE /sales/quote/:id` | CrmPage | 403 |
| `DELETE /tasks/:id` | WorkSpacePage | Cho qua RBAC |
| `DELETE /upload/files/:filename` | CrmPage, PurchasingPage, SalesPage | 403 |
| `GET /customers` | CrmPage, CustomersPage, DashboardPage, PromotionPage, BodFollowUpPage, SalesPage | Cho qua RBAC |
| `GET /customers/:id` | CrmPage, CustomersPage, SalesPage | Cho qua RBAC |
| `GET /customers/:id/comments` | CustomersPage, DashboardPage | Cho qua RBAC |
| `GET /customers/:id/orders` | CustomersPage | Cho qua RBAC |
| `GET /customers/:id/portrait-360` | CustomersPage | Cho qua RBAC |
| `GET /finance/cash-flow/alerts` | FinancePage | Cho qua RBAC |
| `GET /finance/cash-flow/chart` | FinancePage | Cho qua RBAC |
| `GET /finance/cash-flow/payables` | FinancePage | Cho qua RBAC |
| `GET /finance/cash-flow/receivables` | FinancePage | Cho qua RBAC |
| `GET /finance/cash-flow/summary` | FinancePage | Cho qua RBAC |
| `GET /finance/history/:refCode` | PurchasingPage | Cho qua RBAC |
| `GET /finance/report` | FinancePage | Cho qua RBAC |
| `GET /hr/me` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/assets` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/attendances` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/balance` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/payslips` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/reviews` | ProfilePage | Cho qua RBAC |
| `GET /inventory/goods-issue` | PurchasingPage | 403 |
| `GET /inventory/goods-issue/unlinked/:pfoId` | PurchasingPage | 403 |
| `GET /inventory/goods-receipt/po/:poId` | PurchasingPage | Cho qua RBAC |
| `GET /me/entitlements` | AlertsPage, DashboardPage, FinancePage, HelpPage, PurchasingPage, WorkSpacePage | Cho qua RBAC |
| `GET /planning/pfo/:id` | PurchasingPage, BodFollowUpPage | Cho qua RBAC |
| `GET /planning/pfo/:id/pos` | BodFollowUpPage | 403 |
| `GET /planning/pfo/:id/pxks` | BodFollowUpPage | 403 |
| `GET /products` | CrmPage, CustomersPage, DashboardPage, PriceListPage, PromotionPage, PurchasingPage, SalesPage | Cho qua RBAC |
| `GET /products/:sku/boms` | PurchasingPage | Cho qua RBAC |
| `GET /products/combo/:sku` | CrmPage, PurchasingPage, SalesPage | Cho qua RBAC |
| `GET /products/packing-specs` | CrmPage, SalesPage | 403 |
| `GET /projects` | ProjectsPage | 403 |
| `GET /public/proxy-image` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /purchasing/:id/outsourcing-materials` | PurchasingPage | Cho qua RBAC |
| `GET /purchasing/:id/payment-history` | PurchasingPage | Cho qua RBAC |
| `GET /purchasing/available-for-pooling` | PurchasingPage | Cho qua RBAC |
| `GET /purchasing/pooled/:id/aggregate` | PurchasingPage | Cho qua RBAC |
| `GET /sales/:code/payment-history` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/activities` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/checklist` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/comments` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/deliveries` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/easyinvoice-pdf` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/revisions` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/:id/vat-invoice-status` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /sales/analytics` | BodDashboard, SalesStrategyDashboard | Cho qua RBAC |
| `GET /sales/price-lists` | PriceListPage | Cho qua RBAC |
| `GET /sales/price-lists/:id/rules` | PriceListPage | Cho qua RBAC |
| `GET /sales/promotions` | PromotionPage | Cho qua RBAC |
| `GET /shipping/config` | CrmPage, SalesPage | 403 |
| `GET /shipping/delivery/:deliveryId/tracking` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /shipping/ghtk/pick-addresses` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /shipping/lalamove/config` | CrmPage, SalesPage | 403 |
| `GET /system/company` | CrmPage, PurchasingPage, SalesPage | Cho qua RBAC |
| `GET /system/config/:key` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /system/seller-info` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /system/templates` | CrmPage, SalesPage | Cho qua RBAC |
| `GET /upload/list` | CustomersPage, BodFollowUpPage, WorkSpacePage | 403 |
| `GET /upload/template/:type` | UploadPage | Cho qua RBAC |
| `POST /customers` | CrmPage, CustomersPage | 403 |
| `POST /customers/:id/comment` | CustomersPage, DashboardPage | 403 |
| `POST /customers/:id/credits` | CrmPage, SalesPage | 403 |
| `POST /customers/:id/follow` | CrmPage | 403 |
| `POST /customers/:id/impersonate` | CustomersPage | Cho qua RBAC |
| `POST /discussions` | WorkSpacePage | Cho qua RBAC |
| `POST /finance/categories` | FinancePage | Cho qua RBAC |
| `POST /finance/payment` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /finance/payment/po` | PurchasingPage | Cho qua RBAC |
| `POST /finance/transactions` | CrmPage, FinancePage, SalesPage | Cho qua RBAC |
| `POST /help/feedback` | HelpPage | Cho qua RBAC |
| `POST /hr/me/check-in` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/check-out` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/reviews/:id/submit` | ProfilePage | Cho qua RBAC |
| `POST /inventory/goods-issue` | PurchasingPage | 403 |
| `POST /inventory/goods-issue/:id/confirm` | PurchasingPage | 403 |
| `POST /inventory/goods-issue/:id/delivered` | PurchasingPage | 403 |
| `POST /inventory/goods-issue/:id/link-po` | PurchasingPage | 403 |
| `POST /inventory/goods-receipt/draft` | PurchasingPage | 403 |
| `POST /planning/pfo/:id/request-material` | PurchasingPage | 403 |
| `POST /projects/from-so/:soId` | CrmPage, SalesPage | 403 |
| `POST /purchasing` | PurchasingPage | 403 |
| `POST /sales` | CrmPage, SalesPage | 403 |
| `POST /sales/:id/approve-samples` | CrmPage, SalesPage | 403 |
| `POST /sales/:id/book-items` | CrmPage, SalesPage | 403 |
| `POST /sales/:id/cancel` | CrmPage, SalesPage | 403 |
| `POST /sales/:id/checklist/add` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/checklist/sync` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/checklist/toggle/:itemId` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /sales/:id/comment` | CrmPage, SalesPage | 403 |
| `POST /sales/:id/convert` | CrmPage | 403 |
| `POST /sales/:id/delivery` | CrmPage, SalesPage | 403 |
| `POST /sales/:id/issue-vat-invoice` | CrmPage, SalesPage | Cho qua RBAC với FINANCE:update (Q11 = C) |
| `POST /sales/:id/revision` | CrmPage, SalesPage | 403 |
| `POST /sales/:id/vat-invoice-email` | CrmPage, SalesPage | Cho qua RBAC với FINANCE:update (Q11 = C) |
| `POST /sales/analytics/push-reminder` | SalesStrategyDashboard | Cho qua RBAC |
| `POST /sales/comment/:id/toggle` | CrmPage, SalesPage | 403 |
| `POST /sales/price-lists` | PriceListPage | 403 |
| `POST /sales/price-lists/:id/rules` | PriceListPage | 403 |
| `POST /sales/promotions` | PromotionPage | 403 |
| `POST /shipping/config` | CrmPage, SalesPage | 403 |
| `POST /shipping/delivery/:deliveryId/cancel-ghtk` | CrmPage, SalesPage | 403 |
| `POST /shipping/delivery/:deliveryId/cancel-lalamove` | CrmPage, SalesPage | 403 |
| `POST /shipping/delivery/:deliveryId/lalamove-priority-fee` | CrmPage, SalesPage | 403 |
| `POST /shipping/delivery/:deliveryId/push-ghtk` | CrmPage, SalesPage | 403 |
| `POST /shipping/delivery/:deliveryId/push-lalamove` | CrmPage, SalesPage | 403 |
| `POST /shipping/delivery/:deliveryId/sync-lalamove` | CrmPage, SalesPage | 403 |
| `POST /shipping/ghtk/estimate-fee` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/ghtk/parse-address` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/estimate-fee` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/geocode` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/lalamove/quotation` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /shipping/test-connection` | CrmPage, SalesPage | 403 |
| `POST /tasks` | CrmPage, SalesPage, WorkSpacePage | Cho qua RBAC |
| `POST /upload/boms` | UploadPage | 403 |
| `POST /upload/combos` | UploadPage | 403 |
| `POST /upload/customers` | UploadPage | 403 |
| `POST /upload/file` | CrmPage, PurchasingPage, SalesPage | Cho qua RBAC |
| `POST /upload/image` | CrmPage, SalesPage | Cho qua RBAC |
| `POST /upload/materials` | UploadPage | 403 |
| `POST /upload/products` | UploadPage | 403 |
| `POST /upload/sales` | UploadPage | 403 |
| `POST /upload/suppliers` | UploadPage | 403 |
| `PUT /customers/:id` | CrmPage, CustomersPage | 403 |
| `PUT /customers/:id/bod-follow-up` | BodFollowUpPage | 403 |
| `PUT /customers/:id/portrait-notes` | CustomersPage | 403 |
| `PUT /finance/categories/:id` | FinancePage | Cho qua RBAC |
| `PUT /finance/transactions/:id` | CrmPage, FinancePage, SalesPage | Cho qua RBAC |
| `PUT /finance/transactions/:id/approve` | FinancePage | Cho qua RBAC |
| `PUT /purchasing/:id` | PurchasingPage | 403 |
| `PUT /sales/:id` | CrmPage, SalesPage | 403 |
| `PUT /sales/:id/bod-follow-up` | BodFollowUpPage | 403 |
| `PUT /sales/comment/:id` | CrmPage, SalesPage | 403 |
| `PUT /sales/delivery/:deliveryId` | CrmPage, SalesPage | 403 |
| `PUT /sales/promotions/:id` | PromotionPage | 403 |
| `PUT /tasks/:id` | WorkSpacePage | Cho qua RBAC |

### Nhân sự

| API | Trang | Đề xuất kỳ vọng |
| --- | --- | --- |
| `DELETE /hr/assets/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/attendances/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/employees/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/leaves/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/payslips/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/recruitment/jobs/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/review-campaigns/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/review-questions/:id` | HRPage | Cho qua RBAC |
| `DELETE /hr/shifts/:id` | HRPage | Cho qua RBAC |
| `DELETE /tasks/:id` | WorkSpacePage | Cho qua RBAC |
| `GET /hr/me` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/assets` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/attendances` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/balance` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `GET /hr/me/payslips` | ProfilePage | Cho qua RBAC |
| `GET /hr/recruitment/assessments/:candidateId` | HRPage | Cho qua RBAC |
| `GET /me/entitlements` | AlertsPage, DashboardPage, HelpPage, WorkSpacePage | Cho qua RBAC |
| `GET /projects` | ProjectsPage | 403 |
| `GET /upload/list` | HRPage, WorkSpacePage | 403 |
| `POST /discussions` | WorkSpacePage | Cho qua RBAC |
| `POST /finance/transactions` | HRPage | 403 |
| `POST /help/feedback` | HelpPage | Cho qua RBAC |
| `POST /hr/assets` | HRPage | Cho qua RBAC |
| `POST /hr/attendances` | HRPage | Cho qua RBAC |
| `POST /hr/check-in` | HRPage | Cho qua RBAC |
| `POST /hr/check-out` | HRPage | Cho qua RBAC |
| `POST /hr/employees` | HRPage | Cho qua RBAC |
| `POST /hr/entitlements` | HRPage | Cho qua RBAC |
| `POST /hr/leaves` | HRPage | Cho qua RBAC |
| `POST /hr/me/check-in` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/check-out` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/leaves` | ProfilePage | Cho qua RBAC |
| `POST /hr/me/reviews/:id/submit` | ProfilePage | Cho qua RBAC |
| `POST /hr/payslips` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/assessments/:id/approve-interview` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/assessments/:id/reject` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/candidates/:id/generate-questions` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/candidates/:id/send-assessment` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/interviews` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/jobs` | HRPage | Cho qua RBAC |
| `POST /hr/recruitment/jobs/parse-requirements` | HRPage | Cho qua RBAC |
| `POST /hr/review-campaigns` | HRPage | Cho qua RBAC |
| `POST /hr/review-questions` | HRPage | Cho qua RBAC |
| `POST /hr/shifts` | HRPage | Cho qua RBAC |
| `POST /hr/trainings` | HRPage | Cho qua RBAC |
| `POST /tasks` | WorkSpacePage | Cho qua RBAC |
| `PUT /hr/assets/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/attendances/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/employees/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/leaves/:id/approve` | HRPage | Cho qua RBAC |
| `PUT /hr/payslips/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/recruitment/jobs/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/review-campaigns/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/review-questions/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/shifts/:id` | HRPage | Cho qua RBAC |
| `PUT /hr/trainings/:id` | HRPage | Cho qua RBAC |
| `PUT /tasks/:id` | WorkSpacePage | Cho qua RBAC |

**362 cặp method/route chưa phủ** trong ít nhất một nhóm theo cách đối chiếu trên. Phạm vi lớn hơn 10 nên đợt này ghi đề xuất và giữ nguyên test. Ưu tiên ca hồi quy Bảng giá, QC, Dự án, luồng PO/kho và `POST /help/feedback` có JWT hợp lệ. Bổ sung kiểm thử riêng cho `GET /help/feedback/summary` với SYSTEM và nhóm thông thường vì đây là route mới. Các ca ghi cần fixture, payload hợp lệ và xác nhận tác động dữ liệu ngoài kiểm tra quyền.
