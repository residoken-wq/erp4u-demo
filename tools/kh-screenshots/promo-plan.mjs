/**
 * Kịch bản video giới thiệu ERP4U (KH-PROMO-VIDEO1). Thời lượng tính theo GIÂY CỦA VIDEO CUỐI
 * (sau khi tăng tốc 1,25 lần); promo.mjs quay mỗi đoạn dài secs × 1,25 giây.
 * Chữ trên màn hình chỉ mô tả điều đang hiện ở đoạn đó. Không số liệu hiệu quả, không lời chứng thực.
 */
import { INTRO_MS, OUTRO_MS } from './branding.mjs';
import { BRANDED_SPEED } from './video.mjs';

export const PROMO_MAX_SECONDS = 120;
export const PROMO_FOOTER = 'Dữ liệu minh hoạ trên bản demo';
export const PROMO_DEMO_URL = 'erp4u-demo.conix.cloud';
export const INTRO_SECONDS = INTRO_MS / 1000 / BRANDED_SPEED;
export const OUTRO_SECONDS = OUTRO_MS / 1000 / BRANDED_SPEED;

/**
 * kind: 'card' (thẻ mở đầu phủ lên trang chủ đang tải) | 'page' (màn hình thật) | 'cta' (thẻ mời dùng thử).
 * actions: hover/click theo chữ hiển thị (chỉ xem/điều hướng), scroll theo px.
 */
