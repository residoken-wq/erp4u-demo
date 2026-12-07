# Kiểm thử và kiểm tra CI

## Các lớp kiểm thử

- **Unit test backend** dùng Jest và có tên `*.spec.ts`. Chạy `npm test -- --forceExit` ở thư mục gốc hoặc thêm đường dẫn đến file để chạy riêng.
- **Kiểm thử tích hợp backend** có tên `*.int-spec.ts` và cần PostgreSQL. Job `migrations` trong [CI](../.github/workflows/ci.yml) chạy `npm run test:int` với PostgreSQL 15 riêng. Để CI chạy kiểm thử tích hợp vì PostgreSQL trên máy local có thể chứa dữ liệu thật.
- **Kiểm thử frontend** chạy bằng `node --test` với Node.js 24 trong CI. Chạy `npm test` trong `frontend/`. Khi thêm file kiểm thử, phải thêm đường dẫn file vào danh sách trong script `test` của [frontend/package.json](../frontend/package.json).

Trong int-spec khởi tạo ứng dụng NestJS, gọi `stopBackgroundJobs(app)` ngay sau `await app.init()` để dừng cron, interval và timeout đã đăng ký. Trong `afterAll`, đóng ứng dụng và hủy các kết nối DB do bộ kiểm thử tự mở. [Hàm stopBackgroundJobs](../src/test-utils/stop-background-jobs.ts)

Chỉ dùng dữ liệu giả, ví dụ tên `Khách hàng Test 01` và email `khach-hang-test-01@example.com`.

## Kiểm tra route và Knowledge Hub

Chạy các lệnh sau từ thư mục gốc.

| Lệnh | Kiểm tra |
| --- | --- |
| `npm run fe:route-check` | CI đối chiếu lời gọi API từ frontend với route backend. Với URL động, khai báo vị trí gọi (`source`) và các route có thể gọi (`routes`, dạng `METHOD /path`) trong mục `dynamic`. Mục `entries` ghi ngoại lệ theo phương thức, đường dẫn và lý do. [Allowlist route](../scripts/fe-route-check.allow.json) |
| `npm run kh:validate` | CI kiểm tra registry, tham chiếu nguồn, bài hướng dẫn và bảng độ phủ của Knowledge Hub (KH). |
| `npm run kh:evidence` | Kiểm tra bổ sung khi sửa trường `evidence`. Mỗi tham chiếu phải có dạng `đường/dẫn:số_dòng` với đường dẫn tương đối trong worktree và số dòng đích hợp lệ. |
| `npm run kh:link-check` | CI đối chiếu liên kết nội bộ trong bài hướng dẫn với route frontend. Ghi đường dẫn và lý do cho ngoại lệ cần giữ. [Allowlist liên kết](../scripts/kh-link-check.allow.json) |

Workflow [Knowledge Hub documentation impact](../.github/workflows/kh-docs-impact.yml) dùng diff của PR vào `main` và các tham chiếu `evidence` để tìm bài hướng dẫn có thể bị ảnh hưởng. Xem danh sách trong phần tổng kết của workflow và cập nhật bài liên quan. Nếu không cần cập nhật, thêm một dòng riêng trong mô tả PR theo đúng cú pháp `docs-impact: none — <lý do>`, dùng dấu gạch ngang dài `—` và ghi lý do ít nhất 10 ký tự. Workflow này có tính chất cảnh báo (`continue-on-error: true`).
