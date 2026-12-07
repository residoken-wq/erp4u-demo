# Bản kê phát hành Knowledge Hub

- Ngày (UTC): 2026-12-07
- SHA: 54c3f1f
- Tổng số bài: 315
- Ảnh còn thiếu: 355
- Bài có trường image: 0

## Số bài theo tiền tố và trạng thái

| Tiền tố | draft | review | approved | không trạng thái |
| --- | ---: | ---: | ---: | ---: |
| GS | 0 | 11 | 0 | 0 |
| COR | 0 | 29 | 0 | 0 |
| SAL | 0 | 25 | 0 | 0 |
| INV | 0 | 24 | 0 | 0 |
| PRD | 0 | 24 | 0 | 0 |
| FIN | 0 | 16 | 0 | 0 |
| HR | 0 | 15 | 0 | 0 |
| DES | 0 | 7 | 0 | 0 |
| PJT | 0 | 9 | 0 | 0 |
| MKT | 0 | 4 | 0 | 0 |
| WEB | 0 | 14 | 0 | 0 |
| AI | 0 | 22 | 0 | 0 |
| ADM | 0 | 13 | 0 | 0 |
| GLO | 0 | 15 | 0 | 0 |
| BP | 0 | 16 | 0 | 0 |
| FAQ | 0 | 49 | 0 | 0 |
| ROLE | 0 | 10 | 0 | 0 |
| IND | 0 | 7 | 0 | 0 |
| khác | 0 | 2 | 0 | 3 |

## Độ phủ ứng viên

Một ứng viên trong phạm vi được tính phủ khi ít nhất một bài được ánh xạ có trạng thái review hoặc approved trong mã nguồn.

| Phase | Đã phủ | Trong phạm vi | Tỷ lệ |
| --- | ---: | ---: | ---: |
| P0 | 188 | 188 | 100% |
| P1 | 110 | 112 | 98.21% |
| P2 | 3 | 3 | 100% |

GS-002, GS-012 và FAQ-036 đang ở trạng thái `review`. QA cần đối chiếu các hành vi Cloud theo PR #125 (chưa merge). Chi tiết theo từng mã có trong [ma trận phủ](coverage-matrix.csv).

### Ứng viên loại khỏi mẫu số

- P0 · unsupported (1): FAQ-038
- P0 · cloud-only (0): Không có
- P0 · deferred (0): Không có
- P1 · unsupported (20): DES-004, DES-009, HR-004, HR-013, HR-018, HR-022, HR-024, HR-025, MKT-002, MKT-004, MKT-005, MKT-006, MKT-007, MKT-009, MKT-010, MKT-016, MKT-017, WEB-015, ADM-013, ADM-016
- P1 · cloud-only (18): MKT-008, MKT-011, MKT-012, MKT-013, MKT-014, MKT-015, MKT-018, WEB-001, WEB-002, WEB-003, WEB-004, WEB-005, WEB-006, WEB-010, WEB-012, WEB-013, WEB-014, ADM-023
- P1 · deferred (0): Không có
- P2 · unsupported (0): Không có
- P2 · cloud-only (18): AI-001, AI-002, AI-003, AI-004, AI-005, AI-006, AI-007, AI-008, AI-009, AI-010, AI-011, AI-012, AI-013, AI-014, AI-015, AI-016, AI-017, AI-018
- P2 · deferred (0): Không có

### Ứng viên chưa xác định, vẫn tính trong mẫu số

- P0 (0): Không có
- P1 (0): Không có
- P2 (0): Không có

## Điều kiện còn thiếu cho từng gate

### G1

- 3 bài trong mã nguồn, 0 bài approved, thiếu 5 ảnh.
- 3 bài pilot chưa approved: GS-001, SAL-006, PRD-001.

### KH-027

