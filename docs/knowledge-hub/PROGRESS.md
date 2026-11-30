# Tiến độ Phase 0

| Task | Trạng thái | Bằng chứng |
| --- | --- | --- |
| KH-000 | Đã thử baseline, còn lỗi môi trường | AUDIT_REPORT.md, BLOCKERS.md và kết quả thực thi trong status |
| KH-001 | Đã kiểm mã nguồn, QA runtime pending | AUDIT_REPORT.md, mục KH-001 |
| KH-002 | Đã lập registry từ nguồn và phân loại unknown | feature-registry.json |
| KH-003 | Đã lập inventory và ma trận ứng viên, bước UI kiểm theo mẫu | article-inventory.csv, coverage-matrix.csv |
| KH-004 | Đã mô tả vòng đời chính và các nhánh có bằng chứng | AUDIT_REPORT.md, mục KH-004, DECISIONS.md |
| KH-005 | Đã lập đề xuất, chờ duyệt G0 | backlog.csv, AUDIT_REPORT.md, DECISIONS.md, BLOCKERS.md |

# Tiến độ Phase 1

| Task | Trạng thái | Bằng chứng |
| --- | --- | --- |
| KH-010 | Xong schema và mẫu hướng dẫn | frontend/src/data/help/types.ts, TEMPLATES.md |
| KH-011 | Xong kiểm tra tự động | helpArticles.test.ts chạy trong npm test và workflow CI. Validator registry vẫn chạy |
| KH-015-text | Xong ba bản text ở trạng thái review | GS-001 và SAL-006 cập nhật từ intro và sales-create. PRD-001 có bài BOM riêng, liên kết đến mrp-guide |
| KH-014 | Chờ QA chụp ảnh thật theo vai trò | Chú thích TODO trong các bài pilot chỉ rõ tên tệp, route và vai trò |
| KH-016 | Chờ Owner duyệt G1 | Xác minh tenant demo, ảnh và duyệt nội dung sau QA |

# Tiến độ Phase 2

| Task | Trạng thái | Bằng chứng |
| --- | --- | --- |
| KH-C4 | 17 bài review cho 22/28 ứng viên INVENTORY (KH-023). Còn 6 ứng viên unsupported trong Core. Chờ ảnh và QA theo vai trò. | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C4.md |
