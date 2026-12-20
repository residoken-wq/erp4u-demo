/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Trợ lý AI (`ai.ts`).
 * Chỉ dùng dữ liệu giả của tenant demo, chỉ gõ câu hỏi mẫu chung chung và KHÔNG bấm gửi
 * (không gửi prompt chứa dữ liệu thật, không kích hoạt thao tác AI tự thực thi).
 * Sidebar được làm mờ bằng CSS chỉ cho `.ant-layout-sider`.
 *
 * Bài bỏ qua (không chụp được trung thực trên tenant demo hiện tại) ghi trong AI-REPORT.md:
 * AI-006/007/008/009/012/017 cần phản hồi hoặc bản nháp do AI sinh (AI demo trả lỗi),
 * AI-013 không có nút micro, AI-014/019/021 không có hội thoại/yêu cầu chatbot mẫu,
 * AI-015 cần trạng thái lỗi gói, AI-018 là khái niệm (che thông tin phía máy chủ).
 */

const SAMPLE_QUESTION = 'Tôi kiểm tra tồn kho ở đâu?';

async function blurSidebar({ page }) {
    await page.addInitScript(() => {
        const add = () => {
            if (document.getElementById('kh-blur')) return;
            const style = document.createElement('style');
            style.id = 'kh-blur';
            style.textContent = '.ant-layout-sider { filter: blur(7px) !important; }';
            document.head?.appendChild(style);
        };
        document.addEventListener('DOMContentLoaded', add);
        add();
    });
}

const setup = [{ type: 'custom', fn: blurSidebar }];
const goHome = { type: 'goto', path: '/' };
const custom = fn => ({ type: 'custom', fn: async ctx => fn(ctx.page) });
const step = (stepIndex, file, ...actions) => ({ stepIndex, file, actions });

const fab = page => page.locator('.ant-float-btn').last();
const questionBox = page => page.getByPlaceholder(/Hỏi ERP4U Copilot/);

async function openCopilot(page) {
    await fab(page).click();
    await questionBox(page).waitFor({ state: 'visible' });
    await page.waitForTimeout(900);
}

async function typeSample(page) {
    await openCopilot(page);
    await questionBox(page).pressSequentially(SAMPLE_QUESTION, { delay: 40 });
    await page.waitForTimeout(500);
}

async function hoverFab(page) {
    await page.waitForTimeout(1200);
    await fab(page).hover();
    await page.getByText('ERP4U Copilot', { exact: true }).first().waitFor({ state: 'visible' }).catch(() => {});
    await page.waitForTimeout(1500);
}

const openPanelScenario = (id, role = 'Admin') => ({
    route: '/', role, setup,
    steps: [step(0, `${id}-step-01-vi.png`, goHome, custom(openCopilot))],
});

const hoverFabScenario = id => ({
    route: '/', role: 'Admin', setup,
    steps: [step(0, `${id}-step-01-vi.png`, goHome, custom(hoverFab))],
});

const typedQuestionScenario = id => ({
    route: '/', role: 'Admin', setup,
    steps: [step(0, `${id}-step-01-vi.png`, goHome, custom(typeSample))],
});

export default {
    'AI-001': openPanelScenario('AI-001'),
    'AI-002': hoverFabScenario('AI-002'),
    'AI-003': typedQuestionScenario('AI-003'),
    'AI-004': openPanelScenario('AI-004'),
    'AI-005': typedQuestionScenario('AI-005'),
    'AI-010': {
        route: '/alerts', role: 'Admin', setup,
        steps: [
            step(0, 'AI-010-step-01-vi.png',
                { type: 'goto', path: '/alerts' },
                custom(async page => {
                    const ask = page.getByRole('button', { name: /Hỏi Copilot/ }).first();
                    await ask.waitFor({ state: 'visible' });
                    await page.waitForTimeout(800);
                    await ask.click();
                    await questionBox(page).waitFor({ state: 'visible' });
                    await page.waitForTimeout(1200);
                })),
        ],
    },
    'AI-011': {
        route: '/', role: 'Admin', setup,
        steps: [
            step(0, 'AI-011-step-01-vi.png', goHome, custom(async page => {
                await openCopilot(page);
                // Chỉ rê chuột vào biểu tượng đính kèm để hiện chú thích, không mở hộp chọn tệp.
                const clip = page.getByRole('button').filter({ has: page.locator('.anticon-paper-clip') }).first();
                await clip.hover({ force: true });
                await page.waitForTimeout(1500);
            })),
        ],
    },
    'AI-016': hoverFabScenario('AI-016'),
    'AI-020': {
        route: '/chatbot/requests', role: 'Admin', setup,
        steps: [
            step(0, 'AI-020-step-01-vi.png',
                { type: 'goto', path: '/chatbot/requests' },
                { type: 'wait', text: /Quản lý yêu cầu tư vấn/ },
                { type: 'wait', ms: 800 }),
        ],
    },
    'AI-022': {
        route: '/ai-dashboard', role: 'Admin', setup,
        steps: [
            step(0, 'AI-022-step-01-vi.png',
                { type: 'goto', path: '/ai-dashboard' },
                { type: 'wait', ms: 800 },
                { type: 'click', role: 'button', name: /Làm mới/ },
                { type: 'wait', ms: 1200 }),
        ],
    },
};
