import { PackageKey } from '../../../config/packages.ts';
import type { HelpTopic } from '../types';

export const INDUSTRY_ARTICLES: HelpTopic[] = [
    {
        id: 'IND-001',
        type: 'explanation',
        status: 'approved',
        title: "Playbook ERP4U cho ngành may mặc và đồng phục",
        category: 'SALES',
        categoryName: 'Playbook theo ngành',
        tags: ["May mặc và đồng phục","Playbook ERP4U","Fit/gap"],
        summary: "Phạm vi sử dụng ERP4U cho may mặc và đồng phục, trình tự thiết lập và các năng lực cần xác minh thêm.",
        estimatedReadTime: '5 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.SALES, PackageKey.PRODUCTION, PackageKey.INVENTORY, PackageKey.FINANCE],
        permissions: [
            { module: 'PRODUCT', action: 'view' },
            { module: 'SALES', action: 'view' },
            { module: 'PRODUCTION', action: 'view' },
            { module: 'INVENTORY', action: 'view' },
            { module: 'FINANCE', action: 'view' },
        ],
        audience: ["Kinh doanh","Kế hoạch sản xuất","Thủ kho","Kế toán"],
        verifiedAt: { sha: '730bc11', date: '2026-12-07' },
        evidence: [
            'src/sales/sales.controller.ts:339',
            'src/sales/sales.controller.ts:183',
            'src/finance/finance.controller.ts:87',
            'src/products/products.controller.ts:460',
            'src/products/products.controller.ts:530',
            'frontend/src/pages/FinancePage.tsx:272',
            'src/planning/planning.controller.ts:127',
            'src/planning/planning.controller.ts:133',
            'src/qc/qc.controller.ts:65',
            'src/qc/qc.controller.ts:72',
            'src/inventory/inventory.controller.ts:276',
        ],
        related: ["GS-003","GS-012","COR-005","COR-017","COR-018","COR-021","COR-026","PRD-001","BP-001","BP-003","FIN-021","GLO-009","GLO-015","GLO-012","ROLE-005","ROLE-002","BP-008","BP-009"],
        steps: [
            {
                title: "Hồ sơ và dữ liệu mẫu",
                description: "Công ty Test 01 nhận may đồng phục. Dữ liệu giả gồm Áo Test 01 (AO-TEST-M), Vải Test 01 và Xưởng Test 01.",
            },
            {
                title: "Gói module",
                description: "CORE cho mã hàng và xưởng, SALES cho đơn, PRODUCTION cho định mức và kế hoạch, INVENTORY cho nhập xuất, FINANCE cho thu chi.",
            },
            {
                title: "Trình tự thiết lập",
                description: "Thiết lập hồ sơ (GS-003), kiểm tra gói (GS-012) rồi cấu hình quyền theo nhóm (COR-005). Tạo áo và biến thể (COR-017, COR-018), khai báo xưởng (COR-021), nhập định mức (COR-026).",
            },
            {
                title: "Bản đồ thuật ngữ",
                description: "SKU là mã biến thể cỡ áo (COR-018). BOM là định mức vật tư (PRD-001). PFO là lệnh kế hoạch, QC là kiểm tra chất lượng lô gia công (BP-003).",
            },
            {
                image: '/help/screenshots/IND-001-step-05-vi.png',
                title: "Bản đồ quy trình",
                description: "Kinh doanh chốt báo giá theo BP-001. Sản xuất xem định tuyến theo PRD-031. Người có PRODUCT:update lưu thay đổi định tuyến. Nếu cần gia công, dùng BP-003 để tính nhu cầu, kiểm tra lô và nhập hàng trước khi trở lại BP-001 để xuất và ghi thu.",
            },
            {
                title: "Báo cáo và bảng tra cứu",
                description: "Nhu cầu vật tư theo PFO (BP-003) và báo cáo thu chi theo kỳ (FIN-021).",
            },
            {
                title: "Fit/gap — Chuyển báo giá thành đơn bán",
                description: "native verified (src/sales/sales.controller.ts:312).",
            },
            {
                title: "Fit/gap — Tạo biến thể bằng hậu tố SKU",
                description: "configurable verified (src/products/products.controller.ts:447).",
            },
            {
                title: "Fit/gap — Khai báo BOM theo sản phẩm",
                description: "configurable verified (src/products/products.controller.ts:517).",
            },
            {
                title: "Fit/gap — Tính nhu cầu vật tư theo PFO và BOM",
                description: "native verified (src/planning/planning.controller.ts:127, src/planning/planning.controller.ts:133).",
            },
            {
                title: "Fit/gap — Hoàn tất phiếu QC và ghi lỗi của lô",
                description: "native verified (src/qc/qc.controller.ts:65, src/qc/qc.controller.ts:72).",
            },
            {
                title: "Fit/gap — Lập phiếu giao từ SO và xác nhận xuất kho",
                description: "native verified (src/sales/sales.controller.ts:184, src/inventory/inventory.controller.ts:243).",
            },
            {
                title: "Fit/gap — Báo cáo thu chi theo tháng hoặc năm",
                description: "native verified (src/finance/finance.controller.ts:72, frontend/src/pages/FinancePage.tsx:250).",
            },
            {
                title: "Fit/gap — Tối ưu sơ đồ cắt theo khổ vải",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
        ],
    },
    {
        id: 'IND-002',
        type: 'explanation',
        status: 'approved',
        title: "Playbook ERP4U cho ngành thương mại và phân phối",
        category: 'INVENTORY',
        categoryName: 'Playbook theo ngành',
        tags: ["Thương mại và phân phối","Playbook ERP4U","Fit/gap"],
        summary: "Phạm vi sử dụng ERP4U cho thương mại và phân phối, trình tự thiết lập và các năng lực cần xác minh thêm.",
        estimatedReadTime: '5 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.SALES, PackageKey.INVENTORY, PackageKey.FINANCE],
        permissions: [
            { module: 'PRODUCT', action: 'view' },
            { module: 'SALES', action: 'view' },
            { module: 'PURCHASE', action: 'view' },
            { module: 'INVENTORY', action: 'view' },
            { module: 'FINANCE', action: 'view' },
        ],
        audience: ["Mua hàng","Kinh doanh","Thủ kho","Kế toán"],
        verifiedAt: { sha: '4a4ed4f', date: '2026-12-04' },
        evidence: [
            'src/inventory/inventory.controller.ts:236',
            'src/inventory/inventory.controller.ts:251',
            'src/sales/sales.controller.ts:339',
            'src/sales/sales.controller.ts:183',
            'src/finance/finance.controller.ts:136',
            'src/inventory/inventory.controller.ts:276',
            'src/inventory/inventory.controller.ts:139',
            'src/inventory/inventory.controller.ts:133',
        ],
        related: ["GS-003","GS-012","COR-005","COR-015","COR-016","GS-008","GS-006","BP-001","BP-002","BP-005","BP-006","INV-012","INV-005","FIN-008","GLO-007","GLO-006","GLO-013","ROLE-003","ROLE-002","BP-004"],
        steps: [
            {
                title: "Hồ sơ và dữ liệu mẫu",
                description: "Công ty Test 02 phân phối vật tư. Dữ liệu giả gồm Nhà cung cấp Demo 02, Khách hàng Demo 02 và Phụ kiện Test 02 (PK-TEST-02).",
            },
            {
                title: "Gói module",
                description: "CORE cho danh mục và đối tác, SALES cho đơn bán, INVENTORY cho đơn mua và nhập xuất, FINANCE cho công nợ.",
            },
            {
                title: "Trình tự thiết lập",
                description: "Thiết lập hồ sơ (GS-003), kiểm tra gói (GS-012) rồi cấu hình quyền theo nhóm (COR-005). Khai báo nhà cung cấp và giá (COR-015, COR-016), tạo khách hàng (GS-008), kiểm tra danh mục (GS-006).",
            },
            {
                title: "Bản đồ thuật ngữ",
                description: "PO là đơn mua hàng, phiếu nhập ghi lượng thực nhận (BP-002). SO là đơn bán (BP-001). Phải thu và phải trả là số dư theo chứng từ (FIN-008).",
            },
            {
                image: '/help/screenshots/IND-002-step-05-vi.png',
                title: "Bản đồ quy trình",
                description: "Mua hàng tạo và sửa PO. Kho xác nhận lượng nhận từng đợt. Kế toán xem PO và ghi khoản trả theo quyền tài chính trong BP-002. Dùng BP-001 để xuất theo SO và BP-005/BP-006 để đối chiếu số dư.",
            },
            {
                title: "Báo cáo và bảng tra cứu",
                description: "Tiến độ giao PO (INV-012), tồn theo mã (INV-005) và công nợ hai chiều (FIN-008).",
            },
            {
                title: "Fit/gap — Xác nhận phiếu nhập từng đợt theo PO",
                description: "native verified (src/inventory/inventory.controller.ts:203, src/inventory/inventory.controller.ts:218).",
            },
            {
                title: "Fit/gap — Chuyển báo giá thành đơn bán",
                description: "native verified (src/sales/sales.controller.ts:312).",
            },
            {
                title: "Fit/gap — Lập phiếu giao từ SO và xác nhận xuất kho",
                description: "native verified (src/sales/sales.controller.ts:184, src/inventory/inventory.controller.ts:243).",
            },
            {
                title: "Fit/gap — Tra tồn theo mã và nhật ký giao dịch",
                description: "native verified (src/inventory/inventory.controller.ts:27, src/inventory/inventory.controller.ts:21).",
            },
            {
                title: "Fit/gap — Ghi khoản trả nhà cung cấp theo PO",
                description: "native verified (src/finance/finance.controller.ts:100).",
            },
            {
                title: "Fit/gap — Tối ưu tuyến giao nhiều điểm cho đội xe",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
        ],
    },
    {
        id: 'IND-003',
        type: 'explanation',
        status: 'approved',
        title: "Playbook ERP4U cho ngành sản xuất SME",
        category: 'PRODUCTION',
        categoryName: 'Playbook theo ngành',
        tags: ["Sản xuất SME","Playbook ERP4U","Fit/gap"],
        summary: "Phạm vi sử dụng ERP4U cho sản xuất SME, trình tự thiết lập và các năng lực cần xác minh thêm.",
        estimatedReadTime: '5 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.PRODUCTION, PackageKey.INVENTORY],
        permissions: [
            { module: 'PRODUCT', action: 'view' },
            { module: 'PRODUCTION', action: 'view' },
            { module: 'PURCHASE', action: 'view' },
            { module: 'INVENTORY', action: 'view' },
        ],
        audience: ["Kế hoạch sản xuất","Quản lý xưởng","Thủ kho"],
        verifiedAt: { sha: '4a4ed4f', date: '2026-12-04' },
        evidence: [
            'src/products/products.controller.ts:530',
            'src/products/products.controller.ts:477',
            'src/planning/planning.controller.ts:127',
            'src/planning/planning.controller.ts:133',
            'src/production/production.controller.ts:126',
            'src/production/production.controller.ts:138',
            'src/inventory/inventory.controller.ts:139',
            'src/inventory/inventory.controller.ts:133',
        ],
        related: ["GS-003","GS-012","COR-005","COR-026","PRD-001","PRD-008","BP-003","BP-004","INV-005","GLO-009","GLO-010","GLO-015","ROLE-005","ROLE-004","BP-009"],
        steps: [
            {
                title: "Hồ sơ và dữ liệu mẫu",
                description: "Công ty Test 03 lắp ráp theo lô. Dữ liệu giả gồm Cụm lắp Test 03 (CL-TEST-03), Linh kiện Test 03 và công đoạn Lắp ráp Test.",
            },
            {
                title: "Gói module",
                description: "CORE cho danh mục và cấu hình sản phẩm, PRODUCTION cho PFO và công đoạn, INVENTORY cho tồn và nhập kho.",
            },
            {
                title: "Trình tự thiết lập",
                description: "Thiết lập hồ sơ (GS-003), kiểm tra gói (GS-012) rồi cấu hình quyền theo nhóm (COR-005). Chuẩn bị vật tư và BOM (COR-026), khai báo công đoạn (PRD-008).",
            },
            {
                title: "Bản đồ thuật ngữ",
                description: "BOM là định mức cấu thành (PRD-001). Routing là quy trình công đoạn. Sản xuất xem định tuyến tại Định nghĩa Quy trình (PRD-031). Lưu định tuyến cần PRODUCT:update. MRP tính nhu cầu vật tư theo lệnh (BP-003).",
            },
            {
                image: '/help/screenshots/IND-003-step-05-vi.webp',
                title: "Bản đồ quy trình",
                description: "Dùng BP-003 để chuẩn bị định mức và tính nhu cầu theo PFO. Nếu gia công, áp dụng nhánh QC và nhập hàng. Dùng BP-004 để đối chiếu kiểm đếm với sổ kho.",
            },
            {
                title: "Báo cáo và bảng tra cứu",
                description: "Kết quả nhu cầu vật tư (BP-003), tồn và nhật ký (INV-005).",
            },
            {
                title: "Fit/gap — Khai báo BOM theo sản phẩm",
                description: "configurable verified (src/products/products.controller.ts:517).",
            },
            {
                title: "Fit/gap — Khai báo công đoạn theo sản phẩm",
                description: "configurable verified (src/products/products.controller.ts:464).",
            },
            {
                title: "Fit/gap — Tính nhu cầu vật tư theo PFO và BOM",
                description: "native verified (src/planning/planning.controller.ts:127, src/planning/planning.controller.ts:133).",
            },
            {
                title: "Fit/gap — Xem lệnh công việc theo PFO và cập nhật trạng thái công đoạn",
                description: "native verified (src/production/production.controller.ts:43, src/production/production.controller.ts:55).",
            },
            {
                title: "Fit/gap — Tra tồn theo mã và nhật ký giao dịch",
                description: "native verified (src/inventory/inventory.controller.ts:27, src/inventory/inventory.controller.ts:21).",
            },
            {
                title: "Fit/gap — Lập lịch hữu hạn tự động theo năng lực máy",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
        ],
    },
    {
        id: 'IND-004',
        type: 'explanation',
        status: 'approved',
        title: "Playbook ERP4U cho ngành giáo dục và đào tạo",
        category: 'ALL',
        categoryName: 'Playbook theo ngành',
        tags: ["Giáo dục và đào tạo","Playbook ERP4U","Fit/gap"],
        summary: "Phạm vi sử dụng ERP4U cho giáo dục và đào tạo, trình tự thiết lập và các năng lực cần xác minh thêm.",
        estimatedReadTime: '5 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.PROJECTS, PackageKey.FINANCE, PackageKey.SALES],
        permissions: [
            { module: 'PROJECTS', action: 'view' },
            { module: 'FINANCE', action: 'view' },
            { module: 'SALES', action: 'view' },
        ],
        audience: ["Điều phối nội bộ","Kế toán"],
        verifiedAt: { sha: '730bc11', date: '2026-12-07' },
        evidence: [
            'src/projects/projects.controller.ts:52',
            'src/projects/projects.controller.ts:90',
            'src/finance/finance.controller.ts:31',
            'src/finance/finance.controller.ts:87',
            'frontend/src/pages/FinancePage.tsx:277',
        ],
        related: ["GS-003","GS-012","COR-005","PJT-001","PJT-004","FIN-001","BP-005","FIN-021","GLO-003","GLO-013","ROLE-008","ROLE-006","BP-013"],
        steps: [
            {
                title: "Hồ sơ và dữ liệu mẫu",
                description: "Cơ sở giả lập Công ty Test 04 chuẩn bị tài liệu nội bộ. Dữ liệu giả gồm Dự án Chuẩn bị tài liệu Test 04 và Mốc Rà soát Test 04.",
            },
            {
                title: "Gói module",
                description: "CORE cho tài khoản, PROJECTS cho dự án nội bộ, FINANCE cho thu chi vận hành. SALES chỉ dùng nếu cơ sở có SO thương mại để đối chiếu theo BP-005.",
            },
            {
                title: "Trình tự thiết lập",
                description: "Thiết lập hồ sơ (GS-003), kiểm tra gói (GS-012) rồi cấu hình quyền theo nhóm (COR-005). Tạo dự án chung (PJT-001), thêm mốc (PJT-004) và thiết lập danh mục thu chi vận hành (FIN-001).",
            },
            {
                title: "Bản đồ thuật ngữ",
                description: "Dự án chung là hồ sơ công việc nội bộ (PJT-001). Mốc là điểm theo dõi trong dự án (PJT-004). Danh mục thu chi phân loại giao dịch vận hành (FIN-001).",
            },
            {
                image: '/help/screenshots/IND-004-step-05-vi.webp',
                title: "Bản đồ quy trình",
                description: "Tạo dự án, thêm mốc và theo dõi công việc nội bộ. Chỉ áp dụng BP-005 cho công nợ của SO thương mại và khoản thực thu tương ứng.",
            },
            {
                title: "Báo cáo và bảng tra cứu",
                description: "Báo cáo thu chi vận hành theo kỳ (FIN-021).",
            },
            {
                title: "Fit/gap — Tạo dự án chung và khai báo mốc",
                description: "configurable verified (src/projects/projects.controller.ts:52, src/projects/projects.controller.ts:90).",
            },
            {
                title: "Fit/gap — Phân loại thu chi bằng danh mục",
                description: "configurable verified (src/finance/finance.controller.ts:21).",
            },
            {
                title: "Fit/gap — Báo cáo thu chi theo tháng hoặc năm",
                description: "native verified (src/finance/finance.controller.ts:72, frontend/src/pages/FinancePage.tsx:250).",
            },
            {
                title: "Fit/gap — Hệ thống thông tin học viên (SIS)",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
            {
                title: "Fit/gap — Hệ thống quản lý học tập (LMS)",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
            {
                title: "Fit/gap — Ghi danh khóa học",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
            {
                title: "Fit/gap — Nghiệp vụ học phí",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
        ],
    },
    {
        id: 'IND-005',
        type: 'explanation',
        status: 'approved',
        title: "Playbook ERP4U cho ngành dịch vụ chuyên nghiệp",
        category: 'ALL',
        categoryName: 'Playbook theo ngành',
        tags: ["Dịch vụ chuyên nghiệp","Playbook ERP4U","Fit/gap"],
        summary: "Phạm vi sử dụng ERP4U cho dịch vụ chuyên nghiệp, trình tự thiết lập và các năng lực cần xác minh thêm.",
        estimatedReadTime: '5 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.SALES, PackageKey.PROJECTS, PackageKey.FINANCE],
        permissions: [
            { module: 'SALES', action: 'view' },
            { module: 'PROJECTS', action: 'view' },
            { module: 'FINANCE', action: 'view' },
        ],
        audience: ["Kinh doanh dịch vụ","Quản lý dự án","Kế toán"],
        verifiedAt: { sha: '730bc11', date: '2026-12-07' },
        evidence: [
            'src/sales/sales.controller.ts:339',
            'src/finance/finance.controller.ts:87',
            'frontend/src/pages/FinancePage.tsx:277',
            'src/projects/projects.controller.ts:52',
            'src/projects/projects.controller.ts:90',
            'src/projects/projects.controller.ts:82',
            'frontend/src/pages/ProjectDetailPage.tsx:68',
        ],
        related: ["GS-003","GS-012","COR-005","GS-008","PJT-001","PJT-004","COR-027","BP-001","BP-005","FIN-021","GLO-006","GLO-013","ROLE-008","ROLE-006","BP-013"],
        steps: [
            {
                title: "Hồ sơ và dữ liệu mẫu",
                description: "Công ty Test 05 cung cấp dịch vụ kiểm kê. Dữ liệu giả gồm Khách hàng Demo 05, Dự án Test 05 và Mốc Bàn giao Test 05.",
            },
            {
                title: "Gói module",
                description: "CORE cho hồ sơ khách và công việc, SALES cho báo giá và SO, PROJECTS cho dự án và mốc, FINANCE cho khoản phải thu và thu chi.",
            },
            {
                title: "Trình tự thiết lập",
                description: "Thiết lập hồ sơ (GS-003), kiểm tra gói (GS-012) rồi cấu hình quyền theo nhóm (COR-005). Tạo khách (GS-008), thiết lập dự án và mốc (PJT-001, PJT-004), thử ghi giờ trên một công việc (COR-027).",
            },
            {
                title: "Bản đồ thuật ngữ",
                description: "SO là đơn bán tham chiếu khi ghi thu (BP-005). Mốc là điểm theo dõi trong dự án (PJT-004). Thời gian làm được ghi trên công việc (COR-027).",
            },
            {
                image: '/help/screenshots/IND-005-step-05-vi.png',
                title: "Bản đồ quy trình",
                description: "Chốt báo giá theo đoạn đầu BP-001. Theo dõi công việc và mốc trong dự án, rồi áp dụng BP-005 cho khoản phải thu của SO.",
            },
            {
                title: "Báo cáo và bảng tra cứu",
                description: "Tổng hợp chi phí trong chi tiết dự án và báo cáo thu chi theo kỳ (FIN-021).",
            },
            {
                title: "Fit/gap — Chuyển báo giá thành đơn bán",
                description: "native verified (src/sales/sales.controller.ts:312).",
            },
            {
                title: "Fit/gap — Tạo dự án chung và khai báo mốc",
                description: "configurable verified (src/projects/projects.controller.ts:52, src/projects/projects.controller.ts:90).",
            },
            {
                title: "Fit/gap — Đọc tổng hợp chi phí dự án",
                description: "native verified (src/projects/projects.controller.ts:82, frontend/src/pages/ProjectDetailPage.tsx:68).",
            },
            {
                title: "Fit/gap — Báo cáo thu chi theo tháng hoặc năm",
                description: "native verified (src/finance/finance.controller.ts:72, frontend/src/pages/FinancePage.tsx:250).",
            },
            {
                title: "Fit/gap — Tự lập chứng từ tính phí theo giờ từ bộ đếm thời gian công việc",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
        ],
    },
    {
        id: 'IND-006',
        type: 'explanation',
        status: 'approved',
        title: "Playbook ERP4U cho ngành bán lẻ",
        category: 'SALES',
        categoryName: 'Playbook theo ngành',
        tags: ["Bán lẻ","Playbook ERP4U","Fit/gap"],
        summary: "Phạm vi sử dụng ERP4U cho bán lẻ, trình tự thiết lập và các năng lực cần xác minh thêm.",
        estimatedReadTime: '5 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.SALES, PackageKey.INVENTORY, PackageKey.FINANCE],
        permissions: [
            { module: 'PRODUCT', action: 'view' },
            { module: 'SALES', action: 'view' },
            { module: 'INVENTORY', action: 'view' },
            { module: 'FINANCE', action: 'view' },
        ],
        audience: ["Thu ngân","Quản lý cửa hàng","Thủ kho"],
        verifiedAt: { sha: '730bc11', date: '2026-12-07' },
        evidence: [
            'frontend/src/pages/PosPage.tsx:197',
            'src/sales/sales.controller.ts:30',
            'src/finance/finance.controller.ts:87',
            'frontend/src/pages/FinancePage.tsx:277',
            'src/inventory/inventory.controller.ts:139',
            'src/inventory/inventory.controller.ts:133',
            'src/inventory/inventory.controller.ts:144',
        ],
        related: ["GS-003","GS-012","COR-005","GS-006","COR-017","INV-005","SAL-016","BP-004","FIN-021","GLO-004","GLO-011","ROLE-002","ROLE-004","BP-002"],
        steps: [
            {
                title: "Hồ sơ và dữ liệu mẫu",
                description: "Cửa hàng giả lập Công ty Test 06 bán tại quầy. Dữ liệu giả gồm Sổ Test 06 (ST-TEST-06) và Khách hàng Demo 06.",
            },
            {
                title: "Gói module",
                description: "CORE cho danh mục, SALES cho POS, INVENTORY cho tồn và điều chỉnh, FINANCE cho thu chi.",
            },
            {
                title: "Trình tự thiết lập",
                description: "Thiết lập hồ sơ (GS-003), kiểm tra gói (GS-012) rồi cấu hình quyền theo nhóm (COR-005). Tạo danh mục và sản phẩm (GS-006, COR-017), đối chiếu số tồn (INV-005) trước khi thử POS.",
            },
            {
                title: "Bản đồ thuật ngữ",
                description: "POS là màn hình bán tại quầy (SAL-016). SKU là mã tra hàng (COR-017). Chênh lệch tồn là sai khác giữa kiểm đếm và sổ kho (BP-004).",
            },
            {
                image: '/help/screenshots/IND-006-step-05-vi.png',
                title: "Bản đồ quy trình",
                description: "Chọn hàng, kiểm tra tổng tiền và thanh toán. POS chỉ bán lượng tồn chưa được giữ cho đơn khác. Khi có thông báo thiếu hàng, kiểm tra tồn khả dụng và giảm số lượng trên giỏ theo lượng còn bán được. Khi có chênh lệch tồn, đối chiếu theo BP-004.",
            },
            {
                title: "Báo cáo và bảng tra cứu",
                description: "Tồn theo SKU và nhật ký (INV-005), báo cáo thu chi theo kỳ (FIN-021).",
            },
            {
                title: "Fit/gap — Thanh toán đơn tại POS",
                description: "native verified (frontend/src/pages/PosPage.tsx:156, src/sales/sales.controller.ts:36).",
            },
            {
                title: "Fit/gap — Tra tồn theo mã và nhật ký giao dịch",
                description: "native verified (src/inventory/inventory.controller.ts:27, src/inventory/inventory.controller.ts:21).",
            },
            {
                title: "Fit/gap — Điều chỉnh tăng giảm tồn kho",
                description: "native verified (src/inventory/inventory.controller.ts:32).",
            },
            {
                title: "Fit/gap — Báo cáo thu chi theo tháng hoặc năm",
                description: "native verified (src/finance/finance.controller.ts:72, frontend/src/pages/FinancePage.tsx:250).",
            },
            {
                title: "Fit/gap — Bán tại POS khi mất mạng và đồng bộ lại giao dịch",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
        ],
    },
    {
        id: 'IND-007',
        type: 'explanation',
        status: 'approved',
        title: "Playbook ERP4U cho ngành thương mại điện tử",
        category: 'SALES',
        categoryName: 'Playbook theo ngành',
        tags: ["Thương mại điện tử","Playbook ERP4U","Fit/gap"],
        summary: "Phạm vi sử dụng ERP4U cho thương mại điện tử, trình tự thiết lập và các năng lực cần xác minh thêm.",
        estimatedReadTime: '5 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.WEBSITE, PackageKey.SALES, PackageKey.INVENTORY, PackageKey.FINANCE],
        permissions: [
            { module: 'PRODUCT', action: 'view' },
            { module: 'SALES', action: 'view' },
            { module: 'INVENTORY', action: 'view' },
            { module: 'FINANCE', action: 'view' },
        ],
        audience: ["Vận hành danh mục","Xử lý đơn","Thủ kho"],
        verifiedAt: { sha: '730bc11', date: '2026-12-07' },
        evidence: [
            'frontend/src/pages/WebsiteProductsPage.tsx:63',
            'src/products/products.controller.ts:426',
            'src/sales/sales.controller.ts:183',
            'src/finance/finance.controller.ts:87',
            'frontend/src/pages/FinancePage.tsx:277',
            'src/inventory/inventory.controller.ts:276',
            'src/inventory/inventory.controller.ts:139',
            'src/inventory/inventory.controller.ts:133',
        ],
        related: ["GS-003","GS-012","COR-005","COR-017","WEB-008","SAL-006","INV-005","INV-025","BP-001","FIN-021","GLO-004","GLO-006","GLO-011","ROLE-002","ROLE-004","BP-015"],
        steps: [
            {
                title: "Hồ sơ và dữ liệu mẫu",
                description: "Cửa hàng trực tuyến giả lập Công ty Test 07 bán Bình Test 07 (BINH-TEST-07) cho Khách hàng Demo 07.",
            },
            {
                title: "Gói module",
                description: "CORE cho SKU, WEBSITE cho cấu hình hiển thị trong ERP, SALES và INVENTORY cho đơn và giao hàng, FINANCE cho đối chiếu khoản thu. Mặt tiền công khai cần đối chiếu với dịch vụ Cloud tương ứng.",
            },
            {
                title: "Trình tự thiết lập",
                description: "Thiết lập hồ sơ (GS-003), kiểm tra gói (GS-012) rồi cấu hình quyền theo nhóm (COR-005). Tạo sản phẩm (COR-017), thiết lập hiển thị (WEB-008), đối chiếu tồn theo SKU (INV-005).",
            },
            {
                title: "Bản đồ thuật ngữ",
                description: "SKU là mã đối chiếu sản phẩm (COR-017). SO là đơn bán xử lý trong ERP (SAL-006). Phiếu giao và mã vận đơn dùng để tra giao nhận (INV-025).",
            },
            {
                image: '/help/screenshots/IND-007-step-05-vi.png',
                title: "Bản đồ quy trình",
                description: "Với SO đã có trong ERP, áp dụng nhánh lập phiếu, xuất hàng và thu tiền của BP-001. Tra trạng thái giao và mã vận đơn theo INV-025.",
            },
            {
                title: "Báo cáo và bảng tra cứu",
                description: "Tồn theo mã (INV-005), danh sách phiếu giao (INV-025) và báo cáo thu chi (FIN-021).",
            },
            {
                title: "Fit/gap — Bật hoặc tắt cờ hiển thị sản phẩm từ màn hình ERP",
                description: "configurable verified (frontend/src/pages/WebsiteProductsPage.tsx:51, src/products/products.controller.ts:425).",
            },
            {
                title: "Fit/gap — Lập phiếu giao từ SO và xác nhận xuất kho",
                description: "native verified (src/sales/sales.controller.ts:184, src/inventory/inventory.controller.ts:243).",
            },
            {
                title: "Fit/gap — Tra tồn theo mã và nhật ký giao dịch",
                description: "native verified (src/inventory/inventory.controller.ts:27, src/inventory/inventory.controller.ts:21).",
            },
            {
                title: "Fit/gap — Báo cáo thu chi theo tháng hoặc năm",
                description: "native verified (src/finance/finance.controller.ts:72, frontend/src/pages/FinancePage.tsx:250).",
            },
            {
                title: "Fit/gap — Checkout công khai và đối soát cổng thanh toán từ đầu đến cuối trong Core",
                description: "unknown. Chưa đủ bằng chứng trong mã nguồn Core.",
            },
            {
                title: "Fit/gap — Kết nối và đồng bộ hai chiều với một sàn ngoài chưa có bộ kết nối",
                description: "customization required. Cần xây dựng tích hợp riêng cho sàn được chọn.",
            },
        ],
    },
];
