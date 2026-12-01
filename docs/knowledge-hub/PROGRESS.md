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
| KH-012 | Đã triển khai URL bài, breadcrumb, mục lục và bài liên quan | .agent/reports/KH-T1.md và kiểm tra route |
| KH-013 | Đã triển khai tìm không dấu, lọc theo gói, quyền và trạng thái | helpSearch.test.ts và .agent/reports/KH-T1.md |
| KH-015-text | Xong ba bản text ở trạng thái review | GS-001 và SAL-006 cập nhật từ intro và sales-create. PRD-001 có bài BOM riêng, liên kết đến mrp-guide |
| KH-014 | Chờ QA chụp ảnh thật theo vai trò | Chú thích TODO trong các bài pilot chỉ rõ tên tệp, route và vai trò |
| KH-016 | Chờ Owner duyệt G1 | Xác minh tenant demo, ảnh và duyệt nội dung sau QA |
| KH-C1 | Bản review, chờ ảnh và duyệt | 8 bài mới. GS-010 dùng SAL-006. Ma trận ghi phạm vi Cloud và checklist chưa có. Xem .agent/reports/KH-C1.md |
| KH-C2 | 27 bài CORE ở trạng thái review, bao phủ 29 ứng viên. COR-002 unsupported | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C2.md. Chờ QA theo vai trò và ảnh KH-014 |
| KH-C3 | 21 bài SALES ở trạng thái review, chờ ảnh KH-014 và QA | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C3.md |

# Tiến độ Phase 2

| Task | Trạng thái | Bằng chứng |
| --- | --- | --- |
| KH-C4 | 17 bài review cho 22/28 ứng viên INVENTORY (KH-023). Còn 6 ứng viên unsupported trong Core. Chờ ảnh và QA theo vai trò. | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C4.md |
| KH-C6 (KH-025) | 13 bài FINANCE ở trạng thái review, 3 ứng viên unsupported. Chờ QA, ảnh và duyệt | .agent/reports/KH-C6.md, coverage-matrix.csv, article-inventory.csv |
| KH-C5 | 18 bài PRODUCTION ở review, chờ KH-014 và QA | 25/30 mục có bài, 5 mục unsupported. Xem .agent/reports/KH-C5.md |
| KH-C7b (KH-026) | 6 quy trình và 29 FAQ ở trạng thái review. Chờ QA theo vai trò, ảnh KH-014 và duyệt | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C7b.md |

# Tiến độ Phase 3

| Task | Trạng thái | Bằng chứng |
| --- | --- | --- |
| KH-C8 (KH-030) | 14 bài HR mới, 2 bài cập nhật (hr-overview, designs-guide) ở trạng thái review. DESIGN 10 cloud-only, 2 unsupported; HR 6 unsupported. Chờ ảnh KH-014 và QA. | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C8.md, frontend/src/data/help/articles/hr.ts, frontend/src/data/help/articles/design.ts |
| KH-C8b | 7 bài DESIGN mới cho 10 ứng viên cloud-only ở trạng thái review (gộp DES-002 vào DES-001, DES-006 vào DES-005, DES-008 vào DES-010). DES-004, DES-009 giữ unsupported. designs-guide cập nhật quyền và SHA. | coverage-matrix.csv, article-inventory.csv, frontend/src/data/help/articles/design.ts, frontend/src/data/help/helpTopicsData.ts, .agent/reports/KH-C8b.md |
| KH-C9 (KH-031) | 11 bài mới ở trạng thái review, 2 bài CORE cập nhật cho 3 ứng viên, 9 unsupported và 7 cloud-only. Chờ QA, ảnh KH-014 và duyệt | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C9.md |
| KH-C10 (KH-032) | 32 bài WEBSITE và AI ở trạng thái review. WEB-015 unsupported. Chờ QA trên tenant demo, ảnh KH-014 và duyệt. | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C10.md |
| KH-C14 (KH-034) | 10 quy trình BP-007…016 ở trạng thái review. Chờ QA theo vai trò, ảnh KH-014 và duyệt | frontend/src/data/help/articles/processes.ts, coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C14.md |
| KH-C11 (KH-033) | 12 bài quản trị, 15 thuật ngữ và 7 FAQ mới ở trạng thái review. Dùng lại 8 mục quản trị. | coverage-matrix.csv, article-inventory.csv và .agent/reports/KH-C11.md. Chờ ảnh KH-014, xác nhận SHA và QA theo vai trò. |
| KH-C21 · Phủ route | 41/54 → 54/54 route có bài. Thêm 11 bài review và gắn lại 2 bài hiện có. Chờ QA theo vai trò và ảnh KH-014. | .agent/reports/KH-C21.md, article-inventory.csv |

# Tiến độ Phase 4

| Task | Trạng thái | Bằng chứng |
| --- | --- | --- |
| KH-040 (KH-C13) | 10 hướng dẫn theo vai trò ở trạng thái review. Chờ xác nhận SHA, QA theo vai trò và ảnh KH-014. | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C13.md |
| KH-041 (KH-C16) | Bảy playbook IND-001 đến IND-007 ở trạng thái review. Chờ QA theo vai trò và xác nhận ID thuật ngữ. | coverage-matrix.csv, article-inventory.csv, .agent/reports/KH-C16.md |
