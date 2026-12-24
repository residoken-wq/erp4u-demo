# Gửi lại an toàn cho API công khai (Idempotency-Key)

Các API ghi dữ liệu công khai (không cần đăng nhập) chạy trong một transaction. Chúng nhận thêm khoá chống ghi trùng: khi mạng chập chờn và bên gọi gửi lại cùng một yêu cầu, hệ thống trả lại kết quả lần đầu thay vì tạo bản ghi thứ hai.

**Khoá là tuỳ chọn.** Thiếu khoá thì yêu cầu vẫn được xử lý như cũ, nhưng không có bảo vệ chống ghi trùng. Bên tích hợp **nên** gửi khoá cho mọi lần ghi.

## Cách gửi

- Header `Idempotency-Key: <khoá>` (ưu tiên), hoặc trường `client_request_id` trong body JSON.
- Mỗi thao tác của người dùng sinh **một** khoá mới. Khi gửi lại thao tác đó (retry), dùng lại đúng khoá và đúng nội dung.
- Khuyến nghị dùng UUID ngẫu nhiên (`crypto.randomUUID()` trên trình duyệt hoặc Node 19+).

## Kết quả khi gửi lại

| Tình huống | Kết quả |
|---|---|
| Cùng khoá, cùng nội dung | Trả lại kết quả đã lưu của lần đầu, không ghi thêm. |
| Cùng khoá, nội dung khác | `409 Conflict` "Mã yêu cầu đã được dùng cho nội dung khác." |
| Khoá sai định dạng (portal) | `400 Bad Request`. |
| Không có khoá | Xử lý như yêu cầu mới. |

## Các API áp dụng

| API | Định dạng khoá được nhận |
|---|---|
| `POST /public/recruitment/apply` (nộp hồ sơ tuyển dụng) | **Chỉ UUID** (phiên bản 1–8). Khoá khác bị bỏ qua và yêu cầu được xử lý như không có khoá. Khi phát lại, kết quả không chứa token portal. |
| `POST /public/portal/quote/:uuid/action` (khách chấp nhận/từ chối báo giá) | Tối đa 64 ký tự `[A-Za-z0-9_-]`. |
| `POST /public/portal/reorder/:slug` | Tối đa 64 ký tự `[A-Za-z0-9_-]`. |
| `POST /public/portal/promotion/:slug/:id/order` | Tối đa 64 ký tự `[A-Za-z0-9_-]`. |
| `POST /public/portal/custom-order/:slug` | Tối đa 64 ký tự `[A-Za-z0-9_-]`. |

UUID thoả cả hai định dạng, nên dùng UUID cho mọi API là đơn giản nhất.

## Ví dụ: trang tuyển dụng bên ngoài

```js
const key = crypto.randomUUID(); // sinh một lần khi người dùng bấm "Nộp hồ sơ"

async function submit(payload, attempt = 0) {
  // <địa-chỉ-API>: địa chỉ backend của tenant (qua reverse proxy thường có thêm tiền tố, ví dụ /api)
  const res = await fetch('https://<địa-chỉ-API>/public/recruitment/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(payload),
  });
  if (res.status >= 500 && attempt < 2) return submit(payload, attempt + 1); // gửi lại cùng khoá
  return res.json();
}
```

Hiện chưa có kế hoạch bắt buộc khoá. Nếu sau này bắt buộc, bên tích hợp sẽ được báo trước.
