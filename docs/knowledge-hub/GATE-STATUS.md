# Tình trạng Knowledge Hub trước go-live 05/01/2027

**Owner chưa thể ký G1/KH-016 và KH-027.** Bản kê ngày 02/12/2026 ghi nhận 283 bài trong mã, gồm **280 bài `review`**, 0 `approved` và 3 bài chưa có trạng thái. P0 phủ 167/167 ứng viên trong phạm vi bằng 144 bài `review`. P1 phủ 110/112 và P2 phủ 3/3. Còn 354 vị trí thiếu ảnh, trong đó 172 thuộc KH-027 và 5 ảnh pilot nằm trong số này. Xem [bản kê phát hành](RELEASE-MANIFEST.md).

## Việc chặn go-live Core

| Việc | Đã có | Còn thiếu và người thực hiện |
| --- | --- | --- |
| KH-010 · Chuẩn bài | Có schema, mẫu và ID kế thừa; G0 duyệt giữ TypeScript cho pilot. | Agent xử lý lỗi metadata nếu QA phát hiện. Owner xác nhận nghiệm thu cùng G1. |
| KH-011 · Kiểm tra tự động | Có validator trong CI và kiểm tra dữ liệu bài. | Owner chốt điều kiện CI tại G1; agent đối chiếu cấu hình với quyết định. |
| KH-012 · Điều hướng | Đã sửa alias, fragment, mục lục và focus theo báo cáo KH-012. | QA kiểm bàn phím và giao diện 360 px trên bản demo; agent xử lý lỗi. |
| KH-013 · Tìm kiếm và quyền | 72/72 truy vấn có đích đạt top-N trong báo cáo KH-013, đã sửa lọc video theo quyền/gói. | QA xác nhận menu, tìm kiếm, URL trực tiếp và quyền xem asset theo vai trò/gói trên demo. |
| KH-014 · Fixture và ảnh | Có quy trình và công cụ lập danh sách, chụp và gắn ảnh. | Owner hoặc quản trị tenant xác nhận phiên bản, chuẩn bị fixture giả và tạo tài khoản thử theo vai trò. QA chụp 5 ảnh pilot trước, rồi xử lý các ảnh P0 cần cho phát hành. Agent có thể gắn ảnh và alt text sau khi QA rà dữ liệu. |
| KH-015-GS-001 · Bắt đầu | Có bài `review` và kịch bản pilot. | QA đăng nhập bằng tài khoản thử, kiểm menu và mô tả gói Core. |
| KH-015-SAL-006 · Đơn bán | Có bài `review` và kịch bản pilot. | QA tạo SO bằng dữ liệu giả, kiểm quyền, nhãn, đường dẫn và trạng thái sau lưu. |
| KH-015-PRD-001 · BOM | Có bài `review` và kịch bản pilot. | QA thêm NPL, lưu, mở lại và kiểm hành vi theo quyền/gói. |
| KH-015 · Nghiệm thu pilot | Có hồ sơ đối chiếu mã và kịch bản cho cả ba bài. | QA độc lập lưu kết quả chạy trên demo và ảnh đúng phiên bản; BA và kỹ thuật ghi duyệt ba bài. |
| KH-016 · G1 | G0 đã được duyệt; có hồ sơ G1 đề xuất đạt có điều kiện. | Owner ký G1 sau khi nghiệm thu nền tảng, quyết định CI và duyệt pilot. |
| KH-020 · Bắt đầu | Có bài P0 để duyệt, có dùng lại pilot. | QA kiểm giao dịch đầu tiên theo gói; Owner duyệt nhóm. |
| KH-021 · Core | Có bài P0 để duyệt. | QA kiểm quyền, dữ liệu và nhập dữ liệu; Owner duyệt nhóm. |
| KH-022 · Bán hàng | Có bài P0 để duyệt. | QA chạy báo giá, SO và nhánh hủy theo quyền; Owner duyệt nhóm. |
| KH-023 · Mua hàng và kho | Có bài P0 để duyệt. | QA chạy PO, nhập/xuất, booking và đối chiếu; Owner chốt ngoại lệ, gồm hai luồng trả hàng. |
| KH-024 · Sản xuất | Có bài P0 để duyệt. | QA chạy BOM/MRP, sản xuất và QC; Owner duyệt nhóm. |
| KH-025 · Tài chính | Có bài P0 để duyệt. | QA kiểm thu/chi, công nợ và lãi gộp; Owner xác nhận phần thuộc đợt đầu theo phạm vi G0. |
| KH-026 · Quy trình và FAQ | Có bài P0 để duyệt cho BP-001–006 và FAQ trong phạm vi. | QA chạy luồng chính và ngoại lệ với fixture; BA xác nhận BP-001–003; Owner duyệt nhóm. |
| KH-027 · Gate P0 | Phủ 167/167 ứng viên trong phạm vi bằng 144 bài. | QA/BA/kỹ thuật xác minh theo module; Owner duyệt các bài thuộc phạm vi phát hành, chốt ngoại lệ P0 và ký gate. Cả 167 ứng viên hiện chưa có bài `approved`. |

