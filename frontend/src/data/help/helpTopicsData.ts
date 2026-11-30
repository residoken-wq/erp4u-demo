import type { HelpTopic } from './types';
import { SALES_ARTICLES } from './articles/sales.ts';
import { PackageKey } from '../../config/packages.ts';
import { GETTING_STARTED_ARTICLES } from './articles/gettingStarted.ts';
import { CORE_ARTICLES } from './articles/core.ts';

import { INVENTORY_ARTICLES } from './articles/inventory.ts';
import { FINANCE_ARTICLES } from './articles/finance.ts';
import { PRODUCTION_ARTICLES } from './articles/production.ts';

import { PROCESS_ARTICLES } from './articles/processes.ts';
import { FAQ_ARTICLES } from './articles/faq.ts';
import { WEBSITE_ARTICLES } from './articles/website.ts';
import { AI_ARTICLES } from './articles/ai.ts';

export const HELP_TOPICS: HelpTopic[] = [
    ...PROCESS_ARTICLES,
    ...FAQ_ARTICLES,
    ...INVENTORY_ARTICLES,
    ...PRODUCTION_ARTICLES,
    // ----------------------------------------------------
    // GIỚI THIỆU CHUNG
    // ----------------------------------------------------
    {
        id: 'GS-001',
        legacyId: 'intro',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.CORE],
        permissions: [],
        audience: ['Người dùng mới'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'docs/knowledge-hub/DECISIONS.md:23',
            'frontend/src/config/packages.ts:49',
            'frontend/src/config/packages.ts:66',
            'frontend/src/config/packages.ts:73',
            'frontend/src/config/packages.ts:76',
            'frontend/src/config/packages.ts:79',
            'frontend/src/App.tsx:160',
            'frontend/src/App.tsx:331',
            'frontend/src/App.tsx:343',
            'frontend/src/App.tsx:357',
            'frontend/src/App.tsx:361',
            'frontend/src/App.tsx:399',
            'frontend/src/App.tsx:647',
            'frontend/src/pages/HelpPage.tsx:124',
        ],
        related: ['SAL-006', 'PRD-001'],
        title: 'Bắt đầu sử dụng ERP4U Core',
        category: 'ALL',
        categoryName: 'Tổng Quan',
        tags: ['Bắt đầu', 'Core', 'Hướng dẫn'],
        summary: 'Tìm hướng dẫn và xác định màn hình phù hợp với công việc. Đợt hướng dẫn Core P0 gồm Bắt đầu, Bán hàng, Mua hàng, Kho và Sản xuất.',
        estimatedReadTime: '3 phút',
        updatedAt: '30/11/2026',
        isFeatured: true,
        steps: [
            // TODO(KH-014 screenshot): GS-001-step-01-vi.webp — /help, người dùng mới đã đăng nhập
            {
                title: '1. Mở “Hướng dẫn sử dụng”',
                description: 'Đăng nhập bằng tài khoản được cấp, mở “Hướng dẫn sử dụng” (/help) và chọn “Tài Liệu Hướng Dẫn (Docs & SOP)”. Màn hình này thuộc CORE.',
            },
            {
                title: '2. Chọn màn hình theo công việc',
                description: 'Bán hàng dùng “Đơn Hàng (SO)” (/orders, SALES). Mua hàng dùng “Đơn Mua Hàng & GC” (/purchasing, INVENTORY). Kho dùng “Nhập xuất kho” (/inventory, INVENTORY). Sản xuất dùng “Lập Kế Hoạch SX” (/planning, PRODUCTION).',
                tip: 'Nếu thiếu mục cần dùng, hỏi quản trị viên về gói đang bật và quyền xem tương ứng: SALES, PURCHASE, INVENTORY hoặc PRODUCTION.',
            },
            {
                title: '3. Chọn bài để thực hành',
                description: 'Bắt đầu với “Tạo đơn hàng bán đầu tiên” hoặc “Thêm nguyên phụ liệu vào BOM sản phẩm”. Việc mở hướng dẫn và xem menu không tạo chứng từ.',
            },
        ],
    },

    ...GETTING_STARTED_ARTICLES,

    // ----------------------------------------------------
    // PHÂN HỆ THIẾT KẾ (MỚI)
    // ----------------------------------------------------
    {
        id: 'designs-guide',
        title: 'Quản Lý Thiết Kế In Ấn & Thêu (Design Management Workflow)',
        category: 'DESIGN',
        categoryName: 'Thiết Kế & Sáng Tạo',
        tags: ['Thiết kế', 'In ấn', 'Thêu', 'Mockup', 'Duyệt mẫu', 'Mới'],
        summary: 'Quy trình toàn diện từ khi tiếp nhận file mẫu, phân loại công nghệ in thêu, upload file vector gốc, chia sẻ link portal cho khách duyệt đến kết nối Lệnh sản xuất.',
        estimatedReadTime: '5 phút',
        updatedAt: '14/09/2026',
        isNew: true,
        isFeatured: true,
        deepLink: {
            label: 'Mở Quản Lý Thiết Kế',
            path: '/designs'
        },
        steps: [
            {
                title: 'Bước 1: Khởi tạo Hồ sơ Thiết kế',
                description: 'Tại menu Sản xuất (MRP) -> Thiết kế In ấn & Thêu (/designs), nhấn nút "Thêm Thiết Kế". Nhập mã thiết kế, tên mẫu, và liên kết với Khách hàng hoặc Đơn hàng SO tương ứng.',
                tip: 'Nên đặt tên gợi nhớ theo định dạng: [Tên KH] - [Tên Sản Phẩm] - [Vị trí in/thêu].'
            },
            {
                title: 'Bước 2: Phân loại Công nghệ Gia công',
                description: 'Chọn công nghệ áp dụng: In lụa (Screen Print), In chuyển nhiệt (Decal), In kỹ thuật số (DTG) hoặc Thêu vi tính. Nhập kích thước vùng in thực tế (VD: 25cm x 30cm) và số lượng màu.',
            },
            {
                title: 'Bước 3: Tải lên File Gốc & Mockup Preview',
                description: 'Upload file vector gốc độ nét cao (hỗ trợ .AI, .CDR, .EPS, .PDF, .SVG) để chuyển xưởng in. Đồng thời tải lên file ảnh Mockup 3D trực quan (.PNG, .JPG) mô phỏng vị trí in trên áo/sản phẩm.',
                warning: 'File vector cần convert font chữ thành outline để tránh lỗi mất font khi mở máy xưởng.'
            },
            {
                title: 'Bước 4: Gửi Link Duyệt Mẫu cho Khách Hàng',
                description: 'Nhấn nút "Tạo Link Portal". Hệ thống sinh link duyệt trực tuyến an toàn. Khách hàng có thể mở link trên điện thoại, phóng to kiểm tra market, gõ phản hồi hoặc ký duyệt số.',
                tip: 'Trạng thái sẽ tự động đổi sang "APPROVED" ngay khi khách nhấn Duyệt.'
            },
            {
                title: 'Bước 5: Chuyển Sang Sản Xuất',
                description: 'Khi mẫu đã duyệt, hồ sơ thiết kế được khóa lại. Bộ phận Kế hoạch (Planning) và Báo cáo Gia công In (/print-production) có thể trích xuất trực tiếp file gốc và thông số để vận hành.',
            }
        ]
    },

    // ----------------------------------------------------
    // PHÂN HỆ SẢN XUẤT: 2D NESTING (MỚI)
    // ----------------------------------------------------
    {
        id: 'PRD-010',
        legacyId: 'mrp-nesting',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.CORE],
        permissions: [
            { module: 'PRODUCT', action: 'view' },
            { module: 'PRODUCT', action: 'update' },
        ],
        audience: ["Nhân viên kỹ thuật rập"],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:584',
            'frontend/src/pages/ProductsPage.tsx:730',
            'frontend/src/pages/ProductsPage.tsx:1322',
            'frontend/src/components/products/ProductPatternTab.tsx:123',
            'frontend/src/components/products/ProductPatternTab.tsx:143',
            'frontend/src/components/products/ProductPatternTab.tsx:170',
            'frontend/src/components/products/ProductPatternTab.tsx:203',
            'frontend/src/components/products/ProductPatternTab.tsx:241',
            'frontend/src/components/products/ProductPatternTab.tsx:250',
            'frontend/src/components/products/ProductPatternTab.tsx:258',
            'frontend/src/components/products/ProductPatternTab.tsx:265',
            'src/products/products.controller.ts:189',
            'src/products/products.controller.ts:191',
        ],
        related: ['PRD-001'],
        title: "Lưu rập cắt và ước tính định mức vải",
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ["Sản xuất","Sản phẩm (Lẻ)"],
        summary: "Lưu kích thước các tấm rập và định mức vải ước tính cho Sản phẩm Test 01.",
        estimatedReadTime: '3 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: "Mở Sản phẩm (Lẻ)", path: '/products' },
        steps: [
            {
                title: "1. Mở thông tin rập",
                description: "Trong “Sản phẩm (Lẻ)”, mở biểu tượng bút chì trên dòng Sản phẩm Test 01, chọn “Sơ đồ & Định mức” rồi đến “Sơ đồ Rập (Marker)”.",
            },
            // TODO(KH-014 screenshot): PRD-010-step-02-vi.png — /products, Nhân viên kỹ thuật rập
            {
                title: "2. Nhập chi tiết và tính định mức",
                description: "Nhập “Khổ vải (cm)” lớn hơn 0. Bấm “Thêm chi tiết”, nhập “Tên chi tiết”, “Dài (cm)”, “Rộng (cm)” và “Số lượng”. Bấm “Tự động tính từ chi tiết” để xem định mức ước tính.",
            },
            {
                title: "3. Lưu và đối chiếu",
                description: "Bấm “Lưu Thông Tin Rập”. Khi thấy “Lưu sơ đồ rập thành công”, mở lại tab để đối chiếu thông số đã lưu. Nếu gặp “Lỗi khi lưu”, kiểm tra lại các trường và dữ liệu đã ghi.",
            },
        ],
    },

    // ----------------------------------------------------
    // BÁO CÁO GIA CÔNG IN & QC (MỚI)
    // ----------------------------------------------------
    {
        id: 'print-production-guide',
        title: 'Báo Cáo Gia Công In Ấn (Print Report Dashboard)',
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ['Gia công in', 'Báo cáo in', 'Bàn in', 'Máy in', 'Mới'],
        summary: 'Theo dõi năng suất xưởng in, kiểm soát tiến độ từng mẻ in theo bàn in/máy in và kiểm soát tỷ lệ lỗi mực, hỏng vải thời gian thực.',
        estimatedReadTime: '4 phút',
        updatedAt: '14/09/2026',
        isNew: true,
        deepLink: {
            label: 'Mở Báo Cáo Gia Công In',
            path: '/print-production'
        },
        steps: [
            {
                title: 'Bước 1: Truy cập Dashboard Gia Công In',
                description: 'Vào menu Sản xuất (MRP) -> Báo cáo Gia công In (/print-production). Giao diện hiển thị tổng quan số lệnh in đang chạy, số bàn in hoạt động và sản lượng trong ngày.',
            },
            {
                title: 'Bước 2: Cập nhật Tiến độ Mẻ in',
                description: 'Nhân viên xưởng in chọn mã Lệnh in, nhập số lượng bán thành phẩm đã in hoàn tất trong ca, tên thợ in chính và thời gian bắt đầu/kết thúc.',
            },
            {
                title: 'Bước 3: Ghi nhận Tỷ lệ Lỗi & Hao hụt',
                description: 'Nếu có lỗi phát sinh (lem màu, lệch bản in, dơ vải), nhập số lượng lỗi và nguyên nhân. Hệ thống tự tính tỷ lệ đạt (Yield Rate) và gửi cảnh báo nếu vượt ngưỡng hao hụt định mức.',
            }
        ]
    },
    {
        id: 'PRD-025',
        legacyId: 'qc-guide',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.CORE, PackageKey.PRODUCTION, PackageKey.INVENTORY],
        permissions: [
            { module: 'PRODUCTION', action: 'view' },
            { module: 'PRODUCTION', action: 'create' },
            { module: 'PURCHASE', action: 'view' },
        ],
        audience: ["Nhân viên kiểm tra chất lượng"],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:633',
            'frontend/src/pages/QCPage.tsx:61',
            'frontend/src/pages/QCPage.tsx:79',
            'frontend/src/pages/QCPage.tsx:95',
            'frontend/src/pages/QCPage.tsx:156',
            'frontend/src/pages/QCPage.tsx:206',
            'frontend/src/pages/QCPage.tsx:276',
            'frontend/src/pages/QCPage.tsx:330',
            'frontend/src/pages/QCPage.tsx:388',
            'frontend/src/pages/QCPage.tsx:421',
            'frontend/src/pages/QCPage.tsx:566',
            'src/qc/qc.controller.ts:9',
            'src/qc/qc.controller.ts:15',
            'src/qc/qc.controller.ts:21',
            'src/qc/qc.controller.ts:49',
            'src/qc/qc.controller.ts:56',
            'src/qc/qc.controller.ts:62',
            'src/purchasing/purchasing.controller.ts:22',
            'src/qc/qc.service.ts:105',
        ],
        related: ['PRD-022', 'PRD-026'],
        title: "Tạo và hoàn thành phiếu QC nghiệm thu",
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ["Sản xuất","Kiểm Tra Chất Lượng"],
        summary: "Ghi nhận kết quả kiểm tra thành phẩm hoặc hàng gia công trên phiếu QC.",
        estimatedReadTime: '3 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: "Mở Kiểm Tra Chất Lượng", path: '/qc' },
        steps: [
            {
                title: "1. Tạo phiếu QC",
                description: "Vào “Kiểm Tra Chất Lượng” → “Tạo Phiếu QC”. Chọn “Loại kiểm tra”, ví dụ “✅ Thành phẩm” hoặc “🏭 Hàng gia công”. Nhập “Tổng SL kiểm” từ 1 trở lên. Có thể liên kết PO để điền sẵn nhà cung cấp và số lượng. Bấm “Tạo Phiếu”.",
            },
            {
                title: "2. Bắt đầu kiểm tra",
                description: "Trong “📋 Danh sách Phiếu QC”, mở biểu tượng con mắt ở dòng phiếu vừa tạo. Bấm “🔍 Bắt đầu Kiểm Tra”. Khi phiếu đang kiểm, có thể ghi lỗi bằng “+ Thêm Lỗi”.",
            },
            // TODO(KH-014 screenshot): PRD-025-step-03-vi.png — /qc, Nhân viên kiểm tra chất lượng
            {
                title: "3. Hoàn thành phiếu và đối chiếu kết quả",
                description: "Bấm “✅ Hoàn thành”. Kiểm tra “SL đã kiểm” và “SL đạt” (bắt buộc, tối thiểu 0), bổ sung “Biện pháp khắc phục” nếu cần và chọn “Xác nhận”. Mở lại chi tiết để đối chiếu kết quả PASSED, CONDITIONAL hoặc FAILED. Nếu gặp “Lỗi hoàn thành”, kiểm tra trạng thái phiếu trước khi xác nhận lại.",
            },
        ],
    },

    // ----------------------------------------------------
    // PHÂN HỆ BÁN HÀNG & HÓA ĐƠN
    // ----------------------------------------------------
    {
        id: "SAL-023",
        legacyId: "sales-easyinvoice",
        type: "howto",
        status: "review",
        packages: [PackageKey.SALES],
        permissions: [{"module":"SALES","action":"view"},{"module":"SALES","action":"update"}],
        audience: ["Nhân viên bán hàng"],
        verifiedAt: {"sha":"d538cb6","date":"2026-11-30"},
        evidence: [
            "frontend/src/components/SalesOrderDetail.tsx:2184",
            "src/sales/sales.service.ts:3196",
            "frontend/src/components/SalesOrderDetail.tsx:1809",
            "frontend/src/components/SalesOrderDetail.tsx:1827",
            "frontend/src/App.tsx:610",
            "frontend/src/pages/SalesPage.tsx:175",
            "frontend/src/pages/SalesPage.tsx:349",
            "src/sales/sales.controller.ts:13",
            "frontend/src/components/SalesOrderDetail.tsx:219",
            "frontend/src/components/SalesOrderDetail.tsx:223",
            "frontend/src/components/SalesOrderDetail.tsx:233",
            "frontend/src/components/SalesOrderDetail.tsx:1591",
            "frontend/src/components/SalesOrderDetail.tsx:1695",
            "frontend/src/components/SalesOrderDetail.tsx:1723",
            "frontend/src/components/SalesOrderDetail.tsx:2177",
            "src/sales/sales.controller.ts:190",
            "src/sales/sales.controller.ts:191",
            "src/sales/sales.controller.ts:197",
            "src/sales/sales.controller.ts:198",
        ],
        related: ["SAL-019","SAL-022"],
        title: "Tạo và kiểm tra hóa đơn nháp EasyInvoice",
        category: "SALES",
        categoryName: "Bán Hàng & CRM",
        tags: ["Tạo và kiểm tra hóa đơn nháp EasyInvoice","Đơn Hàng (SO)"],
        summary: "Chuẩn bị SO có dữ liệu xuất hóa đơn và tích hợp EasyInvoice thử đã cấu hình.",
        estimatedReadTime: "3 phút",
        updatedAt: "30/11/2026",
        deepLink: {"label":"Mở Đơn Hàng (SO)","path":"/orders"},
        steps: [
            // TODO(KH-014 screenshot): SAL-023-step-01-vi.png — /orders, Nhân viên bán hàng (SALES:view, SALES:update)
            {
                title: "1. Mở vùng hóa đơn",
                description: "Vào “Bán hàng (CRM)” → “Đơn Hàng (SO)”. Chọn “Xem/Sửa” trên dòng đơn cần xử lý. Vào “2. Hợp đồng & Hóa đơn” rồi tìm “Tích Hợp EasyInvoice”.",
            },
            {
                title: "2. Kiểm tra dòng xuất",
                description: "Chọn “Tạo Hóa Đơn Nháp” hoặc “+ Tạo Thêm Hóa Đơn Nháp”. Kiểm tra sản phẩm và số lượng trong hộp thoại rồi chọn “Xác nhận Tạo HĐ”.",
            },
            {
                title: "3. Kiểm tra hóa đơn nháp",
                description: "Khi thấy “Đã tạo hóa đơn nháp thành công!”, kiểm tra hóa đơn vừa tạo trong vùng tích hợp. Dùng “Kiểm tra trạng thái HĐ này” để tra lại trạng thái. Nếu có liên kết, dùng “Mở Portal EasyInvoice” để xem trên hệ thống hóa đơn. “Lỗi khi tạo hóa đơn nháp” có thể đi kèm thông báo trả về từ máy chủ.",
            },
        ],
    },
    {
        id: "SAL-007",
        legacyId: "sales-order-detail-full-guide",
        type: "howto",
        status: "review",
        packages: [PackageKey.SALES],
        permissions: [{"module":"SALES","action":"view"},{"module":"SALES","action":"update"}],
        audience: ["Nhân viên bán hàng"],
        verifiedAt: {"sha":"d538cb6","date":"2026-11-30"},
        evidence: [
            "src/sales/sales.service.ts:789",
            "src/sales/sales.service.ts:833",
            "frontend/src/App.tsx:610",
            "frontend/src/pages/SalesPage.tsx:175",
            "frontend/src/pages/SalesPage.tsx:349",
            "src/sales/sales.controller.ts:13",
            "frontend/src/components/SalesOrderDetail.tsx:1032",
            "frontend/src/components/SalesOrderDetail.tsx:1040",
            "frontend/src/components/SalesOrderDetail.tsx:1183",
            "frontend/src/components/SalesOrderDetail.tsx:1284",
            "frontend/src/components/SalesOrderDetail.tsx:1289",
            "frontend/src/components/SalesOrderDetail.tsx:1314",
            "frontend/src/components/SalesOrderDetail.tsx:1318",
            "frontend/src/components/SalesOrderDetail.tsx:1417",
            "frontend/src/components/SalesOrderDetail.tsx:1430",
            "src/sales/sales.controller.ts:285",
            "src/sales/sales.controller.ts:293",
            "src/sales/sales.service.ts:719",
            "src/sales/sales.service.ts:780",
        ],
        related: ["SAL-010","SAL-021","SAL-022"],
        title: "Sửa thông tin và dòng sản phẩm trên đơn hàng",
        category: "SALES",
        categoryName: "Bán Hàng & CRM",
        tags: ["Sửa thông tin và dòng sản phẩm trên đơn hàng","Đơn Hàng (SO)"],
        summary: "Cập nhật một đơn đã lưu. Dùng đơn thử của Khách hàng Test 01.",
        estimatedReadTime: "3 phút",
        updatedAt: "30/11/2026",
        deepLink: {"label":"Mở Đơn Hàng (SO)","path":"/orders"},
        steps: [
            // TODO(KH-014 screenshot): SAL-007-step-01-vi.png — /orders, Nhân viên bán hàng (SALES:view, SALES:update)
            {
                title: "1. Mở chi tiết đơn",
                description: "Vào “Bán hàng (CRM)” → “Đơn Hàng (SO)”. Chọn “Xem/Sửa” trên dòng đơn cần xử lý. Vào “1. Thông tin & Sản phẩm” (màn hình nhỏ: “1. SP”).",
            },
            {
                title: "2. Sửa thông tin",
                description: "Chỉnh các trường cần cập nhật như “Khách hàng”, “Ngày đặt” hoặc các dòng sản phẩm. Kiểm tra lại số lượng và đơn giá trước khi lưu.",
            },
            {
                title: "3. Lưu và đối chiếu",
                description: "Chọn “Lưu Thông Tin” (màn hình nhỏ: “Lưu”). Sau “Cập nhật thành công”, mở lại đơn để kiểm tra. Khi thay SKU hoặc số lượng của mặt hàng đã giữ kho, đối chiếu lại thông tin giữ kho trong “4. Giao hàng”.",
                warning: "Khi gặp “Lỗi lưu đơn hàng”, kiểm tra quyền SALES:update và dữ liệu biểu mẫu trước khi thử lại.",
            },
        ],
    },
    {
        id: 'sales-payment-request-guide',
        title: 'Quy Trình Lập & In Giấy Đề Nghị Thanh Toán (Mẫu DNTT PDF & In DNTT)',
        category: 'SALES',
        categoryName: 'Bán Hàng & Kế Toán',
        tags: ['Đề nghị thanh toán', 'DNTT', 'In DNTT', 'PDF', 'Dấu mộc', 'Chữ ký', 'Mới'],
        summary: 'Hướng dẫn Sales và Kế toán tạo đợt thanh toán, lấy mã VietQR và in Giấy Đề Nghị Thanh Toán theo 2 mẫu chuẩn: Mẫu 1 (DNTT PDF có mộc đỏ và chữ ký Giám đốc) và Mẫu 2 (In DNTT để ký sống).',
        estimatedReadTime: '5 phút',
        updatedAt: '17/09/2026',
        isNew: true,
        isFeatured: true,
        deepLink: {
            label: 'Mở Danh Sách Đơn Hàng',
            path: '/orders'
        },
        steps: [
            {
                title: 'Bước 1: Mục Đích & Thời Điểm Lập Đề Nghị Thanh Toán (DNTT)',
                description: 'Giấy Đề Nghị Thanh Toán (DNTT) là chứng từ chính thức của doanh nghiệp gửi cho khách hàng để yêu cầu thực hiện thanh toán tạm ứng hợp đồng (đặt cọc) hoặc thanh toán các đợt tiếp theo / tất toán còn lại theo tiến độ giao hàng.',
                tip: 'Hệ thống tự động liên kết mã đơn hàng vào nội dung chuyển khoản để khi khách quét mã hoặc chuyển tiền, kế toán đối soát được ngay lập tức.'
            },
            {
                title: 'Bước 2: Truy Cập Tab Thanh Toán & Nhập Thông Tin Đợt Thu',
                description: 'Tại SO Detail, mở Tab "3. Thanh toán". Nhấn nút "Thêm thanh toán" (hoặc chọn sửa một đợt thanh toán nháp hiện có). Nhập số tiền thanh toán, chọn loại (Đặt Cọc, Thanh Toán hoặc Tất Toán), nhập ghi chú nội dung đợt thu.',
            },
            {
                title: 'Bước 3: In Mẫu 1 = DNTT PDF (Có Dấu Mộc Tròn & Chữ Ký Giám Đốc)',
                description: 'Nhấn nút "DNTT PDF" (hoặc chọn trong menu In ĐNTT -> "Mẫu 1: DNTT PDF"). Hệ thống hiển thị bản xem trước chuẩn định dạng A4 dọc gồm: \n• Quốc hiệu tiêu ngữ và thông tin đơn vị bên bán (Công ty TNHH CONIX ERP4U).\n• Tên đơn vị bên mua (Kính gửi) và Họ tên nhân viên đề nghị.\n• Nội dung thanh toán, Số tiền bằng số và Số tiền bằng chữ chuẩn xác (VD: "Mười một triệu tám trăm mười hai ngàn năm trăm đồng./").\n• Thông tin tài khoản ngân hàng nhận tiền (ACB - STK: 0123456789).\n• Bên phải có sẵn Con dấu tròn đỏ và Chữ ký số của Giám đốc (Đại Diện Giám Đốc); Bên trái người đề nghị để trống chữ ký (chỉ hiển thị họ tên nhân viên).\n• Trình duyệt tự động mở hộp thoại in, bạn có thể bấm "Lưu dưới dạng PDF" (Save as PDF) để gửi file qua Zalo/Email cho khách.',
                tip: 'Mẫu 1 cực kỳ thích hợp cho các giao dịch trực tuyến, chốt hợp đồng từ xa mà không cần in giấy gửi bưu điện.'
            },
            {
                title: 'Bước 4: In Mẫu 2 = In DNTT (Bản In Tiêu Chuẩn Ký Sống)',
                description: 'Nhấn nút "In DNTT" (hoặc chọn trong menu In ĐNTT -> "Mẫu 2: In DNTT"). Toàn bộ nội dung biểu mẫu hoàn toàn giống Mẫu 1, nhưng KHÔNG CÓ chữ ký và KHÔNG CÓ con dấu mộc (để khoảng trống ký tên). Phía dưới hiển thị họ tên Giám đốc và Nhân viên đề nghị. Bản in này dùng để in ra máy in giấy văn phòng, chuyển giao cho Giám đốc và Nhân viên ký sống bằng bút mực và đóng mộc cơ học thực tế.',
            },
            {
                title: 'Bước 5: Cấu Hình Thông Tin Doanh Nghiệp & Con Dấu Trong Cài Đặt',
                description: 'Để thay đổi thông tin xuất hiện trên Giấy Đề Nghị Thanh Toán: \n• Quản trị viên vào menu "Cài Đặt Hệ Thống" -> Tab 1: "Hồ Sơ Doanh Nghiệp & Tài Khoản Ngân Hàng" để cập nhật Tên công ty, Địa chỉ, Số tài khoản ACB, Chủ tài khoản và Người đại diện pháp luật.\n• Tại Tab 2: "Mẫu In & Nhận Diện Portal", có thể tải lên file ảnh Con dấu tròn & Chữ ký doanh nghiệp mới (khuyến nghị file PNG nền trong suốt). Hệ thống sẽ tự động áp dụng con dấu mới nhất vào Mẫu 1 (DNTT PDF).',
            }
        ]
    },
    {
        id: "SAL-005",
        legacyId: "sales-process",
        type: "howto",
        status: "review",
        packages: [PackageKey.SALES],
        permissions: [{"module":"SALES","action":"view"},{"module":"SALES","action":"create"},{"module":"SALES","action":"update"}],
        audience: ["Nhân viên bán hàng"],
        verifiedAt: {"sha":"d538cb6","date":"2026-11-30"},
        evidence: [
            "frontend/src/App.tsx:605",
            "frontend/src/pages/CrmPage.tsx:798",
            "frontend/src/pages/CrmPage.tsx:865",
            "src/sales/sales.controller.ts:13",
            "frontend/src/pages/CrmPage.tsx:383",
            "frontend/src/pages/CrmPage.tsx:384",
            "frontend/src/pages/CrmPage.tsx:566",
            "frontend/src/pages/CrmPage.tsx:872",
            "frontend/src/App.tsx:610",
            "src/sales/sales.controller.ts:301",
            "src/sales/sales.controller.ts:302",
            "src/sales/sales.service.ts:1231",
            "src/sales/sales.service.ts:1235",
            "src/sales/sales.service.ts:1238",
            "src/sales/sales.service.ts:1242",
            "src/sales/sales.service.ts:1249",
        ],
        related: ["SAL-004","SAL-010"],
        title: "Chuyển báo giá thành đơn hàng bán",
        category: "SALES",
        categoryName: "Bán Hàng & CRM",
        tags: ["Chuyển báo giá thành đơn hàng bán","Leads & Báo giá"],
        summary: "Chốt nội bộ một báo giá đang ở trạng thái QUOTATION.",
        estimatedReadTime: "3 phút",
        updatedAt: "30/11/2026",
        deepLink: {"label":"Mở Leads & Báo giá","path":"/sales"},
        steps: [
            // TODO(KH-014 screenshot): SAL-005-step-01-vi.png — /sales, Nhân viên bán hàng (SALES:view, SALES:create, SALES:update)
            {
                title: "1. Chọn báo giá để chốt",
                description: "Vào “Bán hàng (CRM)” → “Leads & Báo giá” → “Báo Giá”. Chọn nút dấu tích trên dòng báo giá.",
            },
            {
                title: "2. Xác nhận",
                description: "Trong “Xác nhận chốt đơn?”, chọn “Chốt” trên máy tính. Khi thấy “Đã chốt báo giá!”, mở “Đơn Hàng (SO)” và kiểm tra đơn mới ở trạng thái SO_PENDING.",
                warning: "Máy chủ chỉ chuyển báo giá ở trạng thái QUOTATION. Nếu báo giá vừa được duyệt trên Portal, kiểm tra danh sách SO trước khi thử lại.",
            },
        ],
    },
    {
        id: 'SAL-006',
        legacyId: 'sales-create',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.CORE, PackageKey.SALES],
        permissions: [{ module: 'SALES', action: 'view' }, { module: 'SALES', action: 'create' }],
        audience: ['Nhân viên bán hàng'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:340',
            'frontend/src/App.tsx:343',
            'frontend/src/App.tsx:351',
            'frontend/src/App.tsx:605',
            'frontend/src/App.tsx:610',
            'frontend/src/pages/SalesPage.tsx:42',
            'frontend/src/pages/SalesPage.tsx:304',
            'frontend/src/pages/SalesPage.tsx:459',
            'frontend/src/pages/SalesPage.tsx:477',
            'frontend/src/pages/SalesPage.tsx:476',
            'frontend/src/components/SalesOrderDetail.tsx:1035',
            'frontend/src/components/SalesOrderDetail.tsx:1040',
            'frontend/src/components/SalesOrderDetail.tsx:1182',
            'frontend/src/components/SalesOrderDetail.tsx:1183',
            'frontend/src/components/SalesOrderDetail.tsx:1289',
            'frontend/src/components/SalesOrderDetail.tsx:1417',
            'frontend/src/components/SalesOrderDetail.tsx:1430',
            'frontend/src/components/sales/SalesOrderItemsTable.tsx:214',
            'frontend/src/components/sales/SalesOrderItemsTable.tsx:295',
            'frontend/src/components/sales/SalesOrderItemsTable.tsx:331',
            'src/sales/sales.controller.ts:12',
            'src/sales/sales.controller.ts:13',
            'src/sales/sales.controller.ts:273',
            'src/sales/sales.controller.ts:278',
            'src/sales/sales.service.ts:253',
            'src/sales/sales.service.ts:255',
            'src/sales/sales.service.ts:602',
            'src/sales/sales.service.ts:1235',
            'src/sales/sales.service.ts:1268',
            'src/sales/sales.service.ts:1579',
        ],
        related: ['GS-001', 'GS-008', 'GS-009', 'SAL-016'],
        title: 'Tạo đơn hàng bán đầu tiên',
        category: 'SALES',
        categoryName: 'Bán Hàng & CRM',
        tags: ['Tạo đơn', 'SO', 'Bán hàng'],
        summary: 'Tạo trực tiếp đơn hàng bán (SO) từ danh sách đơn. Chuẩn bị một khách hàng và sản phẩm có sẵn, ví dụ Khách hàng Test 01 và Sản phẩm Test 01 trên môi trường thử.',
        estimatedReadTime: '4 phút',
        updatedAt: '30/11/2026',
        deepLink: {
            label: 'Mở Đơn Hàng (SO)',
            path: '/orders',
        },
        steps: [
            // TODO(KH-014 screenshot): SAL-006-step-01-vi.png — /orders, nhân viên SALES:view và SALES:create
            {
                title: '1. Mở “Đơn Hàng (SO)” và chọn “Tạo Đơn Mới”',
                description: 'Vào “Bán hàng (CRM)” → “Đơn Hàng (SO)” (/orders). Chọn “Tạo Đơn Mới” trên máy tính hoặc “Tạo” trên màn hình nhỏ.',
                tip: 'Nếu nút không hiện, kiểm tra quyền SALES:create và quyền SALES:view để vào menu.',
            },
            // TODO(KH-014 screenshot): SAL-006-step-02-vi.png — /orders, nhân viên SALES:view và SALES:create
            {
                title: '2. Chọn “Khách hàng” và thêm sản phẩm',
                description: 'Chọn khách đã có trong trường “Khách hàng”. Nhấn “+ Thêm sản phẩm” trên máy tính hoặc “Thêm sản phẩm” trên màn hình nhỏ. Tại “Chọn SP (Tìm tên hoặc mã SKU)”, chọn sản phẩm rồi kiểm tra số lượng và “Đơn giá”.',
            },
            {
                title: '3. Chọn “Lưu Thông Tin” và kiểm tra kết quả',
                description: 'Chọn “Lưu Thông Tin” (màn hình nhỏ: “Lưu”). Sau thông báo “Tạo đơn hàng thành công”, kiểm tra đơn “Mới” (SO_PENDING) trong danh sách. Máy chủ khởi tạo số tiền đã thu bằng 0 và trạng thái thanh toán UNPAID, bỏ qua trạng thái và số tiền đã thu gửi trong yêu cầu tạo.',
                tip: 'Nếu gặp “Lỗi lưu đơn hàng”, kiểm tra quyền và dữ liệu đã chọn. Dùng “Đóng” để thoát form trước khi lưu.',
            },
            {
                title: '4. Đối chiếu các nhánh xử lý',
                description: 'Yêu cầu tạo báo giá khởi tạo QUOTATION. Khi chuyển báo giá, chấp nhận đưa về SO_PENDING và từ chối đưa về CANCELLED. Duyệt mẫu có thể đưa SO_PENDING sang SAMPLE_APPROVED. Phiếu giao có trạng thái riêng PENDING_EXPORT khi tạo theo mặc định. Bán tại quầy dùng màn hình “Bán Lẻ (POS)” (/sales/pos), xem bài liên quan.',
            },
        ],
    },
    {
        id: 'internal-sales',
        title: 'Quy Trình Bán Hàng Nội Bộ (Internal Sales Order)',
        category: 'SALES',
        categoryName: 'Bán Hàng & CRM',
        tags: ['Nội bộ', 'Xuất dùng', 'Biếu tặng', 'Nhân viên'],
        summary: 'Áp dụng khi xuất hàng mẫu marketing, xuất điều chuyển kho chi nhánh, xuất biếu tặng hoặc bán ưu đãi cho nhân viên công ty.',
        estimatedReadTime: '4 phút',
        updatedAt: '14/09/2026',
        steps: [
            {
                title: 'Bước 1: Tạo khách hàng đại diện phòng ban',
                description: 'Tạo mã khách hàng đại diện cho mục đích sử dụng (Ví dụ: CÔNG TY ERP4U - PHÒNG MARKETING). Phân loại nhóm khách hàng là "Internal".',
            },
            {
                title: 'Bước 2: Tạo SO chọn bảng giá phù hợp',
                description: 'Nếu là hàng xuất dùng/biếu tặng: Đặt Đơn giá = 0 (hoặc chọn Chiết khấu 100%). Nếu bán cho nhân viên: Chọn bảng giá nội bộ (Internal Price List) bằng giá vốn + chi phí quản lý.',
            },
            {
                title: 'Bước 3: Duyệt và Xuất kho',
                description: 'Quy trình duyệt và xuất kho thực hiện bình thường để đảm bảo trừ tồn kho chính xác. Kế toán hạch toán vào Chi phí thay vì Doanh thu thuần.',
            }
        ]
    },
    {
        id: "SAL-016",
        legacyId: "sales-pos",
        type: "howto",
        status: "review",
        packages: [PackageKey.CORE, PackageKey.SALES],
        permissions: [{"module":"SALES","action":"view"},{"module":"SALES","action":"create"}],
        audience: ["Nhân viên bán hàng"],
        verifiedAt: {"sha":"d538cb6","date":"2026-11-30"},
        evidence: [
            "frontend/src/pages/PosPage.tsx:55",
            "frontend/src/pages/PosPage.tsx:460",
            "src/products/products.controller.ts:67",
            "src/customers/customers.controller.ts:16",
            "src/sales/sales.service.ts:282",
            "frontend/src/App.tsx:606",
            "src/sales/sales.controller.ts:13",
            "frontend/src/pages/SalesPage.tsx:476",
            "frontend/src/pages/PosPage.tsx:84",
            "frontend/src/pages/PosPage.tsx:105",
            "frontend/src/pages/PosPage.tsx:121",
            "frontend/src/pages/PosPage.tsx:145",
            "frontend/src/pages/PosPage.tsx:148",
            "frontend/src/pages/PosPage.tsx:160",
            "frontend/src/pages/PosPage.tsx:263",
            "frontend/src/pages/PosPage.tsx:380",
            "frontend/src/pages/PosPage.tsx:399",
            "src/sales/sales.controller.ts:25",
            "src/sales/sales.controller.ts:26",
        ],
        related: ["SAL-006","SAL-010"],
        title: "Thanh toán bán lẻ tại POS",
        category: "SALES",
        categoryName: "Bán Hàng & CRM",
        tags: ["Thanh toán bán lẻ tại POS","Bán Lẻ (POS)"],
        summary: "Chuẩn bị một sản phẩm còn tồn kho và chọn đúng phương thức thanh toán tại quầy.",
        estimatedReadTime: "3 phút",
        updatedAt: "30/11/2026",
        deepLink: {"label":"Mở Bán Lẻ (POS)","path":"/sales/pos"},
        steps: [
            // TODO(KH-014 screenshot): SAL-016-step-01-vi.png — /sales/pos, Nhân viên bán hàng (SALES:view, SALES:create)
            {
                title: "1. Mở quầy bán lẻ",
                description: "Vào “Đơn Hàng (SO)” và chọn “Bán Lẻ (POS)”.",
            },
            {
                title: "2. Thêm sản phẩm",
                description: "Chọn sản phẩm còn hàng bằng “Thêm” trên máy tính hoặc tìm theo tên/SKU trong “Tìm & Thêm nhanh (Tên/SKU)...” trên màn hình nhỏ. Kiểm tra số lượng trong giỏ.",
                warning: "Khi số lượng vượt tồn kho khả dụng, giảm số lượng hoặc chọn sản phẩm khác.",
            },
            {
                title: "3. Thanh toán",
                description: "Kiểm tra tổng tiền và phương thức thanh toán rồi chọn “Thanh Toán”. Sau “Thanh toán POS thành công!”, kiểm tra đơn trong danh sách. Nếu thấy “Thanh toán thất bại”, đọc lý do hiển thị và kiểm tra đơn trước khi thử lại.",
            },
        ],
    },

    // ----------------------------------------------------
    // PHÂN HỆ TÀI CHÍNH & KẾ TOÁN
    // ----------------------------------------------------
    {
        id: 'FIN-020',
        legacyId: 'finance-so-profit',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.FINANCE],
        permissions: [{ module: 'FINANCE', action: 'view' }],
        audience: ['Nhân viên phụ trách thu chi và công nợ'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:390',
            'frontend/src/App.tsx:639',
            'frontend/src/config/packages.ts:90',
            'src/finance/finance.controller.ts:11',
            'frontend/src/pages/FinancePage.tsx:154',
            'frontend/src/pages/FinancePage.tsx:536',
            'frontend/src/pages/FinancePage.tsx:551',
            'frontend/src/pages/FinancePage.tsx:572',
            'frontend/src/pages/FinancePage.tsx:581',
            'frontend/src/pages/FinancePage.tsx:1164',
            'frontend/src/pages/FinancePage.tsx:1210',
            'frontend/src/pages/FinancePage.tsx:1221',
            'src/finance/finance.controller.ts:73',
            'src/finance/finance.service.ts:254',
            'src/finance/finance.service.ts:270',
            'src/finance/finance.service.ts:287',
            'src/finance/finance.service.ts:339',
            'src/finance/finance.service.ts:372',
        ],
        related: ['FIN-018', 'FIN-021'],
        title: 'Xem chi phí dự kiến và lợi nhuận đơn bán',
        category: 'FINANCE',
        categoryName: 'Tài Chính & Thu Chi',
        tags: ['Tài chính', 'Xem chi phí dự kiến và lợi nhuận đơn bán'],
        summary: 'Xem các khoản thu chi theo SO và so với chi phí dự kiến của đơn.',
        estimatedReadTime: '3 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: 'Tài chính (Thu/Chi)', path: '/finance' },
        steps: [
            {
                title: '1. Mở Lợi Nhuận SO',
                description: 'Vào “Tài chính (Thu/Chi)” (/finance), chọn tháng theo ngày đơn, rồi mở “Lợi Nhuận SO”. Tìm Test-SO-01 trong cột “Mã SO”. Báo giá và đơn đã hủy bị loại khỏi danh sách.',
            },
            // TODO(KH-014 screenshot): FIN-020-step-02-vi.png — /finance, nhân viên FINANCE:view
            {
                title: '2. Xem chi phí dự kiến',
                description: 'Xem “Tổng Chi Dự Kiến” và mở chi tiết ở dòng đơn để xem phần nguyên phụ liệu, hàng có sẵn, gia công và vận chuyển. “LN Dự kiến” lấy tổng tiền đơn trừ tổng chi phí dự kiến.',
            },
            {
                title: '3. Đối chiếu lợi nhuận thực tế',
                description: 'So “Thực thu”, “Thực chi” và các giao dịch phân bổ cho SO. Lợi nhuận là thực thu trừ thực chi. “Biên LN (%)” lấy lợi nhuận chia thực thu, nhân 100 khi thực thu dương.',
                warning: 'Danh sách lợi nhuận lấy giao dịch đã liên kết theo phân bổ hoặc mã tham chiếu và không lọc theo trạng thái giao dịch. Kiểm tra phiếu nháp nếu số khác bảng Dòng tiền.',
            },
        ],
    },
    {
        id: 'FIN-003',
        legacyId: 'finance-guide',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.FINANCE],
        permissions: [{ module: 'FINANCE', action: 'view' }, { module: 'FINANCE', action: 'create' }],
        audience: ['Nhân viên phụ trách thu chi và công nợ'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:390',
            'frontend/src/App.tsx:639',
            'frontend/src/config/packages.ts:90',
            'src/finance/finance.controller.ts:11',
            'frontend/src/pages/FinancePage.tsx:168',
            'frontend/src/pages/FinancePage.tsx:830',
            'frontend/src/pages/FinancePage.tsx:849',
            'frontend/src/pages/FinancePage.tsx:937',
            'frontend/src/pages/FinancePage.tsx:1403',
            'frontend/src/pages/FinancePage.tsx:1423',
            'frontend/src/pages/FinancePage.tsx:1447',
            'frontend/src/pages/FinancePage.tsx:1470',
            'frontend/src/pages/FinancePage.tsx:1505',
            'frontend/src/pages/FinancePage.tsx:1525',
            'frontend/src/pages/FinancePage.tsx:1613',
            'src/finance/finance.controller.ts:23',
            'src/finance/finance.controller.ts:33',
            'src/finance/finance.service.ts:56',
            'src/finance/transaction.entity.ts:15',
            'src/lookups/lookups.controller.ts:24',
            'src/lookups/lookups.controller.ts:29',
        ],
        related: ['FIN-001', 'FIN-006', 'FIN-015', 'FIN-021'],
        title: 'Lập phiếu thu và phiếu chi',
        category: 'FINANCE',
        categoryName: 'Tài Chính & Thu Chi',
        tags: ['Tài chính', 'Lập phiếu thu và phiếu chi'],
        summary: 'Ghi giao dịch trực tiếp trong Tài chính. Chuẩn bị danh mục Thu hoặc Chi và thông tin người nộp hoặc người nhận.',
        estimatedReadTime: '4 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: 'Tài chính (Thu/Chi)', path: '/finance' },
        steps: [
            {
                title: '1. Mở form lập phiếu',
                description: 'Vào “Tài chính (Thu/Chi)” (/finance). Ở tab “Thu” bấm “Tạo Phiếu Thu”, hoặc ở tab “Chi” bấm “Tạo Phiếu Chi”. Kiểm tra “Loại phiếu” trong “Lập Phiếu Thu / Chi”.',
            },
            // TODO(KH-014 screenshot): FIN-003-step-02-vi.png — /finance, nhân viên FINANCE:view, FINANCE:create
            {
                title: '2. Chọn đối tác',
                description: 'Với phiếu thu, dùng “Chọn khách hàng từ hệ thống” hoặc bật “Khách lẻ / Vãng lai” và nhập “Tên khách hàng”. Với phiếu chi, dùng “Chọn Nhà Cung Cấp / NGC” hoặc bật “Chi khác / Nội bộ (Không có NCC)” và nhập “Tên đơn vị / Người nhận”.',
            },
            {
                title: '3. Điền nội dung',
                description: 'Chọn “Ngày giao dịch” (DD/MM/YYYY), nhập “Số tiền” bằng đồng và điền “Chọn Danh mục (Lọc theo Loại phiếu)”. Ba trường này bắt buộc. Có thể thêm “Diễn giải / Lý do” và “Mã tham chiếu (SO, PO, Hợp đồng...)”.',
            },
            {
                title: '4. Lưu Phiếu',
                description: 'Bấm “Lưu Phiếu”. Khi thấy “Đã lưu giao dịch”, kiểm tra phiếu trong tab cùng loại và tháng giao dịch. Phiếu tạo theo luồng này mặc định là COMPLETED.',
                tip: 'Nếu hiện “Lỗi lưu”, kiểm tra trường bắt buộc và danh mục cùng loại. Để cập nhật trạng thái thanh toán SO, dùng luồng thu trên đơn ở bài liên quan.',
            },
        ],
    },
    {
        id: 'FIN-013',
        legacyId: 'finance-supplier-payment',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.CORE, PackageKey.INVENTORY, PackageKey.FINANCE],
        permissions: [{ module: 'PURCHASE', action: 'view' }, { module: 'FINANCE', action: 'view' }, { module: 'FINANCE', action: 'create' }],
        audience: ['Nhân viên phụ trách thu chi và công nợ'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:361',
            'frontend/src/App.tsx:618',
            'frontend/src/config/packages.ts:76',
            'src/finance/finance.controller.ts:11',
            'frontend/src/pages/PurchasingPage.tsx:376',
            'frontend/src/pages/PurchasingPage.tsx:2017',
            'frontend/src/components/purchasing/POPayments.tsx:29',
            'frontend/src/components/purchasing/POPayments.tsx:34',
            'frontend/src/components/purchasing/POPayments.tsx:79',
            'frontend/src/components/purchasing/POPayments.tsx:89',
            'frontend/src/components/purchasing/POPayments.tsx:281',
            'frontend/src/components/purchasing/POPayments.tsx:318',
            'frontend/src/components/purchasing/POPayments.tsx:354',
            'frontend/src/components/purchasing/POPayments.tsx:360',
            'src/purchasing/purchasing.controller.ts:10',
            'src/purchasing/purchasing.controller.ts:45',
            'src/finance/finance.controller.ts:82',
            'src/finance/finance.controller.ts:92',
            'src/finance/finance.controller.ts:99',
            'src/finance/finance.service.ts:120',
            'frontend/src/App.tsx:329',
            'frontend/src/App.tsx:595',
            'frontend/src/pages/SuppliersPage.tsx:317',
            'frontend/src/pages/SuppliersPage.tsx:425',
            'frontend/src/pages/SuppliersPage.tsx:625',
            'frontend/src/pages/SuppliersPage.tsx:655',
            'frontend/src/pages/SuppliersPage.tsx:697',
            'src/suppliers/suppliers.controller.ts:24',
            'frontend/src/pages/PurchasingPage.tsx:645',
        ],
        related: ['FIN-008', 'FIN-016'],
        title: 'Ghi nhận thanh toán PO và đối chiếu lịch sử',
        category: 'FINANCE',
        categoryName: 'Tài Chính & Thu Chi',
        tags: ['Tài chính', 'Ghi nhận thanh toán PO và đối chiếu lịch sử'],
        summary: 'Ghi nhận chi tiền cho một PO hoặc phân bổ một khoản chi cho nhiều PO cùng nhà cung cấp.',
        estimatedReadTime: '5 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: 'Đơn Mua Hàng & GC', path: '/purchasing' },
        steps: [
            {
                title: '1. Mở lịch sử thanh toán PO',
                description: 'Vào “Đơn Mua Hàng & GC” (/purchasing), mở PO Test-PO-01 và chọn “Lịch sử thanh toán”.',
            },
            {
                title: '2. Đối chiếu số đã trả',
                description: 'So “Tổng tiền đơn hàng (PO)”, “Đã thanh toán” và “Còn lại cần thanh toán” với “Lịch sử các lần chi tiền thanh toán”. Khi có khoản phân bổ từ PO gộp, xem cột “Nguồn”.',
            },
            // TODO(KH-014 screenshot): FIN-013-step-03-vi.png — /purchasing, nhân viên PURCHASE:view, FINANCE:view, FINANCE:create
            {
                title: '3. Ghi nhận chi cho một PO',
                description: 'Chọn “Thêm thanh toán”. “Ngày thanh toán” mặc định hôm nay. “Số tiền chi (₫)” mặc định là số còn lại nếu dương và phải lớn hơn 0. Chọn “Phân loại”, có thể nhập hóa đơn, ghi chú và chứng từ. Bấm “Xác nhận chi tiền” rồi kiểm tra dòng mới trong lịch sử.',
                tip: 'Nếu có “Lỗi khi ghi nhận thanh toán”, kiểm tra lịch sử và quyền trước khi thử lại.',
            },
            // TODO(KH-014 screenshot): FIN-013-step-04-vi.png — /suppliers, nhân viên PURCHASE:view, FINANCE:view, FINANCE:create
            {
                title: '4. Phân bổ chi cho nhiều PO',
                description: 'Vào “Nhà cung cấp (NPL)” (/suppliers), mở “Quản Lý Công Nợ” và bấm “Thanh Toán” ở Công ty Test 01. Chọn các PO, rà soát “Số tiền trả” của từng PO và “Ngày thanh toán”. Mỗi dòng chọn ban đầu lấy số còn nợ, cần ít nhất một phân bổ dương. Bấm “Thanh Toán” kèm số PO đã chọn.',
            },
            {
                title: '5. Xác nhận phân bổ',
                description: 'Khi thấy “Thanh toán thành công”, kiểm tra số đã trả và lịch sử trên từng PO. Backend lưu một phiếu chi kèm danh sách phân bổ. Nếu hiện “Lỗi thanh toán”, kiểm tra lại lịch sử trước khi gửi lần nữa.',
            },
        ],
    },

    // ----------------------------------------------------
    // PHÂN HỆ KHO VẬN
    // ----------------------------------------------------
    {
        id: 'INV-002',
        legacyId: 'inventory-guide',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.INVENTORY],
        permissions: [
            { module: 'INVENTORY', action: 'view' },
            { module: 'INVENTORY', action: 'create' },
            { module: 'INVENTORY', action: 'update' },
        ],
        audience: ['Nhân viên danh mục kho'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/pages/MaterialsPage.tsx:25',
            'frontend/src/pages/MaterialsPage.tsx:44',
            'frontend/src/pages/MaterialsPage.tsx:47',
            'frontend/src/pages/MaterialsPage.tsx:148',
            'frontend/src/pages/MaterialsPage.tsx:176',
            'frontend/src/pages/MaterialsPage.tsx:199',
            'frontend/src/pages/MaterialsPage.tsx:206',
            'frontend/src/pages/MaterialsPage.tsx:215',
            'frontend/src/pages/MaterialsPage.tsx:217',
            'frontend/src/pages/MaterialsPage.tsx:228',
            'frontend/src/pages/MaterialsPage.tsx:230',
            'frontend/src/App.tsx:328',
            'frontend/src/App.tsx:594',
            'src/materials/materials.controller.ts:9',
            'src/materials/materials.controller.ts:21',
            'src/materials/materials.controller.ts:25',
        ],
        related: ['INV-005', 'INV-022'],
        title: 'Thêm nguyên liệu và cấu hình đơn vị tính',
        category: 'INVENTORY',
        categoryName: 'Kho Vận & Nhà Cung Cấp',
        tags: ['Kho', 'Nguyên liệu'],
        summary: 'Mở danh mục nguyên liệu. Kiểm tra quy đổi sau khi lưu.',
        estimatedReadTime: '3 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: 'Nguyên liệu', path: '/materials' },
        steps: [
            // TODO(KH-014 screenshot): INV-002-step-01-vi.png — /materials, Nhân viên danh mục kho
            {
                title: '1. Mở danh mục nguyên liệu',
                description: 'Chọn “Nguyên liệu” và dùng “Tìm kiếm Mã hoặc Tên...” để kiểm tra mã. Chọn “Thêm Mới” để tạo hoặc “Sửa” trên dòng có sẵn để cập nhật.',
            },
            {
                title: '2. Nhập thông tin và đơn vị',
                description: 'Điền “Mã VL”, “Tên Nguyên Liệu” và “ĐVT Kho (Gốc)” bắt buộc. Ví dụ dùng NPL-TEST-01, Vải Test 01 và m. “ĐVT Mua” và “Hệ số” là tùy chọn. Form thêm mới mặc định hệ số 1. Nếu mua theo cây 50 m, nhập cây và 50.',
            },
            {
                title: '3. Kiểm tra quy đổi sau khi lưu',
                description: 'Tìm lại mã trên “Danh Sách Tồn Kho”. Nếu có đơn vị mua và hệ số lớn hơn 1, mở “Cấu Hình Quy Đổi” và đối chiếu 1 cây tương ứng 50 m.',
            },
        ],
    },
    {
        id: 'INV-015',
        legacyId: 'supplier-stock',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.INVENTORY, PackageKey.PRODUCTION],
        permissions: [
            { module: 'PURCHASE', action: 'view' },
            { module: 'INVENTORY', action: 'view' },
            { module: 'INVENTORY', action: 'create' },
            { module: 'PRODUCTION', action: 'view' },
            { module: 'PRODUCTION', action: 'create' },
        ],
        audience: ['Nhân viên mua hàng, kho và kế hoạch'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:358',
            'frontend/src/App.tsx:630',
            'frontend/src/pages/PlanningPage.tsx:216',
            'frontend/src/pages/PlanningPage.tsx:220',
            'frontend/src/components/planning/PfoDetailTabs.tsx:565',
            'frontend/src/components/planning/PfoDetailTabs.tsx:649',
            'frontend/src/components/planning/MaterialMatrix.tsx:258',
            'src/planning/planning.controller.ts:13',
            'src/planning/planning.controller.ts:136',
            'src/planning/planning.controller.ts:162',
            'src/planning/pfo-sourcing.service.ts:136',
            'src/planning/pfo-sourcing.service.ts:149',
            'src/planning/pfo-sourcing.service.ts:182',
            'src/planning/pfo-sourcing.service.ts:188',
            'frontend/src/App.tsx:331',
            'frontend/src/App.tsx:361',
            'frontend/src/App.tsx:597',
            'frontend/src/App.tsx:618',
            'frontend/src/pages/PurchasingPage.tsx:656',
            'frontend/src/pages/PurchasingPage.tsx:983',
            'frontend/src/pages/PurchasingPage.tsx:2062',
            'frontend/src/components/purchasing/OutsourcingMaterialIssueModal.tsx:127',
            'frontend/src/components/purchasing/OutsourcingMaterialIssueModal.tsx:150',
            'frontend/src/components/purchasing/OutsourcingMaterialIssueModal.tsx:152',
            'frontend/src/components/purchasing/OutsourcingMaterialIssueModal.tsx:168',
            'frontend/src/components/purchasing/OutsourcingMaterialIssueModal.tsx:395',
            'frontend/src/components/purchasing/OutsourcingMaterialIssueModal.tsx:570',
            'frontend/src/pages/InventoryPage.tsx:513',
            'frontend/src/pages/InventoryPage.tsx:946',
            'frontend/src/pages/InventoryPage.tsx:990',
            'frontend/src/pages/InventoryPage.tsx:1000',
            'frontend/src/pages/InventoryPage.tsx:1006',
            'frontend/src/pages/InventoryPage.tsx:1013',
            'frontend/src/pages/InventoryPage.tsx:1726',
            'frontend/src/pages/InventoryPage.tsx:1763',
            'src/inventory/inventory.controller.ts:12',
            'src/inventory/inventory.controller.ts:155',
            'src/inventory/inventory.controller.ts:181',
            'src/inventory/inventory.controller.ts:196',
            'src/inventory/inventory.controller.ts:202',
            'src/purchasing/purchasing.controller.ts:10',
            'src/purchasing/purchasing.controller.ts:22',
            'src/purchasing/purchasing.controller.ts:68',
            'src/inventory/inventory.service.ts:890',
            'src/inventory/inventory.service.ts:915',
            'src/inventory/inventory.service.ts:925',
            'src/inventory/inventory.service.ts:988',
            'src/inventory/inventory.service.ts:1013',
        ],
        related: ['INV-009', 'INV-018', 'INV-022'],
        title: 'Xuất NPL cho sản xuất hoặc gia công',
        category: 'INVENTORY',
        categoryName: 'Kho Vận & Nhà Cung Cấp',
        tags: ['Kho', 'Đơn Mua Hàng & GC'],
        summary: 'Lập phiếu xuất nháp. Ghi nhận bàn giao.',
        estimatedReadTime: '4 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: 'Đơn Mua Hàng & GC', path: '/purchasing' },
        steps: [
            // TODO(KH-014 screenshot): INV-015-step-01-vi.png — /purchasing, Nhân viên mua hàng và kho
            {
                title: '1. Lập phiếu xuất nháp',
                description: 'Trong “Gia Công” (di động: “GC”), chọn “Xuất Kho NPL” trên PO gia công. Nhập lượng cần xuất ở các dòng Vải Test 01, rồi chọn “Tạo Phiếu Xuất Kho”. Cần ít nhất một dòng có lượng xuất dương.',
            },
            // TODO(KH-014 screenshot): INV-015-step-02-vi.png — /inventory, nhân viên kho INVENTORY:view/create
            {
                title: '2. Xác nhận lượng thực cấp',
                description: 'Trong “Nhập xuất kho” → “Phiếu Xuất NPL (Gia Công)”, chọn “Xác nhận xuất”. Đối chiếu “SL Yêu cầu”, nhập “Thực cấp”, kiểm tra “Nhà gia công” rồi chọn “Xác nhận”. Phiếu chuyển “Đã duyệt (Chờ giao)”. Với dòng NPL có nhà gia công, hệ thống trừ kho NPL và cộng tồn tại nhà gia công khi xác nhận.',
            },
            {
                title: '3. Ghi nhận bàn giao',
                description: 'Sau khi giao hàng thực tế, bấm “Đã giao NCC” trên phiếu đã duyệt. Phiếu chuyển DELIVERED. Nếu báo “Phiếu đã xử lý” khi xác nhận xuất, tải lại để kiểm tra trạng thái.',
            },
            // TODO(KH-014 screenshot): INV-015-step-04-vi.png — /planning, nhân viên kế hoạch PRODUCTION:view/create
            {
                title: '4. Tạo phiếu xuất từ nhu cầu của lệnh sản xuất',
                description: 'Trong “Lập Kế Hoạch SX”, mở lệnh có nhu cầu dùng Vải Test 01 từ tồn kho. Vào “Nhu cầu NPL” và chọn “Tạo PO Vật Tư”. Nếu còn lượng NPL lấy từ kho chưa xuất, hệ thống tạo phiếu PRODUCTION ở trạng thái DRAFT. Lấy mã phiếu trong “PXK NPL” rồi xác nhận lượng thực cấp theo bước 2.',
                warning: 'Kiểm tra các phiếu nháp của lệnh trước khi tạo lại. Thao tác này còn có thể cập nhật chứng từ mua hoặc gia công của lệnh.',
            },
        ],
    },

    // ----------------------------------------------------
    // PHÂN HỆ SẢN XUẤT: MRP
    // ----------------------------------------------------
    {
        id: 'PRD-001',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.CORE, PackageKey.INVENTORY],
        permissions: [
            { module: 'PRODUCT', action: 'view' },
            { module: 'PRODUCT', action: 'update' },
            { module: 'INVENTORY', action: 'view' },
        ],
        audience: ['Nhân viên quản lý dữ liệu sản phẩm'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:295',
            'frontend/src/App.tsx:299',
            'frontend/src/App.tsx:584',
            'frontend/src/App.tsx:358',
            'frontend/src/App.tsx:630',
            'frontend/src/pages/ProductsPage.tsx:154',
            'frontend/src/pages/ProductsPage.tsx:730',
            'frontend/src/pages/ProductsPage.tsx:1295',
            'frontend/src/components/products/ProductBOMTab.tsx:61',
            'frontend/src/components/products/ProductBOMTab.tsx:65',
            'frontend/src/components/products/ProductBOMTab.tsx:78',
            'frontend/src/components/products/ProductBOMTab.tsx:138',
            'frontend/src/components/products/ProductBOMTab.tsx:144',
            'frontend/src/components/products/ProductBOMTab.tsx:146',
            'frontend/src/components/products/ProductBOMTab.tsx:150',
            'frontend/src/components/products/ProductBOMTab.tsx:151',
            'frontend/src/components/products/ProductBOMTab.tsx:153',
            'src/materials/materials.controller.ts:9',
            'src/materials/materials.controller.ts:17',
            'src/products/products.controller.ts:14',
            'src/products/products.controller.ts:210',
            'src/products/products.controller.ts:233',
            'src/planning/planning.controller.ts:13',
            'src/planning/planning.controller.ts:67',
        ],
        related: ['GS-001', 'PRD-011'],
        title: 'Thêm nguyên phụ liệu vào BOM sản phẩm',
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ['BOM', 'Định mức', 'NPL', 'Sản phẩm'],
        summary: 'Thêm một dòng nguyên phụ liệu (NPL) vào định mức (BOM) của sản phẩm đã có, ví dụ NPL Test 01.',
        estimatedReadTime: '3 phút',
        updatedAt: '30/11/2026',
        deepLink: {
            label: 'Mở Sản phẩm (Lẻ)',
            path: '/products',
        },
        steps: [
            // TODO(KH-014 screenshot): PRD-001-step-01-vi.png — /products, nhân viên PRODUCT:view/update và INVENTORY:view
            {
                title: '1. Mở “Sản phẩm (Lẻ)” và chọn “BOM (Nguyên liệu)”',
                description: 'Vào “Quản lý sản phẩm” → “Sản phẩm (Lẻ)” (/products). Bấm biểu tượng bút chì trên dòng sản phẩm có sẵn rồi mở tab “BOM (Nguyên liệu)”. Cần CORE và PRODUCT:view để vào menu, PRODUCT:update để sửa và lưu BOM.',
            },
            // TODO(KH-014 screenshot): PRD-001-step-02-vi.png — /products, nhân viên PRODUCT:view/update và INVENTORY:view
            {
                title: '2. Điền biểu mẫu “Thêm NPL”',
                description: 'Bắt buộc chọn “Nguyên Vật Liệu” và nhập “Số lượng” (tối thiểu 0 trên form). Có thể nhập “Hao hụt (%)” từ 0 đến 100. Danh mục NPL cần gói INVENTORY và quyền xem INVENTORY:view hoặc PURCHASE:view.',
                tip: 'Nếu danh sách trống, kiểm tra quyền xem danh mục và xác nhận NPL đã có.',
            },
            {
                title: '3. Chọn “Thêm” và kiểm tra BOM',
                description: '“Thêm” lưu ngay qua API sản phẩm. Chờ “Đã lưu BOM” rồi mở lại sản phẩm để đối chiếu dòng NPL. Nếu thêm nhầm, dùng biểu tượng thùng rác và xác nhận “Xóa?” để lưu lại danh sách.',
                warning: 'Nếu gặp “Lỗi lưu BOM”, mở lại sản phẩm để kiểm tra dữ liệu đã lưu trước khi thử lại.',
            },
            {
                title: '4. Chuyển sang “Lập Kế Hoạch SX” khi cần',
                description: 'Thêm NPL cập nhật định mức sản phẩm. Tạo kế hoạch là thao tác riêng tại /planning, cần gói PRODUCTION và quyền PRODUCTION:create cho bước tạo. Xem bài lập kế hoạch MRP để tiếp tục.',
            },
        ],
    },
    {
        id: 'PRD-011',
        legacyId: 'mrp-guide',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.CORE, PackageKey.PRODUCTION],
        permissions: [
            { module: 'PRODUCTION', action: 'view' },
            { module: 'PRODUCTION', action: 'create' },
        ],
        audience: ["Nhân viên kế hoạch"],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:630',
            'frontend/src/pages/PlanningPage.tsx:66',
            'frontend/src/pages/PlanningPage.tsx:100',
            'frontend/src/pages/PlanningPage.tsx:293',
            'frontend/src/pages/PlanningPage.tsx:316',
            'frontend/src/pages/PlanningPage.tsx:339',
            'frontend/src/components/planning/PendingOrdersTab.tsx:395',
            'src/planning/planning.controller.ts:61',
            'src/planning/planning.controller.ts:62',
            'src/planning/planning.controller.ts:67',
            'src/planning/planning.controller.ts:68',
            'src/planning/planning.controller.ts:70',
        ],
        related: ['PRD-002', 'PRD-016', 'PRD-017'],
        title: "Phát hành kế hoạch sản xuất từ một đơn bán",
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ["Sản xuất","Lập Kế Hoạch SX"],
        summary: "Tạo lệnh kế hoạch sản xuất (PFO) từ một đơn bán có trong danh sách cần lập kế hoạch.",
        estimatedReadTime: '3 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: "Mở Lập Kế Hoạch SX", path: '/planning' },
        steps: [
            {
                title: "1. Chọn đơn cần lập kế hoạch",
                description: "Trong “Lập Kế Hoạch SX”, mở “Danh sách cần lập KHSX”, chọn một đơn của Khách hàng Test 01 rồi bấm “Lập Kế Hoạch (1)”. Nếu chọn nhiều đơn, màn hình báo “Hiện tại 1 PFO chỉ link 1 Sales Order”.",
            },
            // TODO(KH-014 screenshot): PRD-011-step-02-vi.png — /planning, Nhân viên kế hoạch
            {
                title: "2. Điền và phát hành PFO",
                description: "Trong “Phát hành Lệnh SX (PFO)”, kiểm tra “Mã PFO” và “Tên Lệnh” điền sẵn. Chọn “Thời Gian (Planned Start - End)” và xác nhận. Cả ba trường bắt buộc.",
            },
            {
                title: "3. Kiểm tra PFO vừa phát hành",
                description: "Khi có thông báo “Đã phát hành Lệnh SX (PFO)”, tìm lệnh ở “Kanban Theo Dõi (PFO)”. API cũng chạy tính nhu cầu vật tư khi tạo. Nếu có “Lỗi phát hành PFO”, đối chiếu danh sách trước khi gửi lại.",
            },
        ],
    },
    {
        id: 'PRD-017',
        legacyId: 'mrp-tracking',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.CORE, PackageKey.PRODUCTION],
        permissions: [
            { module: 'PRODUCTION', action: 'view' },
        ],
        audience: ["Nhân viên theo dõi sản xuất"],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:630',
            'frontend/src/pages/PlanningPage.tsx:67',
            'frontend/src/pages/PlanningPage.tsx:110',
            'frontend/src/pages/PlanningPage.tsx:316',
            'frontend/src/components/planning/PfoDetailTabs.tsx:32',
            'frontend/src/components/planning/PfoDetailTabs.tsx:469',
            'frontend/src/components/planning/PfoDetailTabs.tsx:488',
            'frontend/src/components/planning/PfoDetailTabs.tsx:525',
            'frontend/src/components/planning/PfoGanttChart.tsx:38',
            'frontend/src/components/planning/PfoGanttChart.tsx:89',
            'src/planning/planning.controller.ts:33',
            'src/planning/planning.controller.ts:89',
            'src/planning/planning.controller.ts:168',
            'src/planning/planning.controller.ts:174',
        ],
        related: ['PRD-011', 'PRD-030'],
        title: "Theo dõi tiến độ PFO và đối chiếu chi phí",
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ["Sản xuất","Lập Kế Hoạch SX"],
        summary: "Xem lịch PFO và đối chiếu dự tính theo BOM với chi phí ghi nhận trong chi tiết lệnh.",
        estimatedReadTime: '3 phút',
        updatedAt: '30/11/2026',
        deepLink: { label: "Mở Lập Kế Hoạch SX", path: '/planning' },
        steps: [
            {
                title: "1. Tìm lệnh đang theo dõi",
                description: "Mở “Lập Kế Hoạch SX” → “Kanban Theo Dõi (PFO)”. Mở PFO-TEST-01 và đọc trạng thái ở đầu chi tiết.",
            },
            {
                title: "2. Xem lịch",
                description: "Mở “Gantt Chart” để xem “Biểu đồ Gantt Tiến độ” và các mốc có dữ liệu, ví dụ PO NPL gắn với lệnh.",
            },
            // TODO(KH-014 screenshot): PRD-017-step-03-vi.png — /planning, Nhân viên theo dõi sản xuất
            {
                title: "3. Đối chiếu chi phí",
                description: "So sánh “Dự Tính Chi Phí Theo BOM” với “Chi Phí Thực Tế (Từ PO)”, theo nhóm NPL, gia công và vận chuyển. Kiểm tra cả “CP NPL (Từ kho)” trong thẻ thực tế. Nếu thấy “—”, kiểm tra quyền xem giá vốn của nhóm.",
            },
        ],
    },

    // ----------------------------------------------------
    // PHÂN HỆ NHÂN SỰ (HR)
    // ----------------------------------------------------
    {
        id: 'hr-overview',
        title: 'Tổng Quan Phân Hệ Nhân Sự, Chấm Công & Tiền Lương (HR)',
        category: 'HR',
        categoryName: 'Nhân Sự & Vận Hành',
        tags: ['HR', 'Chấm công', 'Nghỉ phép', 'Phiếu lương', 'Hồ sơ'],
        summary: 'Toàn bộ quy trình nhân sự: Chấm công định vị GPS/IP, gửi đơn xin nghỉ phép trực tuyến, theo dõi hạn ngạch ngày phép và tra cứu phiếu lương bảo mật.',
        estimatedReadTime: '4 phút',
        updatedAt: '14/09/2026',
        deepLink: {
            label: 'Mở Phân Hệ Nhân Sự',
            path: '/hr'
        },
        steps: [
            {
                title: '1. Chấm công hàng ngày (Attendance)',
                description: 'Nhân viên đăng nhập trên máy tính hoặc điện thoại, nhấn "Chấm công vào ca" / "Chấm công tan ca" kèm xác thực vị trí.',
            },
            {
                title: '2. Quản lý nghỉ phép (Leave Request)',
                description: 'Tạo đơn xin nghỉ (phép năm, ốm đau, việc riêng). Quản lý phòng ban nhận thông báo và duyệt trực tuyến trong 1 chạm.',
            },
            {
                title: '3. Tra cứu phiếu lương cá nhân (Payslip)',
                description: 'Vào tab Phiếu Lương để xem chi tiết lương cơ bản, phụ cấp, thưởng KPI, các khoản khấu trừ bảo hiểm và thực nhận.',
            }
        ]
    },
    ...SALES_ARTICLES,
    ...CORE_ARTICLES,
    ...FINANCE_ARTICLES,
    ...WEBSITE_ARTICLES,
    ...AI_ARTICLES,
];

export const ROLE_FILTERS = [
    { key: 'ALL', label: 'Tất Cả Phân Hệ', icon: 'AppstoreOutlined' },
    { key: 'SALES', label: 'Bán Hàng & CRM', icon: 'ShopOutlined' },
    { key: 'PRODUCTION', label: 'Sản Xuất & MRP', icon: 'ExperimentOutlined' },
    { key: 'DESIGN', label: 'Thiết Kế & In Thêu', icon: 'PrinterOutlined' },
    { key: 'INVENTORY', label: 'Kho Vận & NCC', icon: 'ContainerOutlined' },
    { key: 'FINANCE', label: 'Tài Chính & Thu Chi', icon: 'DollarOutlined' },
    { key: 'HR', label: 'Nhân Sự & Vận Hành', icon: 'TeamOutlined' }
];

export const POPULAR_SEARCH_KEYWORDS = [
    'Hóa đơn EasyInvoice',
    'Xếp sơ đồ 2D Nesting',
    'Duyệt mẫu thiết kế',
    'Tạo đơn hàng mới',
    'Lợi nhuận SO Profit',
    'Chạy tính toán MRP',
    'Chấm công & Nghỉ phép',
    'Bán lẻ POS'
];
