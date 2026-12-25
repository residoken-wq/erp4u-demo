// Demo từng trả lỗi khi gọi AI. Chỉ soạn câu hỏi giả, không gửi hoặc tải tệp.
import { fileURLToPath } from 'node:url';
import { blurSidebarSetup } from '../scenario-helpers.mjs';

function scenario(id, route, result, ...actions) {
    return {
        route, role: 'Admin', setup: [blurSidebarSetup], result,
        steps: [{
            stepIndex: 0, file: `${id}-step-01-vi.png`,
            actions: [{ type: 'goto', path: route }, ...actions],
        }],
    };
}

const placeholder = 'Hỏi ERP4U Copilot bất cứ điều gì về ERP...';
const copilotButton = page => page.locator('.ant-float-btn').filter({ has: page.locator('.anticon-robot') });
const openCopilot = [
    { type: 'custom', fn: async ({ page }) => {
        await copilotButton(page).click();
    } },
    { type: 'wait', placeholder },
];

function checkQuestion(matches) {
    return { type: 'custom', fn: async ({ page }) => {
        const value = await page.getByPlaceholder(placeholder).inputValue();
        if (!matches(value)) throw new Error('Nội dung câu hỏi Copilot không khớp');
    } };
}

function draft(id, question) {
    return scenario(id, '/', `Ô nhập Copilot hiển thị câu hỏi chưa gửi “${question}”.`,
        ...openCopilot,
        { type: 'fill', placeholder, value: question },
        checkQuestion(value => value === question),
        { type: 'expect', text: `${question.length}/4000`, exact: true });
}


// ---- Nhóm cần S13 (gói AI bật + nháp đơn mua chờ duyệt, tài khoản Admin) ----
const S13_CONVERSATION = 'DEMO-S13 Soạn nháp đơn mua hàng';
const openDraftConversation = [
    ...openCopilot,
    { type: 'click', role: 'button', name: /unordered-list/i, within: 'dialog' },
    // Hội thoại seed gắn cho tài khoản admin (S13_OWNER_USERNAME); demo-button Admin đăng nhập đúng tài khoản này.
    // Danh sách rỗng nghĩa là demo chưa có dữ liệu S13 (chưa seed hoặc đã reset) — báo rõ thay vì timeout 20s.
    { type: 'custom', fn: async ({ page }) => {
        const dialog = page.getByRole('dialog').last();
        const found = dialog.getByText(S13_CONVERSATION).first();
        const empty = dialog.getByText('Chưa có cuộc trò chuyện nào').first();
        await Promise.race([found.waitFor({ state: 'visible', timeout: 15000 }), empty.waitFor({ state: 'visible', timeout: 15000 })]).catch(() => {});
        if (!(await found.isVisible().catch(() => false))) {
            throw new Error('Demo chưa có hội thoại "' + S13_CONVERSATION + '" của tài khoản admin: chạy lại seed S13 trên demo.');
        }
    } },
    { type: 'click', text: S13_CONVERSATION },
    { type: 'wait', role: 'button', name: 'Bỏ nháp', within: 'dialog' },
];
function s13Scenario(id, route, result, write, actions, extraSetup = []) {
    return {
        route, role: 'Admin', needsSeed: 'S13', setup: [blurSidebarSetup, ...extraSetup], result, resultHoldMs: 2500,
        ...(write && { allowSameOriginWrite: true }),
        steps: [{ stepIndex: 0, file: `${id}-step-01-vi.png`, actions: [{ type: 'goto', path: route }, ...actions] }],
    };
}
const captureOcrConfigSetup = {
    type: 'custom',
    fn: async ({ page, ctx }) => {
        page.on('response', async res => {
            try {
                const u = new URL(res.url());
                if (u.pathname === '/api/ai/documents/config' && res.request().method() === 'GET') {
                    const body = await res.json().catch(() => null);
                    ctx.shared.ocrConfig = { status: res.status(), body };
                }
            } catch { /* ignore */ }
        });
    },
};
const demoQuote = fileURLToPath(new URL('../fixtures/demo-supplier-quote.png', import.meta.url));