- 167 bài trong mã nguồn, 0 bài approved, thiếu 174 ảnh.
- 188 ứng viên chưa có bài approved: GS-001, GS-002, GS-003, GS-004, GS-005, GS-006, GS-007, GS-008, GS-009, GS-010, GS-011, GS-012, COR-001, COR-002, COR-003, COR-004, COR-005, COR-006, COR-007, COR-008, COR-009, COR-010, COR-011, COR-012, COR-013, COR-014, COR-015, COR-016, COR-017, COR-018, COR-019, COR-020, COR-021, COR-022, COR-023, COR-024, COR-025, COR-026, COR-027, COR-028, COR-029, COR-030, SAL-001, SAL-002, SAL-003, SAL-004, SAL-005, SAL-006, SAL-007, SAL-008, SAL-009, SAL-010, SAL-011, SAL-012, SAL-013, SAL-014, SAL-015, SAL-016, SAL-017, SAL-018, SAL-019, SAL-020, SAL-021, SAL-022, SAL-023, SAL-024, SAL-025, INV-001, INV-002, INV-003, INV-004, INV-005, INV-006, INV-007, INV-008, INV-009, INV-010, INV-011, INV-012, INV-013, INV-014, INV-015, INV-016, INV-017, INV-018, INV-019, INV-020, INV-021, INV-022, INV-023, INV-024, INV-025, INV-026, INV-027, INV-028, PRD-001, PRD-002, PRD-003, PRD-004, PRD-005, PRD-006, PRD-007, PRD-008, PRD-009, PRD-010, PRD-011, PRD-012, PRD-013, PRD-014, PRD-015, PRD-016, PRD-017, PRD-018, PRD-019, PRD-020, PRD-021, PRD-022, PRD-023, PRD-024, PRD-025, PRD-026, PRD-027, PRD-028, PRD-029, PRD-030, FIN-001, FIN-002, FIN-003, FIN-004, FIN-005, FIN-006, FIN-007, FIN-008, FIN-009, FIN-010, FIN-011, FIN-012, FIN-013, FIN-014, FIN-015, FIN-016, FIN-017, FIN-018, FIN-019, FIN-020, FIN-021, FIN-022, BP-001, BP-002, BP-003, BP-004, BP-005, BP-006, FAQ-001, FAQ-002, FAQ-003, FAQ-004, FAQ-005, FAQ-006, FAQ-007, FAQ-008, FAQ-009, FAQ-010, FAQ-011, FAQ-012, FAQ-013, FAQ-014, FAQ-015, FAQ-016, FAQ-017, FAQ-018, FAQ-019, FAQ-020, FAQ-021, FAQ-022, FAQ-023, FAQ-024, FAQ-025, FAQ-026, FAQ-027, FAQ-028, FAQ-033, FAQ-034, FAQ-035, FAQ-036, FAQ-037, FAQ-039, FAQ-040.

### KH-036

- 103 bài trong mã nguồn, 0 bài approved, thiếu 145 ảnh.
- 112 ứng viên chưa có bài approved: BP-007, BP-008, BP-009, BP-010, BP-011, BP-012, BP-013, DES-001, DES-002, DES-003, DES-005, DES-006, DES-007, DES-008, DES-010, DES-011, DES-012, HR-001, HR-002, HR-003, HR-005, HR-006, HR-007, HR-008, HR-009, HR-010, HR-011, HR-012, HR-014, HR-015, HR-016, HR-017, HR-019, HR-020, HR-021, HR-023, MKT-001, MKT-003, PJT-001, PJT-002, PJT-003, PJT-004, PJT-005, PJT-006, PJT-007, PJT-008, PJT-009, PJT-010, PJT-011, PJT-012, WEB-007, WEB-008, WEB-009, WEB-011, ADM-002, ADM-003, ADM-004, ADM-005, ADM-012, ADM-014, ADM-020, ADM-021, ADM-022, ADM-024, ADM-018, ADM-019, GLO-001, GLO-002, GLO-003, GLO-004, GLO-005, GLO-006, GLO-007, GLO-008, GLO-009, GLO-010, GLO-011, GLO-012, GLO-013, GLO-014, GLO-015, FAQ-029, FAQ-030, FAQ-031, FAQ-032, ADM-001, ADM-006, ADM-007, ADM-008, ADM-009, ADM-010, ADM-011, ADM-017, ADM-015, ADM-025, ROLE-001, ROLE-002, ROLE-003, ROLE-004, ROLE-005, ROLE-006, ROLE-007, ROLE-008, ROLE-009, ROLE-010, IND-001, IND-002, IND-003, IND-004, IND-005, IND-006, IND-007.

G1 còn cần bằng chứng nghiệm thu nền tảng và pilot. KH-027 cần phê duyệt các ngoại lệ P0. KH-036 cần bằng chứng xác minh các tính năng trong phạm vi và quyết định của Owner cho các mục hoãn.

## Đối chiếu danh mục

- Số bản ghi hợp lệ trong article-inventory.csv: 338
- Bản ghi sai số cột đã bỏ qua: Không có
- Chỉ có trong mã nguồn (0): Không có
- Chỉ có trong danh mục (23): qc-guide, sales-easyinvoice, sales-order-detail-full-guide, sales-process, finance-so-profit, finance-guide, finance-supplier-payment, sales-pos, inventory-guide, supplier-stock, video-easyinvoice, video-mrp-nesting, video-designs-workflow, video-sales-order-create, video-mrp-planning, video-finance-so-profit, video-inventory-conversion, video-hr-attendance, release-2026-09-dntt, release-2026-09, release-2026-04, release-2026-02, release-2026-01
