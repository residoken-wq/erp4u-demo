# PAGING-PR4 — state: partial (chưa push theo chỉ thị; int-spec chưa chạy — CI chạy)

Branch: perf/products-paging-booking (base perf/products-paging-api). Commit: xem `git log -1`.

## Đã làm
- `GET /products?page&month=YYYY-MM`: month validate strict. Booking tính bằng MỘT subquery SQL gộp (TEMPORARY+CONFIRMED, bỏ đơn CANCELLED, lọc delivery_date theo tháng, combo cộng dồn xuống thành phần = qty*quantity, combo không có số riêng) — cùng công thức `PlanningService.getBookingStats`. Giá trị cho trang: 1 truy vấn theo đúng id trang; sort: join cùng subquery, phân trang ở SQL.
- Trường `display_booking_stock`/`display_approved_booking_stock` chỉ trả khi gói PRODUCTION bật (ENTITLEMENT_PROVIDER) và PRODUCTION:view (hasAny theo groupId). Thiếu → bỏ trường, không lỗi. Không có provider/không có user → coi như không có.
- Sort `booking`/`approved_booking` (asc/desc, phá hoà id DESC như #727); thiếu quyền → 403. Không chọn tháng: dùng cột lưu sẵn.
- Test: unit (parse month, gating 3 tổ hợp) pass; int-spec bổ sung (số tính tay theo công thức cũ, tháng rỗng, combo, thiếu quyền, sort) — CHƯA CHẠY (cấm Postgres local), CI chạy.

## Checks
- `npx tsc --noEmit -p .` → exit 0, không lỗi.
- `npx jest -w 2 src/products src/planning --forceExit` (bỏ int-spec): Test Suites 26 passed; Tests 262 passed, 4 skipped.

## Lệch/câu hỏi cho Planning Manager
- Q1: FE cũ khi chọn tháng mà không có booking nào (map rỗng) rơi về số lưu sẵn; task yêu cầu "tháng không booking = 0" nên API trả 0. Nếu muốn y hệt FE cũ thì báo.
- Q2: "Khả dụng" không có sort riêng: tồn combo tính ở app (populateComboDescriptions) nên sort SQL sẽ sai; chỉ hỗ trợ booking/approved_booking.
- Int-spec không so trực tiếp với `PlanningService.getBookingStats` (constructor nặng); so với số tính tay theo công thức đó.
- Combo lồng combo không expand (giống bản cũ). booking_stock/approved_booking_stock lưu sẵn vẫn có trong item như #727 (chưa strip).
- Chưa sửa FE (ngoài phạm vi); không chạy fe-route-check vì không đổi FE.
- Subquery booking dùng `:bkMonth` qua leftJoin chuỗi — chưa xác minh với Postgres thật (cấm chạy local); CI int-spec sẽ xác nhận.