const hoverCopilot = { type: 'custom', fn: async ({ page }) => {
    await copilotButton(page).hover();
} };
const permissionStep = { role: 'heading', name: '2. Kiểm tra quyền của thao tác đích', exact: true };

export default {
    'AI-001': scenario('AI-001', '/', 'Copilot giới thiệu các nghiệp vụ có thể tra cứu.',
        ...openCopilot,
        { type: 'expect', text: /tra cứu đơn hàng, công nợ, tồn kho và sản xuất/ }),

    'AI-002': scenario('AI-002', '/', 'Nút nổi hiển thị chú thích ERP4U Copilot.',
        hoverCopilot, { type: 'expect', role: 'tooltip', name: 'ERP4U Copilot' }),

    'AI-003': draft('AI-003', 'Tôi kiểm tra tồn kho của Sản phẩm Test 01 ở đâu?'),

    'AI-004': scenario('AI-004', '/', 'Lịch sử hội thoại hiển thị nút tạo cuộc hội thoại mới.',
        ...openCopilot,
        { type: 'click', role: 'button', name: /unordered-list/i, within: 'dialog' },
        { type: 'wait', text: 'Lịch sử hội thoại', exact: true },
        { type: 'expect', role: 'button', name: /Tạo cuộc hội thoại mới/ }),

    'AI-005': draft('AI-005', 'Tôi tìm đơn hàng của Khách hàng Test 01 ở đâu?'),

    'AI-007': draft('AI-007', 'Soạn nháp đơn mua hàng với nhà cung cấp Công ty Test 01, mặt hàng Sản phẩm Test 01, số lượng 10'),

    'AI-017': scenario('AI-017', '/', 'Copilot mở cuộc trò chuyện mới và hiển thị lại các gợi ý câu hỏi.',
        ...openCopilot,
        { type: 'click', role: 'button', name: /plus/i, within: 'dialog' },
        { type: 'expect', text: 'Gợi ý câu hỏi:', exact: true }),

    'AI-010': scenario('AI-010', '/alerts', 'Ô nhập Copilot có câu hỏi phân tích kèm mã cảnh báo, chưa gửi.',
        { type: 'click', role: 'button', name: /Hỏi Copilot/ },
        { type: 'wait', placeholder },
        checkQuestion(value => /^Phân tích cảnh báo #.+ và gợi ý cách xử lý$/.test(value)),
        { type: 'expect', placeholder }),

    'AI-011': scenario('AI-011', '/', 'Chú thích nút đính kèm cho biết OCR ảnh/PDF đang tắt trên demo, chỉ hỗ trợ hóa đơn XML.',
        ...openCopilot,
        { type: 'custom', fn: async ({ page }) => {
            await page.waitForTimeout(1200);
            const box = await page.locator('button:has(.anticon-paper-clip)').first().boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
        } },
        { type: 'expect', text: /Đính kèm chứng từ|OCR ảnh\/PDF đang tắt|Tính năng đọc chứng từ đang tắt/ }),

    'AI-014': scenario('AI-014', '/chatbot/inbox', 'Hộp thư hội thoại mở phiên DS11C01 và sẵn sàng bấm Nhận xử lý hội thoại.',
        { type: 'wait', placeholder: 'Tìm mã phiên, mã YC...' },
        { type: 'fill', placeholder: 'Tìm mã phiên, mã YC...', value: 'DS11C01' },
        { type: 'click', text: 'DS11C01', exact: true },
        { type: 'wait', text: 'Phiên DS11C01', exact: true },
        { type: 'wait', text: 'Cho mình hỏi giá Sản phẩm Test 01 với ạ?' },
        { type: 'hover', role: 'button', name: /Nhận xử lý hội thoại/ },
        { type: 'expect', role: 'button', name: /Nhận xử lý hội thoại/ }),

    'AI-016': scenario('AI-016', '/', 'Hiện hướng dẫn đối chiếu quyền của thao tác đích sau khi kiểm tra nút Copilot.',
        hoverCopilot, { type: 'wait', role: 'tooltip', name: 'ERP4U Copilot' },
        { type: 'goto', path: '/help/AI-016' },
        { type: 'scroll', ...permissionStep }, { type: 'expect', ...permissionStep }),

    'AI-019': scenario('AI-019', '/chatbot/inbox', 'Khung chi tiết hiển thị lịch sử tin nhắn và tóm tắt nhu cầu của phiên DS11C01.',
        { type: 'wait', placeholder: 'Tìm mã phiên, mã YC...' },
        { type: 'fill', placeholder: 'Tìm mã phiên, mã YC...', value: 'DS11C01' },
        { type: 'click', text: 'DS11C01', exact: true },
        { type: 'wait', text: 'Phiên DS11C01', exact: true },
        // Khung tin nhắn tải lại sau khi chọn phiên: chờ hết spinner rồi mới xác nhận nội dung.
        { type: 'custom', fn: async ({ page }) => {
            await page.waitForTimeout(800);
            await page.locator('.ant-spin-spinning').first().waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
            await page.getByText('Cho mình hỏi giá Sản phẩm Test 01 với ạ?').waitFor({ state: 'visible', timeout: 15000 });
            await page.waitForTimeout(1500);
        } },
        { type: 'expect', text: 'Cho mình hỏi giá Sản phẩm Test 01 với ạ?' }),

    'AI-020': scenario('AI-020', '/chatbot/requests', 'Hiện bảng mã yêu cầu với bộ lọc Mới tiếp nhận.',
        { type: 'wait', text: /Quản lý yêu cầu tư vấn/ },
        { type: 'select', role: 'combobox', option: 'Mới tiếp nhận' },
        { type: 'click', role: 'button', name: 'Áp dụng lọc' },
        { type: 'wait', text: 'Mới tiếp nhận', exact: true },
        { type: 'expect', role: 'columnheader', name: 'Mã yêu cầu' }),

    'AI-021': scenario('AI-021', '/chatbot/requests', 'Ngăn kéo chi tiết hiển thị mã DEMO-S11-YC01 và trạng thái xử lý.',
        { type: 'wait', text: /Quản lý yêu cầu tư vấn/ },
        { type: 'fill', placeholder: 'Tìm mã YC, SĐT khách...', value: 'DEMO-S11-YC01' },
        { type: 'click', role: 'button', name: 'Áp dụng lọc' },
        { type: 'click', within: { rowText: /DEMO-S11-YC01/ }, role: 'button', name: /Xem/ },
        { type: 'wait', role: 'dialog' },
        { type: 'wait', within: 'dialog', text: 'DEMO-S11-YC01', exact: true },
        { type: 'expect', within: 'dialog', text: 'Trạng thái xử lý', exact: true }),

    'AI-022': scenario('AI-022', '/ai-dashboard', 'Bảng thống kê hiển thị tổng số tin nhắn sau khi làm mới.',
        { type: 'click', role: 'button', name: /Làm mới/ },
        { type: 'expect', text: 'Tổng số tin nhắn', exact: true }),

    // CẦN S13. Mở nháp đơn mua trong Copilot rồi dừng ở hộp duyệt; KHÔNG bấm "Lưu & Xác Nhận PO" (sẽ tạo PO thật).
    'AI-008': s13Scenario('AI-008', '/', 'Hộp "Duyệt bản nháp đơn mua hàng" mở với nhà cung cấp và dòng hàng của nháp DEMO-S13-PO-01; chưa lưu.', false, [
        ...openDraftConversation,
        { type: 'click', role: 'button', name: 'Mở để duyệt', within: 'dialog', nth: 0 },
        { type: 'wait', role: 'button', name: /Lưu & Xác Nhận PO/ },
        { type: 'expect', text: /DEMO-S13-PO-01/ },
        { type: 'expect', role: 'button', name: /Lưu & Xác Nhận PO/ },
    ]),

    // CẦN S13. Bỏ nháp thứ hai (DEMO-S13-PO-02): ghi trạng thái rejected, thẻ hiện "Đã bỏ qua". Chạy lại S13 để có nháp mới.
    'AI-009': s13Scenario('AI-009', '/', 'Thẻ nháp DEMO-S13-PO-02 hiện "Đã bỏ qua" sau khi bỏ nháp.', true, [
        ...openDraftConversation,
        { type: 'click', role: 'button', name: 'Bỏ nháp', within: 'dialog', nth: 1 },
        { type: 'click', role: 'button', name: 'Bỏ nháp', within: { role: 'tooltip', name: /Bỏ bản nháp/ } },
        { type: 'wait', text: 'Đã bỏ qua', exact: true },
        { type: 'expect', text: 'Đã bỏ qua', exact: true },
    ]),

    // CẦN S13 + điều kiện ngoài seed: quản trị viên đã bật OCR (Cài đặt AI) và backend có cấu hình nhà cung cấp AI (OCR) thật.
    // Thiếu OCR: nút "Đọc từ chứng từ" bị khoá/báo "Tính năng đọc ảnh/PDF bằng AI (OCR) đang tắt". Lỗi 422 EXTRACTION_FAILED /
    // 402 INSUFFICIENT_OCR_QUOTA nếu nhà cung cấp lỗi hoặc hết hạn mức. Không giả lập kết quả AI.
    'AI-012': s13Scenario('AI-012', '/purchasing', 'Hộp "Duyệt Báo giá & Lập Đơn mua hàng (PO)" hiện dữ liệu đọc từ ảnh báo giá mẫu bên cạnh tệp gốc; chưa lưu.', true, [
        { type: 'custom', fn: async ({ page, ctx, resolveLocator }) => {
            const cfg = ctx.shared.ocrConfig;
            if (cfg && (cfg.status === 404 || cfg.status === 402 || cfg.body?.enabled === false)) {
                throw new Error(`OCR đang tắt (GET /api/ai/documents/config trả status ${cfg.status}, enabled=${cfg.body?.enabled}). Bật OCR trong Cài đặt AI rồi quay lại.`);
            }
            const button = resolveLocator({ role: 'button', name: /Đọc từ chứng từ/ });
            await button.waitFor({ state: 'visible', timeout: 20000 });
            const box = await button.boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });

            const uploadResponsePromise = page.waitForResponse(
                r => {
                    try {
                        return new URL(r.url()).pathname === '/api/ai/documents' && r.request().method() === 'POST';
                    } catch {
                        return false;
                    }
                },
                { timeout: 30000 },
            ).catch(() => null);

            const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
            await chooser.setFiles(demoQuote);
            const consent = resolveLocator({ role: 'button', name: /Tôi đồng ý & Tiếp tục/ });
            if (await consent.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) await consent.click();

            const uploadRes = await uploadResponsePromise;
            if (!uploadRes) {
                const latestCfg = ctx.shared.ocrConfig;
                if (latestCfg?.body?.enabled === false) {
                    throw new Error(`OCR đang tắt (GET /api/ai/documents/config trả status ${latestCfg.status}, enabled=false). Bật OCR trong Cài đặt AI rồi quay lại.`);
                }
                throw new Error('Không nhận được phản hồi POST /api/ai/documents sau khi chọn tệp chứng từ.');
            }
            if (uploadRes.status() < 200 || uploadRes.status() >= 300) {
                const rawText = await uploadRes.text().catch(() => '');
                let body = null;
                try { body = rawText ? JSON.parse(rawText) : null; } catch { /* ignore */ }
                const code = body?.code || body?.error_code || '';
                const msg = body?.message || rawText || uploadRes.statusText() || 'Unknown error';
                const detail = [code, msg].filter(Boolean).join(': ');
                throw new Error(`POST /api/ai/documents lỗi status ${uploadRes.status()}${detail ? ` — ${detail}` : ''}`);
            }

            const review = page.getByText(/Duyệt Báo giá & Lập Đơn mua hàng/).first();
            if (!(await review.waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false))) {
                throw new Error('POST /api/ai/documents thành công nhưng hộp "Duyệt Báo giá & Lập Đơn mua hàng" không hiển thị.');
            }
        } },
        { type: 'expect', text: /Duyệt Báo giá & Lập Đơn mua hàng/ },
        { type: 'expect', role: 'button', name: /Lưu Đơn Mua Hàng/ },
    ], [captureOcrConfigSetup]),
};