[Backlog](backlog.csv) hiện có 17 dòng tới KH-026. KH-027 và KH-036 lấy điều kiện từ [bản kê](RELEASE-MANIFEST.md). Phạm vi đợt đầu theo [quyết định G0](DECISIONS.md). Chi tiết pilot và ảnh ở [hồ sơ G1](G1-REVIEW-PACK.md) và [hướng dẫn chụp ảnh](../../tools/kh-screenshots/README.md). Báo cáo QA KH-012 và KH-013 cung cấp kết quả kiểm tra nền tảng.

## Việc làm sau đợt Core

- **KH-036 · Gate P1.** Bản kê ghi 103 bài, 0 `approved`, thiếu 145 ảnh và 112 ứng viên chưa có bài `approved`. Hai mục chưa phủ là ADM-015 và ADM-025, đang đánh dấu `deferred-p2` trong ma trận. QA xác minh tính năng thuộc phạm vi P1; Owner quyết định các mục hoãn và ký gate trước khi phát hành P1.
- **Cloud và P2.** G0 xếp Cloud sau đợt Core. Kỹ thuật và QA xác minh theo baseline Cloud, Owner chốt phạm vi và duyệt xuất bản. P2 hiện phủ 3/3 ứng viên trong phạm vi.

## Khoảng trống nội dung cần theo dõi

- **Trả hàng.** Chức năng đang được làm. Theo ma trận hiện tại, INV-023 (trả nhà cung cấp) và INV-024 (khách trả hàng) chưa có luồng Core với bằng chứng. QA tìm kiếm cũng ghi nhận chưa có bài đích cho “trả hàng”. Kỹ thuật bàn giao luồng trên phiên bản demo, rồi agent soạn bài và QA kiểm. Owner quyết định hai mục có nằm trong đợt 05/01 hay được hoãn.
- **P0 unsupported (KH-C23).** 19 mục bị loại khỏi mẫu số P0 gồm GS-011, COR-002, SAL-008, SAL-017, INV-001, INV-004, INV-008, INV-021, INV-023, INV-024, PRD-015, PRD-019, PRD-023, PRD-024, PRD-028, FIN-002, FIN-010, FIN-022 và FAQ-038. Ba mục P0 `cloud-only` là GS-002, GS-012 và FAQ-036. Owner xác nhận ngoại lệ trước KH-027. Lý do theo từng mã có trong [ma trận phủ](coverage-matrix.csv).
- **QA tenant demo (KH-CLOUD1).** DES-007 và BP-007 cần chạy hành trình khách xem hoặc phản hồi qua Portal. BP-015 và WEB-014 cần thử giỏ hàng và thanh toán trên frontend cửa hàng. WEB-011 cần mở trang đích trên tenant demo đang hoạt động. Owner hoặc quản trị tenant cấp quyền trên tenant phù hợp và QA ghi kết quả trước khi duyệt nhóm bài liên quan.

## Cách duyệt theo nhóm

Chốt danh sách bài đợt đầu từ **144 bài P0 đang `review`**, duyệt ba pilot trước, rồi chia theo Bắt đầu/Core, Bán hàng, Mua hàng/Kho, Sản xuất, Tài chính trong phạm vi đã chốt và Quy trình/FAQ. Toàn bộ danh mục còn 280 bài `review` để xử lý qua các đợt. Mỗi nhóm dùng chung checklist gồm phiên bản demo, vai trò/gói, thao tác và kết quả trên fixture giả, nhánh ngoại lệ, ảnh/alt text và liên kết. QA ghi bằng chứng, BA và kỹ thuật xác nhận, Owner duyệt danh sách ID đạt. Agent có thể cập nhật `approved` theo danh sách đã ký và chạy lại bản kê.
