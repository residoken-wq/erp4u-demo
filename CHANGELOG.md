# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- Ngưng đồng bộ tự động từ upstream; repo phát triển độc lập.

## [0.25.0] - 2026-12-XX

### Added
- Tra cứu Knowledge Hub bằng đường dẫn riêng cho từng bài, tìm kiếm tiếng Việt không dấu và lọc theo gói hoặc quyền. (#47)
- Mở bài hướng dẫn liên quan ngay từ màn hình đang sử dụng. Bộ hướng dẫn bao phủ 54 màn hình. (#57) (#74)
- Gửi phản hồi Thích hoặc Không thích cho bài hướng dẫn. Hệ thống tổng hợp lượt phản hồi theo ngày mà không lưu danh tính. (#61)

### Changed
- Bổ sung công cụ chụp ảnh minh họa, tạo bản kê phát hành và kiểm tra cấu trúc dữ liệu Knowledge Hub trong CI. (#55) (#71) (#73)
- CI cảnh báo các bài hướng dẫn có thể cần cập nhật dựa trên dòng thay đổi trong pull request. (#66) (#88)

### Fixed
- Sửa cách giao diện xử lý quyền khi bật RBAC ENFORCE, gồm các màn hình tính năng nâng cao và tab Dòng tiền, đồng thời sửa các mã quyền sai. (#79) (#83) (#52) (#60)
- Trả mã lỗi phù hợp khi bản ghi nghiệp vụ bị thiếu hoặc dữ liệu không hợp lệ, thay cho lỗi máy chủ. (#77)
- Khắc phục lỗi có thể gặp khi sử dụng giao diện và kiểm tra kiểu TypeScript trong CI. (#76)
- Cải thiện khả năng tiếp cận của Knowledge Hub và bổ sung kiểm tra hồi quy cho các bài hướng dẫn. (#68)

### Security
- Siết giới hạn tần suất cho các điểm truy cập công khai, tăng cường an toàn cho mã xác thực dùng một lần và chuẩn hóa kiểm tra yêu cầu công khai, tải tệp. (#82) (#84)

### Performance
- Tăng tốc các danh sách nghiệp vụ bằng cách lọc dữ liệu trong cơ sở dữ liệu và giảm số truy vấn lặp. (#81)
- Thu gọn mã JavaScript khi đóng gói để giảm khoảng 29% dung lượng JavaScript tải ban đầu. (#87)

### Docs
- Mở rộng hướng dẫn bắt đầu, thao tác chung, bán hàng, kho, tài chính và sản xuất. (#48) (#49) (#50) (#51) (#52) (#53)
- Bổ sung hướng dẫn nhân sự, thiết kế, dự án, marketing, website, AI, quản trị, tích hợp và thuật ngữ. (#59) (#62) (#63) (#64) (#65)
- Mở rộng thư viện quy trình nghiệp vụ và câu hỏi thường gặp. (#56) (#69)
- Bổ sung hướng dẫn theo vai trò và ngành, đồng thời liên kết bài nghiệp vụ với thuật ngữ và quy trình liên quan. (#67) (#70) (#89) (#91)
- Cập nhật tài liệu đánh giá mức độ sẵn sàng bật RBAC ENFORCE và danh mục kiểm kê quyền. (#78) (#90)

### Lưu ý nâng cấp
- Khi nâng cấp cơ sở dữ liệu, áp dụng migration `1795318000000-HelpArticleFeedbackDaily` để lưu số lượt phản hồi bài hướng dẫn theo ngày. (#61)
- Quản trị viên có thể chạy `npm run kh:manifest` để tạo bản kê Knowledge Hub và `npm run rbac:inventory` để kiểm kê các điểm truy cập theo quyền. (#71) (#90)

## [1.0.0-demo] - 2026-08-15

### Added
- 🚀 Initial public open-source release of ERP4U.
- 🔒 AES-256-GCM Column-Level Encryption for PII data across 6 core entities.
- 🌱 Comprehensive Vietnamese mock business seed data suite.
- 🐳 Self-contained Docker Compose one-command demo stack.
- 🔔 Native Server-Sent Events (SSE) notification streaming.
- 📋 Modular ERP features: Sales, BOM, Production, Inventory, HR, Finance, Purchasing.
- 📄 AGPL-3.0 Open Source Licensing & community contribution guidelines.