export const SEGMENTS = [
    { id: 'problem', kind: 'card', group: 'Mở đầu', route: '/', secs: 4,
        lines: ['Đơn hàng, kho, công nợ nằm rải rác trong nhiều file?', 'ERP4U gom dữ liệu về một hệ thống.'],
        evidence: 'Thẻ chữ, không phải tính năng', kh: '-' },
    { id: 'dashboard', kind: 'page', group: 'Tổng quan', route: '/', secs: 5.5,
        lines: ['Tổng quan điều hành: đơn hôm nay, doanh thu tháng', 'Cảnh báo tồn kho và công việc cần xử lý'],
        actions: [{ hover: 'Doanh thu tháng này' }, { hover: 'Cảnh báo tồn kho' }, { hover: 'Công việc của tôi' }],
        evidence: '/', kh: 'ROLE-001' },
    { id: 'crm', kind: 'page', group: 'Bán hàng & CRM', route: '/sales', secs: 5.5,
        lines: ['CRM: theo dõi lead và báo giá của khách hàng'],
        actions: [{ hover: 'Khách hàng Test S10' }, { click: 'Báo Giá (' }],
        evidence: '/sales', kh: 'SAL-001' },
    { id: 'orders', kind: 'page', group: 'Bán hàng & CRM', route: '/orders', secs: 5.5,
        lines: ['Đơn hàng: tổng giá trị, đã thu và còn phải thu', 'Lọc đơn theo trạng thái xử lý'],
        actions: [{ hover: 'Công Nợ' }, { click: 'Chờ Duyệt' }],
        evidence: '/orders', kh: 'SAL-010, FIN-008' },
    { id: 'inventory', kind: 'page', group: 'Kho', route: '/inventory', secs: 5,
        lines: ['Tồn kho theo từng kho và từng mã hàng'],
        actions: [{ hover: 'Kho Thành Phẩm' }, { click: 'Kho Nguyên Phụ Liệu' }],
        evidence: '/inventory', kh: 'INV-005' },
    { id: 'stocktake', kind: 'page', group: 'Kho', route: '/inventory/stocktake', secs: 3.5,
        lines: ['Kiểm kê kho theo phiếu, ghi người đếm và người chốt'],
        actions: [{ hover: 'Quy trình kiểm kê chuẩn' }, { hover: 'Đã chốt' }],
        evidence: '/inventory/stocktake', kh: 'INV-021' },
    { id: 'purchasing', kind: 'page', group: 'Mua hàng & NCC', route: '/purchasing', secs: 3.5,
        lines: ['Mua hàng: theo dõi đơn mua nguyên liệu và gia công'],
        actions: [{ hover: 'Mua NPL' }, { click: 'Gia Công' }],
        evidence: '/purchasing', kh: 'INV-012' },
    { id: 'supplier-debt', kind: 'page', group: 'Mua hàng & NCC', route: '/suppliers', secs: 3.5,
        lines: ['Công nợ nhà cung cấp trên một màn hình'],
        actions: [{ hover: 'Tổng Công Nợ' }, { click: 'Quản Lý Công Nợ' }],
        evidence: '/suppliers', kh: 'FIN-008' },
    { id: 'pfo', kind: 'page', group: 'Kế hoạch & Sản xuất', route: '/planning', secs: 3.5,
        lines: ['Lệnh sản xuất theo dõi theo từng công đoạn'],
        actions: [{ hover: 'Khởi tạo / Tính BOM' }, { hover: 'Chờ Giao Gia Công' }],
        evidence: '/planning', kh: 'PRD-016' },
    { id: 'material-demand', kind: 'page', group: 'Kế hoạch & Sản xuất', route: '/planning', secs: 4,
        lines: ['Nhu cầu nguyên liệu: cần đặt, đã nhập, còn thiếu'],
        actions: [{ click: 'Nhu cầu NPL' }, { hover: 'Còn Thiếu' }],
        evidence: '/planning (tab Nhu cầu NPL)', kh: 'PRD-002' },
    { id: 'booking', kind: 'page', group: 'Kho', route: '/planning', secs: 3.5,
        lines: ['Giữ hàng (booking) cho đơn bán, theo mã hàng'],
        actions: [{ click: 'Booking giữ hàng' }, { hover: 'DEMO-TEST-SP-01' }],
        evidence: '/planning (tab Booking giữ hàng)', kh: 'INV-007' },
    { id: 'qc', kind: 'page', group: 'Kế hoạch & Sản xuất', route: '/qc', secs: 3,
        lines: ['Kiểm tra chất lượng (QC) theo phiếu'],
        actions: [{ hover: 'Tổng phiếu' }, { hover: 'Danh sách PO GC Cần QC' }],
        evidence: '/qc', kh: 'PRD-026' },
    { id: 'finance', kind: 'page', group: 'Tài chính', route: '/finance', secs: 4,
        lines: ['Tài chính: tổng thu, chi thực tế và số dư quỹ'],
        actions: [{ hover: 'Tổng Thu' }, { hover: 'Số Dư Quỹ TM' }],
        evidence: '/finance', kh: 'FIN-002, FIN-017' },
    { id: 'finance-returns', kind: 'page', group: 'Tài chính', route: '/finance', secs: 4,
        lines: ['Phiếu trả hàng của khách và quyết toán tiền'],
        actions: [{ click: 'Hàng Khách Trả' }, { hover: 'RT-261221-001' }],
        evidence: '/finance (tab Hàng Khách Trả)', kh: 'FIN-011' },
    { id: 'hr-leave', kind: 'page', group: 'Nhân sự', route: '/hr', secs: 4,
        lines: ['Nhân sự: đơn nghỉ phép và trạng thái duyệt'],
        actions: [{ click: 'Nghỉ phép' }, { hover: 'Đã duyệt' }],
        evidence: '/hr (tab Nghỉ phép)', kh: 'HR-011' },
    { id: 'hr-payroll', kind: 'page', group: 'Nhân sự', route: '/hr', secs: 4,
        lines: ['Phiếu lương theo tháng, có trạng thái duyệt'],
        actions: [{ click: 'Lương' }, { hover: 'Chờ duyệt' }],
        evidence: '/hr (tab Lương)', kh: 'HR-017' },
    { id: 'projects', kind: 'page', group: 'Dự án & cộng tác', route: '/projects', secs: 3.5,
        lines: ['Dự án: theo dõi tiến độ và trạng thái từng dự án'],
        actions: [{ hover: 'Tổng số dự án' }, { hover: 'Tiến độ' }],
        evidence: '/projects', kh: 'PJT-011' },
    { id: 'discussions', kind: 'page', group: 'Dự án & cộng tác', route: '/workspace', secs: 3.5,
        lines: ['Thảo luận nội bộ ngay trong không gian làm việc'],
        actions: [{ click: 'Thảo luận' }, { hover: 'DEMO-S10 Thảo luận dự án Test' }],
        evidence: '/workspace (tab Thảo luận)', kh: 'COR-028' },
    { id: 'marketing', kind: 'page', group: 'Marketing', route: '/marketing', secs: 3.5,
        lines: ['Marketing: chiến dịch email ở trạng thái nháp'],
        actions: [{ hover: 'Chiến dịch Test 01' }],
        evidence: '/marketing', kh: 'MKT-001' },
    { id: 'permissions', kind: 'page', group: 'Phân quyền', route: '/users/groups', secs: 4.5,
        lines: ['Phân quyền theo nhóm người dùng', 'Kinh doanh, kho, kế toán, nhân sự'],
        actions: [{ hover: 'Kinh doanh' }, { hover: 'Kế toán' }, { hover: 'Nhân sự' }],
        evidence: '/users/groups', kh: 'GS-005, GLO-003' },
    { id: 'knowledge-hub', kind: 'page', group: 'Knowledge Hub', route: '/help', secs: 4.5,
        lines: ['Knowledge Hub: hướng dẫn theo quy trình', 'ngay trong hệ thống'],
        actions: [{ scroll: 520 }, { hover: 'Danh Mục Hướng Dẫn' }],
        evidence: '/help', kh: 'ROLE-001' },
    { id: 'closing', kind: 'page', group: 'Kết', route: '/', secs: 3.5,
        lines: ['Một hệ thống cho bán hàng, kho,', 'sản xuất, tài chính và nhân sự'],
        actions: [{ hover: 'Kho hàng & NCC' }, { hover: 'Sản xuất (MRP)' }, { hover: 'Tài chính (Thu/Chi)' }],
        evidence: '/ (thanh menu các nhóm chức năng)', kh: '-' },
    { id: 'cta', kind: 'cta', group: 'Kết', route: '/', secs: 4,
        lines: ['Dùng thử bản demo', PROMO_DEMO_URL],
        evidence: 'Thẻ chữ mời dùng thử', kh: '-' },
];

export const totalSeconds = (segments = SEGMENTS) =>
    INTRO_SECONDS + OUTRO_SECONDS + segments.reduce((sum, s) => sum + s.secs, 0);
