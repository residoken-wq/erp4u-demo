# Blockers tại G0

| ID | Điều còn thiếu | Bằng chứng cần thu | Đầu mối |
| --- | --- | --- | --- |
| B-01 | Baseline Node không chạy được công cụ | Chạy lại build, Jest, frontend build/test, RBAC inventory ở worktree có thể phân giải đường dẫn | Planning Manager |
| B-02 | Chưa kiểm trực tiếp help và Dev Docs | SHA triển khai, bằng chứng theo vai trò, gói bật/tắt, đường dẫn trực tiếp, menu, tìm kiếm và quyền tải asset | QA và quản trị tenant |
| B-03 | Chưa có tenant test, ảnh thật và dữ liệu mẫu | Tenant riêng, tài khoản thử theo vai trò, fixture giả, ảnh đúng phiên bản có rà soát dữ liệu nhạy cảm | QA và người chụp |
| B-04 | Chưa kiểm Cloud | Repo/phiên bản được phép và bằng chứng endpoint, billing, add-on, gói/quyền, dữ liệu gửi/lưu của trợ lý | Kỹ thuật Cloud |
| B-05 | Chờ phê duyệt và người duyệt | Chốt phạm vi, chính sách xuất bản, phương án TS/Markdown, người duyệt BA/kỹ thuật/QA, quyền phát hành | Owner |
| B-06 | Nội dung có dấu hiệu dữ liệu thật | Rà vị trí gắn `possible-real-data`, thay bằng fixture giả khi được giao cập nhật nội dung | BA và người duyệt riêng tư |

## Discrepancies cần kiểm thực tế

- B-02 cần replay BP-001 và BP-002 theo vai trò. Xác minh sự khác nhau giữa NCC báo hoàn tất, kho xác nhận nhận hàng và kế toán ghi chi, cùng sai lệch nhãn/deep link của SAL-006. Xem DECISIONS.md.
- Ảnh thương mại của media và nhãn bản phát hành trong help cần được xác minh trước khi dùng làm bằng chứng triển khai. `frontend/src/data/help/knowledgeMediaData.ts:11`, `frontend/src/data/help/changelogData.ts:8`.
