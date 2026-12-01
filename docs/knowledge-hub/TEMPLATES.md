# Mẫu bài hướng dẫn thao tác

Dùng một mục trong helpTopicsData.ts. Giữ ID ổn định từ backlog. Dùng legacyId khi chuyển bài cũ sang ID backlog để liên kết cũ vẫn mở đúng bài.

1. **Tiêu đề và mục đích.** Dùng động từ và nêu kết quả người đọc muốn đạt được.
2. **Đối tượng và điều kiện trước khi làm.** Ghi audience, packages và permissions theo mã hệ thống. Nêu dữ liệu hoặc chứng từ cần có và dùng ví dụ giả rõ ràng.
3. **Đường dẫn và bước thực hiện.** Ghi menu, route và các bước đánh số. Chép đúng nhãn đang hiển thị. Ghi biến thể theo kích thước màn hình nếu có.
4. **Kết quả và trạng thái.** Nêu cách xác nhận thành công và mã trạng thái nếu có.
5. **Bảng trường.** Ghi tên trường, bắt buộc, định dạng, mặc định và giới hạn khi thao tác có biểu mẫu.
6. **Tác động và ngoại lệ.** Ghi tác động nghiệp vụ, các nhánh, cách hủy hoặc hoàn tác được hỗ trợ và cách xử lý lỗi.
7. **Bài liên quan.** Ghi ID đích trong related.
8. **Bằng chứng.** Ghi verifiedAt gồm SHA và ngày YYYY-MM-DD, cùng evidence gồm các tham chiếu file:dòng cho nhãn, route, quyền, gói và trạng thái.

Đặt type là howto. Dùng status draft khi soạn, review khi chuyển duyệt và approved sau khi duyệt. Với bước cần ảnh, để chú thích theo mẫu sau cho QA chụp giao diện đúng phiên bản và vai trò.

    // TODO(KH-014 screenshot): <article-id>-step-<nn>-vi.webp — route, vai trò

## Miễn kiểm tra ảnh hưởng tài liệu trên PR

Workflow Knowledge Hub chạy khi mở, mở lại, đẩy thay đổi hoặc sửa mô tả PR vào `main`. Script `scripts/kh-doc-impact.mjs` so dòng thay đổi ở cả hai phía của diff với dòng hoặc khoảng dòng trong evidence, mở rộng mặc định 5 dòng ở mỗi đầu (`--window` để đổi). Evidence thiếu số dòng và file bị xoá hoặc đổi tên được đối chiếu theo cả file.

Khi workflow liệt kê bài có thể bị ảnh hưởng, rà soát và cập nhật bài tương ứng. Script dùng các file trong diff để nhận biết PR đã sửa các file chứa những bài đó. Nếu đã rà soát và xác định bài vẫn đúng, thêm một dòng riêng vào mô tả PR theo mẫu sau, với lý do ít nhất 10 ký tự sau dấu gạch dài:

    docs-impact: none — Chỉ đổi bố cục mã nguồn, thao tác và nhãn vẫn như cũ.

Job ghi danh sách bài và vị trí evidence vào phần tóm tắt workflow. Cảnh báo không chặn merge.
