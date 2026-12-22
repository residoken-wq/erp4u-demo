# Chụp ảnh hướng dẫn Knowledge Hub

Owner tạo một tài khoản giả **Học viên Test 01** trên tenant demo, gán nhóm quyền chỉ xem đủ các phân hệ cần chụp. Kiểm tra tenant đang chạy đúng phiên bản cần minh họa và chỉ dùng dữ liệu giả. Tenant demo có thể được reset dữ liệu định kỳ.

Từ thư mục gốc:

```sh
cd tools/kh-screenshots
npx playwright install chromium
npm run manifest
KH_SHOT_USER=... KH_SHOT_PASSWORD=... npm run capture
npm run apply
```

Nếu PNG vẫn vượt 150 KB sau khi tối ưu hoặc không có ffmpeg và PNG vượt 150 KB, `capture` tự chuyển ảnh sang WebP và ghi tên thực tế vào báo cáo.
Khi thiếu ảnh dự kiến, `apply` tìm ảnh cùng tên với đuôi còn lại giữa PNG và WebP.

Nếu chạy PowerShell, dùng hai biến môi trường trong phiên hiện tại:

```powershell
$env:KH_SHOT_USER='...'
$env:KH_SHOT_PASSWORD='...'
npm run capture
Remove-Item Env:KH_SHOT_USER, Env:KH_SHOT_PASSWORD
```

Các dấu `...` là giá trị giữ chỗ. Cấp thông tin đăng nhập qua môi trường của tiến trình bằng phương thức tránh lưu mật khẩu trong lịch sử shell. Nếu chưa có dependencies, chạy `npm ci` trong thư mục công cụ.

- `manifest` quét lại TODO trong mã nguồn mỗi lần chạy và ghi vị trí `file:dòng`. `stepIndex` bắt đầu từ 0. Route chứa tham số chưa xác định được đánh dấu `route-param`.
- `capture` quét lại TODO, dùng mặc định `https://erp4u-demo.conix.cloud` và ghi kết quả vào `capture-report.json`. Có thể đặt `KH_SHOT_BASE_URL` thành URL của tenant demo tương thích, hoặc dùng `KH_SHOT_ONLY` để chọn tiền tố tên tệp, ví dụ `COR-001`. Ảnh trang đăng nhập được chụp khi form còn trống. Nếu đợt chỉ cần ảnh đó thì không gửi yêu cầu đăng nhập.
- Công cụ chụp trạng thái mặc định của route, giữ ghi chú gốc trong báo cáo và không tự mở tab hoặc modal. Các route `/system/settings` được bỏ qua để tránh chụp cài đặt có thể chứa khóa. Kiểm tra các mục `page-only`, `skip` và lỗi trước khi sử dụng ảnh.
- Rà **từng ảnh trước khi chạy apply và trước khi commit**. Giữ lại ảnh đúng bước và đúng vai trò, chỉ có dữ liệu giả, không có mật khẩu, khóa, token hoặc thông tin cá nhân. Kiểm tra cả ảnh cũ còn trong `frontend/public/help/screenshots/` vì `apply` ghép theo tên tệp hiện có. `apply` thêm đường dẫn ảnh vào bước tương ứng và xóa TODO đã xử lý.
## Quay video có kết quả

Chỉ chạy kịch bản ghi dữ liệu trên tenant demo được đặt lại mỗi đêm. Kiểm tra `KH_SHOT_BASE_URL` trước khi chạy và chỉ dùng dữ liệu giả. Mặc định công cụ chặn ghi sau đăng nhập. Đặt `allowSameOriginWrite: true` trên từng kịch bản cần lưu thật như `SAL-001`. Quyền này áp dụng cả khi chỉ chụp ảnh. Công cụ chỉ cho phép POST, PUT và PATCH cùng origin, vẫn chặn gửi tin, đặt vận chuyển, thanh toán, webhook, quản trị và xóa.

Ở bước cuối, bấm Lưu rồi dùng `{ type: 'expect', text: 'Tạo báo giá thành công', exact: true }` hoặc định vị kết quả bằng `role` và `name`. Ghi mô tả ngắn vào `result`. Video giữ hình cuối thêm `resultHoldMs` (mặc định 2500 ms). Kịch bản thiếu `expect` vẫn chạy và nhận cảnh báo `video-no-result` trong `capture-report.json` khi quay.

Khi quay, dùng các action `click`, `fill`, `select`, `date`, `hover` để thấy chuột di chuyển trước thao tác. Ảnh tĩnh luôn ẩn con trỏ và vòng nhấn. Đặt `KH_SHOT_SKIP_VIDEO=1` để bỏ qua quay và các khoảng dừng dành cho video.

## Kiểm tra nhanh màn hình

Quét toàn bộ route tĩnh trong `frontend/src/App.tsx` (chỉ đọc, chặn mọi API khác `GET` trừ đăng nhập/refresh) để phát hiện API 4xx/5xx, lỗi console/`pageerror`, trang trắng hoặc màn hình "Đã xảy ra lỗi":

```sh
cd tools/kh-screenshots
SMOKE_ROLES="Admin,Kinh doanh,Kho,Kế toán" node smoke-routes.mjs
```

Trong PowerShell:

```powershell
$env:SMOKE_ROLES = 'Admin,Kinh doanh,Kho,Kế toán'
node tools/kh-screenshots/smoke-routes.mjs
```

Biến môi trường tuỳ chọn:
- `SMOKE_BASE_URL`: mặc định `https://erp4u-demo.conix.cloud`.
- `SMOKE_ROLES`: danh sách vai trò demo phân cách dấu phẩy (mặc định `Admin`).
- `SMOKE_ROUTES`: thêm route bổ sung phân cách dấu phẩy.

Kết quả được xuất ra `.agent/tmp/DEMO-SMOKE1/report.json` và `.agent/tmp/DEMO-SMOKE1/report.md` (ghi riêng 403 của vai trò không phải Admin vào mục tham khảo).


