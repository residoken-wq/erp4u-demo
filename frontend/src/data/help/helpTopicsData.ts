import type { HelpTopic } from './types';
import { PackageKey } from '../../config/packages.ts';
import { CORE_ARTICLES } from './articles/core.ts';
import { PROCESS_ARTICLES } from './articles/processes.ts';
import { FAQ_ARTICLES } from './articles/faq.ts';

export const HELP_TOPICS: HelpTopic[] = [
    ...PROCESS_ARTICLES,
    ...FAQ_ARTICLES,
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
        verifiedAt: { sha: 'c04cac5', date: '2026-11-30' },
        evidence: [
            'docs/knowledge-hub/DECISIONS.md:23',
            'frontend/src/config/packages.ts:49',
            'frontend/src/config/packages.ts:66',
            'frontend/src/config/packages.ts:73',
            'frontend/src/config/packages.ts:76',
            'frontend/src/config/packages.ts:79',
            'frontend/src/App.tsx:157',
            'frontend/src/App.tsx:330',
            'frontend/src/App.tsx:342',
            'frontend/src/App.tsx:357',
            'frontend/src/App.tsx:360',
            'frontend/src/App.tsx:398',
            'frontend/src/App.tsx:646',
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
                description: 'Bắt đầu với “Tạo đơn hàng bán” hoặc “Thêm nguyên phụ liệu vào BOM sản phẩm”. Việc mở hướng dẫn và xem menu không tạo chứng từ.',
            },
        ],
    },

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
        id: 'mrp-nesting',
        title: 'Công Cụ Xếp Sơ Đồ Cắt 2D Nesting (Fabric Pattern Packing)',
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ['Nesting', 'Xếp sơ đồ', 'Cắt vải', 'Định mức', 'Mới'],
        summary: 'Hướng dẫn sử dụng công cụ Canvas 2D tương tác để bố trí các chi tiết rập lên khổ vải, tối ưu hóa định mức tiêu hao nguyên vật liệu và xuất ảnh sơ đồ kỹ thuật cho xưởng cắt.',
        estimatedReadTime: '6 phút',
        updatedAt: '14/09/2026',
        isNew: true,
        isFeatured: true,
        deepLink: {
            label: 'Xem trong Lập Kế Hoạch',
            path: '/planning'
        },
        steps: [
            {
                title: 'Bước 1: Khởi động công cụ Nesting',
                description: 'Từ màn hình Lập Kế Hoạch Sản Xuất (Planning), tại bảng phân tích chi tiết bán thành phẩm, nhấn nút "Xếp Sơ Đồ 2D" ở thanh công cụ phía trên.',
            },
            {
                title: 'Bước 2: Thiết lập Thông số Khổ vải',
                description: 'Nhập chiều rộng khổ vải thực tế (ví dụ: 160 cm, trừ biên an toàn 2 cm còn 158 cm). Nhập khoảng cách an toàn giữa các chi tiết (Gap spacing: thường là 0.5 - 1 cm).',
                tip: 'Trừ biên an toàn đúng giúp tránh tình trạng mép vải xơ làm hỏng chi tiết thành phẩm.'
            },
            {
                title: 'Bước 3: Tự động xếp tối ưu (Auto Nesting)',
                description: 'Bấm nút "Chạy Xếp Tự Động". Thuật toán hình học sẽ tính toán và sắp xếp sơ bộ các mảnh chi tiết rập vào diện tích vải nhỏ nhất.',
            },
            {
                title: 'Bước 4: Tinh chỉnh thủ công trực quan trên Canvas',
                description: 'Nhấp chọn từng chi tiết trên Canvas: Kéo chuột để di chuyển đến vị trí mong muốn; dùng nút Xoay 90° hoặc 180° để lồng ghép các đường cong rập khít vào nhau.',
                warning: 'Đối với vải có tuyết hoặc họa tiết một chiều, không được xoay chi tiết ngược hướng canh sợi.'
            },
            {
                title: 'Bước 5: Kiểm tra Hiệu suất & Xuất file',
                description: 'Quan sát thanh thống kê: % Diện tích hữu dụng (Efficiency) và Độ dài sơ đồ (Length m). Sau khi đạt định mức tốt nhất, nhấn "Xuất Ảnh Sơ Đồ" để lưu file PNG độ nét cao đính kèm PO cắt.',
            }
        ]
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
        id: 'qc-guide',
        title: 'Phân Hệ Kiểm Tra Chất Lượng (Quality Control - QC)',
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ['QC', 'Kiểm tra', 'Chất lượng', 'Lỗi', 'Đạt chuẩn', 'Mới'],
        summary: 'Quy trình kiểm định chất lượng 3 lớp: Kiểm tra NPL đầu vào (IQC), Kiểm tra công đoạn sản xuất (PQC) và Kiểm tra đóng gói xuất xưởng (OQC).',
        estimatedReadTime: '5 phút',
        updatedAt: '14/09/2026',
        isNew: true,
        deepLink: {
            label: 'Mở Phân Hệ QC',
            path: '/qc'
        },
        steps: [
            {
                title: 'Bước 1: Tạo Phiếu Kiểm Định QC',
                description: 'Tại menu Sản xuất -> Kiểm Tra Chất Lượng (/qc), bấm "Tạo Phiếu Kiểm Tra". Chọn loại kiểm định: Đầu vào NPL, Sau in/thêu, Sau may hoặc Thành phẩm xuất xưởng.',
            },
            {
                title: 'Bước 2: Lấy mẫu & Nhập kết quả',
                description: 'Áp dụng quy chuẩn lấy mẫu AQL hoặc kiểm 100%. Nhập: Số lượng lấy mẫu, Số lượng đạt (Pass), Số lượng lỗi (Defect).',
            },
            {
                title: 'Bước 3: Phân loại Lỗi & Chụp ảnh minh chứng',
                description: 'Chọn danh mục lỗi (Lỗi đường may, Lỗi màu sắc, Lỗi quy cách kích thước). Upload ảnh chụp vị trí lỗi để đối chất với xưởng gia công.',
            },
            {
                title: 'Bước 4: Kết luận & Phê duyệt',
                description: 'Đánh giá kết luận: Chấp nhận toàn bộ (Accept), Chấp nhận có điều kiện, hoặc Từ chối trả hàng (Reject). Lô hàng chỉ được phép nhập kho thành phẩm khi đạt kết luận QC.',
            }
        ]
    },

    // ----------------------------------------------------
    // PHÂN HỆ BÁN HÀNG & HÓA ĐƠN
    // ----------------------------------------------------
    {
        id: 'sales-easyinvoice',
        title: 'Xuất Hóa Đơn Điện Tử VAT Tự Động (Tích Hợp EasyInvoice)',
        category: 'SALES',
        categoryName: 'Bán Hàng & Kế Toán',
        tags: ['EasyInvoice', 'Hóa đơn đỏ', 'VAT', 'Thuế', 'Tự động'],
        summary: 'Quy trình 5 bước đồng bộ đơn hàng ERP4U sang cổng phần mềm EasyInvoice, tự động tính thuế suất 8%/10%, xem trước bản nháp và phát hành ký số.',
        estimatedReadTime: '5 phút',
        updatedAt: '14/09/2026',
        isFeatured: true,
        deepLink: {
            label: 'Xem Danh Sách Đơn Hàng',
            path: '/orders'
        },
        steps: [
            {
                title: 'Bước 1: Kiểm tra thông tin pháp nhân đơn vị mua',
                description: 'Tại SO Detail (Tab Hợp đồng & Hóa đơn), kiểm tra các trường "Tên đơn vị (Xuất HĐ)", "MST", "Địa chỉ". Hệ thống tự động ưu tiên lấy tên công ty pháp nhân thay vì tên người liên hệ.',
                tip: 'Nút kiểm tra MST nhanh sẽ tra cứu dữ liệu từ cổng thông tin Tổng cục Thuế để xác thực doanh nghiệp còn hoạt động.'
            },
            {
                title: 'Bước 2: Tạo Hóa đơn nháp (Draft)',
                description: 'Nhấn nút "Tạo Hóa Đơn Nháp". Hệ thống gọi API truyền toàn bộ dòng sản phẩm, đơn giá thỏa thuận và thuế suất sang EasyInvoice dưới dạng hóa đơn chờ phát hành.',
            },
            {
                title: 'Bước 3: Tải/Xem trước Hóa đơn PDF',
                description: 'Sau khi tạo nháp thành công, hệ thống hiển thị nút "Xem Hóa Đơn". Bạn có thể tải file PDF nháp gửi khách hàng kiểm tra tên hàng, số lượng và tổng tiền trước khi ký số.',
            },
            {
                title: 'Bước 4: Ký số và Phát hành chính thức',
                description: 'Kế toán đăng nhập vào Portal EasyInvoice (bằng USB Token hoặc HSM) để thực hiện thao tác Ký số và cấp Số hóa đơn chính thức.',
                warning: 'Đảm bảo USB Token chữ ký số còn hạn sử dụng và đã cắm vào máy tính kế toán.'
            },
            {
                title: 'Bước 5: Cập nhật Trạng thái trên ERP',
                description: 'Trạng thái hóa đơn (Đã phát hành / Đã gửi khách) tự động cập nhật về ERP4U. Có thể bấm "Gửi Email" để gửi hóa đơn điện tử chính thức kèm mã tra cứu cho khách hàng.',
            }
        ]
    },
    {
        id: 'sales-order-detail-full-guide',
        title: 'Cẩm Nang Chi Tiết Đơn Hàng (SO Detail): Toàn Bộ 9 Tab & Chức Năng Nút Thao Tác',
        category: 'SALES',
        categoryName: 'Bán Hàng & CRM',
        tags: ['SO Detail', 'Chi tiết đơn hàng', '9 Tab', 'Thao tác', 'Báo giá', 'Nút bấm', 'Mới'],
        summary: 'Hướng dẫn toàn diện về cấu trúc giao diện Chi Tiết Đơn Hàng (SO Detail): Chức năng chuyên sâu của 9 Tab nghiệp vụ (Thông tin SP, Hợp đồng & Hóa đơn, Thanh toán, Giao hàng, Trao đổi, Checklist, Mẫu SX, Lịch sử báo giá, Lịch sử hoạt động) và ý nghĩa từng nút hành động.',
        estimatedReadTime: '8 phút',
        updatedAt: '17/09/2026',
        isNew: true,
        isFeatured: true,
        deepLink: {
            label: 'Xem Danh Sách Đơn Hàng',
            path: '/orders'
        },
        steps: [
            {
                title: '1. Vòng Đời Trạng Thái Đơn Hàng (Order Lifecycle)',
                description: 'Đơn hàng trải qua các trạng thái: Báo giá (QUOTATION) -> Xác nhận đơn (SO_PENDING) -> Đã đặt cọc (DEPOSITED) -> Đã duyệt mẫu SX (SAMPLE_APPROVED) -> Đang sản xuất (IN_PRODUCTION) -> Giao 1 phần (PARTIAL_DELIVERY) -> Đã giao hàng (DELIVERED) -> Hoàn tất (COMPLETED). Nếu có sự cố, đơn có thể chuyển sang Đã hủy (CANCELLED).',
                tip: 'Trạng thái đơn hàng sẽ quyết định những thao tác nào được phép thực hiện (ví dụ: chỉ đơn SO_PENDING mới được xóa; đơn đã hoàn tất không thể hủy).'
            },
            {
                title: '2. Tab 1: 1. Thông tin & Sản phẩm',
                description: 'Quản lý thông tin chung: Khách hàng, Ngày đặt, Ngày giao dự kiến, Nhân sự phụ trách (assigned_to), Công tắc "Lấy hóa đơn VAT", Checkbox "Đã duyệt mẫu SX". Nhập Ghi chú nội bộ hiển thị trên Portal và Chọn mẫu Điều khoản & Quy định báo giá. Bảng sản phẩm hỗ trợ: gõ SKU tìm kiếm, tùy biến đơn giá bán sỉ/lẻ, chỉnh sửa ô Mô tả VAT riêng, tải ảnh mẫu thực tế và tính năng "Copy từ Báo giá / Đơn cũ". Phía dưới tự động tính: Tổng tiền hàng, Giảm giá (% hoặc VNĐ), Thuế VAT, Phí ship, và Yêu cầu đặt cọc.',
                tip: 'Sử dụng nút "Copy từ Báo giá cũ" ở đầu bảng sản phẩm giúp nhân viên sale tái sử dụng đơn giá và quy cách sản phẩm cực kỳ nhanh chóng.'
            },
            {
                title: '3. Tab 2: 2. Hợp đồng & Hóa đơn',
                description: 'Phân hệ pháp lý và hóa đơn: Cung cấp nút "Đồng bộ pháp nhân từ KH" để tự động điền Tên đơn vị, MST, Địa chỉ xuất hóa đơn. Tích hợp nút "Tra cứu MST" kiểm tra trực tiếp trạng thái doanh nghiệp từ cơ quan thuế. Nút "Tạo / Chỉnh Sửa Hợp Đồng" mở trình soạn thảo hợp đồng kinh tế theo mẫu có sẵn, hỗ trợ "In Hợp Đồng" và "Tải PDF HĐ". Phía dưới là phân hệ tích hợp EasyInvoice hỗ trợ tạo Hóa đơn nháp nhiều đợt, Đồng bộ trạng thái ký số, Xem/Tải PDF hóa đơn và Gửi email hóa đơn cho khách.',
                warning: 'Cần kiểm tra chính xác MST trước khi nhấn "Tạo Hóa Đơn Nháp" để tránh sai sót dữ liệu thuế.'
            },
            {
                title: '4. Tab 3: 3. Thanh toán & In Mẫu Đề Nghị Thanh Toán (DNTT)',
                description: 'Theo dõi tài chính đơn hàng: Thanh số liệu thống kê thời gian thực gồm Tổng tiền, Đã thanh toán, Còn lại. Bảng lịch sử thanh toán ghi nhận các đợt [ĐẶT CỌC], [THANH TOÁN], [TẤT TOÁN] (hỗ trợ tạo đợt nháp DRAFT hoặc ghi nhận COMPLETED, tự động xử lý tiền dư sang Credit khách hàng hoặc Hoàn tiền). Nút "Xem QR" tạo mã VietQR động theo số tiền từng đợt kèm STK công ty. Tải lên và lưu chứng từ chuyển khoản (ủy nhiệm chi). ĐẶC BIỆT: Chức năng "In ĐNTT" và "DNTT PDF" cho phép xuất Giấy Đề Nghị Thanh Toán với 2 mẫu chuyên nghiệp: Mẫu 1 (PDF có mộc tròn đỏ và chữ ký giám đốc) và Mẫu 2 (In DNTT để ký sống).',
                tip: 'Bạn có thể in Giấy đề nghị thanh toán ngay trong Modal tạo đợt thanh toán bằng nút "In Mẫu ĐNTT" hoặc in từ từng dòng trong bảng lịch sử.'
            },
            {
                title: '5. Tab 4: 4. Giao hàng & Logistics',
                description: 'Quản lý giao nhận hàng hóa: Lấy danh sách địa chỉ/chi nhánh giao hàng từ hồ sơ khách hàng. Quản lý việc lập các đợt giao hàng từng phần (Partial Deliveries), tạo phiếu giao hàng / phiếu xuất kho (Delivery Note). Hỗ trợ liên kết đẩy đơn hãng vận chuyển (GHTK), in trực tiếp nhãn bưu gửi PDF và theo dõi hành trình đơn giao hàng thời gian thực.',
            },
            {
                title: '6. Tab 5 & Tab 6: 5. Trao đổi & 6. Checklist',
                description: 'Tab Trao đổi: Kênh chat nội bộ gắn liền với từng đơn hàng, hỗ trợ gắn thẻ @nhân_sự để thông báo, đính kèm ảnh và tài liệu trao đổi giữa Sales, Kế toán và Xưởng sản xuất. Tab Checklist: Danh sách các mốc kiểm soát quy trình chuẩn (Checklist SOP) từ tiếp nhận đơn, chuẩn bị NPL, tiến độ may/in đến đóng gói và đối soát công nợ.',
            },
            {
                title: '7. Tab 7, Tab 8 & Tab 9: 7. Mẫu SX, 8. Lịch sử Báo giá & 9. Lịch sử hoạt động',
                description: 'Tab Mẫu SX: Quản lý hồ sơ ảnh mẫu thực tế, market in/thêu, thực hiện xác nhận "Đã duyệt mẫu sản xuất" trước khi chuyển xưởng chạy số lượng lớn. Tab Lịch sử Báo giá: Lưu trữ các phiên bản báo giá (v1, v2, v3...) giúp sales dễ dàng đối chiếu khi khách yêu cầu thay đổi số lượng hoặc cấu hình sản phẩm. Tab Lịch sử hoạt động: Nhật ký kiểm toán (Audit Trail) ghi nhận chi tiết thời gian và nhân viên đã thực hiện chỉnh sửa dữ liệu, đổi trạng thái hoặc thu tiền trên đơn.',
            },
            {
                title: '8. Chi Tiết Chức Năng Từng Nút Thao Tác (Action Buttons)',
                description: 'Hệ thống các nút thao tác tại thanh tiêu đề và thanh công cụ phía dưới Drawer SO Detail: \n• "Lưu Thông Tin": Lưu toàn bộ các thay đổi về sản phẩm, đơn giá, địa chỉ giao hàng và điều khoản.\n• "Tạo Version Mới" (Báo giá): Nhân bản báo giá thành phiên bản tiếp theo (v2, v3...) mà không làm mất lịch sử cũ.\n• "Xóa Báo Giá / Xóa Đơn Hàng": Xóa đơn khi đơn còn ở trạng thái sơ khởi (SO_PENDING) hoặc báo giá nháp.\n• "Lịch Sử Phiên Bản": Mở cửa sổ so sánh giữa các phiên bản báo giá trước đây.\n• "Copy Báo Giá Cũ": Mở bộ lọc tìm kiếm đơn cũ và sao chép danh mục sản phẩm vào đơn hiện tại.\n• "Gửi ZNS Xác Nhận": Gửi tin nhắn thông báo xác nhận đơn tự động qua Zalo Official Account (ZNS) đến số điện thoại khách hàng.\n• "Hủy Đơn": Mở modal bắt buộc nhập lý do hủy và chuyển trạng thái đơn hàng sang CANCELLED.\n• "Tạo Dự Án": Chuyển giao thông tin đơn hàng sang phân hệ Kế hoạch & Sản xuất để lập tiến độ gia công.\n• "Giữ Kho (Book)": Khóa và giữ trước số lượng nguyên phụ liệu tồn kho dành riêng cho đơn hàng này để tránh bị xuất nhầm cho đơn khác.\n• "Hoàn Tất Đơn Hàng": Xác nhận đóng đơn hàng sau khi đã giao đủ hàng và thu đủ tiền.',
                warning: 'Thao tác "Hủy Đơn" và "Xóa Đơn" cần được thực hiện cẩn trọng vì sẽ ảnh hưởng đến kế hoạch vật tư liên quan.'
            }
        ]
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
        id: 'sales-process',
        type: 'process',
        status: 'review',
        title: 'Từ báo giá đến xuất kho và thu tiền',
        category: 'SALES',
        categoryName: 'Bán hàng',
        tags: ['Bán hàng', 'Quy trình'],
        summary: 'Bán hàng chốt báo giá của Khách hàng Test 01 và bàn giao cùng một mã SO cho kế hoạch, kho và kế toán. Chuẩn bị báo giá, SKU và tồn khả dụng để đối chiếu.',
        estimatedReadTime: '4 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.SALES, PackageKey.PRODUCTION, PackageKey.INVENTORY, PackageKey.FINANCE],
        permissions: [{ module: 'SALES', action: 'view' }, { module: 'SALES', action: 'update' }, { module: 'SALES', action: 'create' }, { module: 'PRODUCTION', action: 'update' }, { module: 'INVENTORY', action: 'create' }, { module: 'FINANCE', action: 'create' }],
        audience: ['Nhân viên bán hàng', 'Nhân viên kế hoạch', 'Nhân viên kho', 'Kế toán'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:605',
            'frontend/src/pages/CrmPage.tsx:381',
            'frontend/src/pages/CrmPage.tsx:383',
            'frontend/src/pages/CrmPage.tsx:872',
            'frontend/src/App.tsx:610',
            'src/sales/sales.controller.ts:301',
            'src/sales/sales.controller.ts:302',
            'src/sales/sales.controller.ts:330',
            'src/sales/sales.service.ts:609',
            'src/sales/sales.service.ts:1232',
            'src/sales/sales.service.ts:1237',
            'frontend/src/App.tsx:630',
            'frontend/src/pages/PlanningPage.tsx:110',
            'frontend/src/components/planning/PfoDetailTabs.tsx:308',
            'frontend/src/components/planning/PfoDetailTabs.tsx:311',
            'frontend/src/components/planning/PfoDetailTabs.tsx:320',
            'src/planning/planning.controller.ts:196',
            'src/planning/planning.controller.ts:197',
            'src/planning/planning.service.ts:526',
            'src/planning/planning.service.ts:553',
            'frontend/src/components/sales/SalesDeliveries.tsx:1770',
            'frontend/src/components/sales/SalesDeliveries.tsx:2192',
            'frontend/src/components/sales/SalesDeliveries.tsx:2603',
            'src/sales/sales.controller.ts:173',
            'src/sales/sales.controller.ts:174',
            'src/sales/sales.service.ts:1551',
            'src/sales/sales.service.ts:1557',
            'src/sales/sales.service.ts:1579',
            'frontend/src/App.tsx:597',
            'frontend/src/pages/InventoryPage.tsx:312',
            'frontend/src/pages/InventoryPage.tsx:313',
            'frontend/src/pages/InventoryPage.tsx:848',
            'frontend/src/pages/InventoryPage.tsx:905',
            'src/inventory/inventory.controller.ts:116',
            'src/inventory/inventory.controller.ts:117',
            'src/inventory/inventory.service.ts:647',
            'src/inventory/inventory.service.ts:648',
            'frontend/src/components/sales/SalesPayments.tsx:65',
            'frontend/src/components/sales/SalesPayments.tsx:96',
            'frontend/src/components/sales/SalesPayments.tsx:325',
            'frontend/src/components/sales/SalesPayments.tsx:491',
            'src/finance/finance.controller.ts:89',
            'src/finance/finance.controller.ts:90',
            'src/finance/finance.service.ts:196',
            'src/finance/finance.service.ts:202',
        ],
        related: ['SAL-006', 'PRD-001', 'BP-004', 'BP-005', 'FAQ-009', 'FAQ-012', 'FAQ-013', 'FAQ-025'],
        deepLink: { label: 'Mở màn hình', path: '/sales' },
        steps: [
            // TODO(KH-014 screenshot): BP-001-step-01-vi.png — /sales, Nhân viên bán hàng
            {
                title: '1. Chốt báo giá',
                description: 'Trong CRM, mở báo giá và xác nhận ở hộp “Xác nhận chốt đơn?” bằng nút “Chốt”. Bán hàng tìm SO đã chuyển ở /orders và đối chiếu dòng hàng theo SAL-006.',
                warning: 'Chỉ chuyển được báo giá ở trạng thái QUOTATION. Đơn đã giao hoặc hoàn thành bị chặn khi hủy.',
            },
            // TODO(KH-014 screenshot): BP-001-step-02-vi.png — /planning, Nhân viên kế hoạch
            {
                title: '2. Duyệt giữ hàng khi có booking',
                description: 'Trong chi tiết PFO gắn với SO, đối chiếu SKU rồi chọn “Duyệt book” ở dòng chờ duyệt. Bàn giao lượng đã giữ cho bán hàng và kho.',
                warning: 'Hệ thống có thể duyệt số lượng nhỏ hơn yêu cầu theo tồn khả dụng. Kiểm tra lượng thực giữ trước khi lập phiếu.',
            },
            // TODO(KH-014 screenshot): BP-001-step-03-vi.png — /orders, Nhân viên bán hàng
            {
                title: '3. Lập phiếu xuất',
                description: 'Mở chi tiết SO và dùng “Tạo Phiếu Xuất Kho”. Kiểm tra SKU và số lượng, lưu phiếu chính thức rồi bàn giao cho kho theo BP-004.',
                warning: 'Nếu gặp lỗi “Không thể xuất kho”, đối chiếu lượng khả dụng theo FAQ-013.',
            },
            // TODO(KH-014 screenshot): BP-001-step-04-vi.png — /inventory, Nhân viên kho
            {
                title: '4. Xác nhận xuất hàng',
                description: 'Tại “Yêu cầu Xuất kho”, đối chiếu hàng thực tế với phiếu, rồi xác nhận ở hộp “Xác nhận đủ hàng và xuất kho?”. Kho kiểm tra thông báo “Đã xác nhận xuất kho” và đối chiếu nhật ký.',
                warning: 'Phiếu phải ở trạng thái chờ xuất. Nếu phiếu đã xử lý, kiểm tra kết quả trước khi thử lại.',
            },
            // TODO(KH-014 screenshot): BP-001-step-05-vi.png — /orders, Kế toán
            {
                title: '5. Ghi nhận tiền đã thu',
                description: 'Trên SO, chọn “Thêm thanh toán” và “Lưu Đã Thu Tiền” khi đã nhận tiền. Đối chiếu lịch sử và số còn phải thu theo BP-005.',
                warning: 'Khoản nháp chưa được tính là đã thu. Thu một phần để lại trạng thái PARTIAL_PAID.',
            },
        ],
    },
    {
        id: 'SAL-006',
        legacyId: 'sales-create',
        type: 'howto',
        status: 'review',
        packages: [PackageKey.SALES],
        permissions: [{ module: 'SALES', action: 'view' }, { module: 'SALES', action: 'create' }],
        audience: ['Nhân viên bán hàng'],
        verifiedAt: { sha: 'c04cac5', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:339',
            'frontend/src/App.tsx:342',
            'frontend/src/App.tsx:350',
            'frontend/src/App.tsx:605',
            'frontend/src/App.tsx:609',
            'frontend/src/pages/SalesPage.tsx:42',
            'frontend/src/pages/SalesPage.tsx:304',
            'frontend/src/pages/SalesPage.tsx:459',
            'frontend/src/pages/SalesPage.tsx:477',
            'frontend/src/pages/SalesPage.tsx:612',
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
            'src/sales/sales.controller.ts:26',
            'src/sales/sales.controller.ts:273',
            'src/sales/sales.service.ts:253',
            'src/sales/sales.service.ts:255',
            'src/sales/sales.service.ts:602',
            'src/sales/sales.service.ts:1235',
            'src/sales/sales.service.ts:1268',
            'src/sales/sales.service.ts:1579',
        ],
        related: ['GS-001', 'sales-pos'],
        title: 'Tạo đơn hàng bán',
        category: 'SALES',
        categoryName: 'Bán Hàng & CRM',
        tags: ['Tạo đơn', 'SO', 'Bán hàng'],
        summary: 'Tạo trực tiếp đơn hàng bán (SO) từ danh sách đơn. Chuẩn bị một khách hàng và sản phẩm có sẵn, ví dụ Khách hàng Test 01 trên môi trường thử.',
        estimatedReadTime: '4 phút',
        updatedAt: '30/11/2026',
        deepLink: {
            label: 'Mở Đơn Hàng (SO)',
            path: '/orders',
        },
        steps: [
            // TODO(KH-014 screenshot): SAL-006-step-01-vi.webp — /orders, nhân viên SALES:view và SALES:create
            {
                title: '1. Mở “Đơn Hàng (SO)” và chọn “Tạo Đơn Mới”',
                description: 'Vào “Bán hàng (CRM)” → “Đơn Hàng (SO)” (/orders). Chọn “Tạo Đơn Mới” trên máy tính hoặc “Tạo” trên màn hình nhỏ.',
                tip: 'Nếu nút không hiện, kiểm tra quyền SALES:create và quyền SALES:view để vào menu.',
            },
            // TODO(KH-014 screenshot): SAL-006-step-02-vi.webp — /orders, nhân viên SALES:view và SALES:create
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
                description: 'Yêu cầu tạo báo giá khởi tạo QUOTATION. Khi chuyển báo giá, chấp nhận đưa về SO_PENDING và từ chối đưa về CANCELLED. Duyệt mẫu có thể đưa SO_PENDING sang SAMPLE_APPROVED. Phiếu giao có trạng thái riêng PENDING_EXPORT khi tạo theo mặc định. Bán tại quầy dùng màn hình “Bán tại quầy” (/sales/pos), xem bài liên quan.',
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
        id: 'sales-pos',
        title: 'Bán Lẻ POS & Quản Lý Cửa Hàng (Point of Sale)',
        category: 'SALES',
        categoryName: 'Bán Hàng & CRM',
        tags: ['POS', 'Bán lẻ', 'Thu ngân', 'Mã vạch', 'In bill'],
        summary: 'Giao diện thu ngân cảm ứng, tìm kiếm nhanh qua Barcode/mã vạch, tự động áp dụng chính sách khuyến mãi và in hóa đơn nhiệt 80mm.',
        estimatedReadTime: '4 phút',
        updatedAt: '14/09/2026',
        isNew: true,
        deepLink: {
            label: 'Mở Màn Hình POS',
            path: '/sales/pos'
        },
        steps: [
            {
                title: 'Bước 1: Khởi động ca bán hàng POS',
                description: 'Mở menu Bán Hàng -> Bán Lẻ (POS) (/sales/pos). Thu ngân kiểm tra số dư đầu ca tiền mặt trong két.',
            },
            {
                title: 'Bước 2: Quét mã vạch hoặc chọn sản phẩm',
                description: 'Dùng máy quét Barcode quét mã sản phẩm hoặc tìm nhanh theo tên trên màn hình cảm ứng.',
            },
            {
                title: 'Bước 3: Áp dụng khuyến mãi & Thanh toán',
                description: 'Hệ thống tự nhận diện các chương trình giảm giá đang chạy. Chọn hình thức: Tiền mặt, Chuyển khoản VietQR động hoặc Thẻ.',
            },
            {
                title: 'Bước 4: In hóa đơn & Trừ kho tự động',
                description: 'Hệ thống tự động kích hoạt máy in bill nhiệt 80mm và lập tức giảm tồn kho khả dụng tại cửa hàng.',
            }
        ]
    },

    // ----------------------------------------------------
    // PHÂN HỆ TÀI CHÍNH & KẾ TOÁN
    // ----------------------------------------------------
    {
        id: 'finance-so-profit',
        title: 'Tính Toán Lợi Nhuận Đơn Hàng (SO Profit) & Chi Phí Thực Tế',
        category: 'FINANCE',
        categoryName: 'Tài Chính & Kế Toán',
        tags: ['Lợi nhuận', 'SO Profit', 'Chi phí', 'COGS', 'Hạch toán'],
        summary: 'Cơ chế tự động phân bổ chi phí nguyên vật liệu xuất kho và giá vốn hàng bán trực tiếp vào từng đơn hàng bán để đo lường tỷ suất lợi nhuận thực tế.',
        estimatedReadTime: '5 phút',
        updatedAt: '14/09/2026',
        isFeatured: true,
        deepLink: {
            label: 'Mở Báo Cáo Tài Chính',
            path: '/finance'
        },
        steps: [
            {
                title: '1. Xuất NPL cho Kế hoạch Sản xuất (GOODS_ISSUE_NPL)',
                description: 'Khi KHSX xuất kho nguyên phụ liệu, hệ thống tính tổng giá trị NPL theo cost_price và tự động chia tỷ lệ để phân bổ chi phí này cho các Đơn hàng (SO) nằm trong đợt sản xuất.',
            },
            {
                title: '2. Xuất kho Bán hàng / Giao hàng (GOODS_ISSUE_PRODUCT)',
                description: 'Khi xuất kho giao sản phẩm cho khách, hệ thống tính Giá vốn hàng bán (COGS) dựa trên giá thành sản xuất và phân bổ 100% vào SO tương ứng.',
            },
            {
                title: '3. Xem Báo Cáo Lợi Nhuận SO thời gian thực',
                description: 'Tại chi tiết đơn hàng hoặc phân hệ Tài chính, xem biểu đồ Doanh thu trừ Tổng chi phí (NPL + Gia công + Vận chuyển) để nắm chính xác % Biên lợi nhuận (Profit Margin).',
            }
        ]
    },
    {
        id: 'finance-guide',
        title: 'Quản Lý Thu Chi, Hạch Toán & Sổ Quỹ Tiền Mặt',
        category: 'FINANCE',
        categoryName: 'Tài Chính & Kế Toán',
        tags: ['Thu chi', 'Sổ quỹ', 'Hạch toán', 'Báo cáo tài chính'],
        summary: 'Theo dõi dòng tiền vào/ra, hạch toán hóa đơn chứng từ kế toán thuế và xem báo cáo tài chính tổng hợp theo tháng/năm.',
        estimatedReadTime: '5 phút',
        updatedAt: '14/09/2026',
        deepLink: {
            label: 'Vào Quản Lý Thu Chi',
            path: '/finance'
        },
        steps: [
            {
                title: 'Quản lý Phiếu Thu (Income)',
                description: 'Tự động sinh khi khách thanh toán SO, hoặc tạo thủ công cho các khoản thu khác (thanh lý tài sản, thu hồi nợ...).',
            },
            {
                title: 'Quản lý Phiếu Chi (Expense)',
                description: 'Tự động sinh khi thanh toán PO mua hàng/gia công, hoặc tạo phiếu chi nội bộ (tiền điện, tiền thuê xưởng, tiếp khách...).',
            },
            {
                title: 'Quy trình Hạch toán Kế toán',
                description: 'Kế toán kiểm tra giao dịch -> Nhấn "Hạch toán" -> Nhập Số hóa đơn/chứng từ đính kèm -> Giao dịch chuyển sang trạng thái "Đã HT".',
            },
            {
                title: 'Báo Cáo Tài Chính Tổng Hợp',
                description: 'Tab Báo Cáo Tài Chính tổng hợp mọi giao dịch ĐÃ HẠCH TOÁN, tự động tính Doanh thu thuần, Tổng chi phí và Lợi nhuận ròng theo từng kỳ.',
            }
        ]
    },
    {
        id: 'finance-supplier-payment',
        type: 'process',
        status: 'review',
        title: 'Đối chiếu công nợ và thanh toán nhà cung cấp',
        category: 'FINANCE',
        categoryName: 'Tài chính',
        tags: ['Tài chính', 'Quy trình'],
        summary: 'Kế toán đối chiếu số phải trả nhà cung cấp với mã PO và chứng từ chi. Mua hàng xác nhận đúng PO trước khi ghi nhận thanh toán.',
        estimatedReadTime: '4 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.INVENTORY, PackageKey.FINANCE],
        permissions: [{ module: 'FINANCE', action: 'view' }, { module: 'FINANCE', action: 'create' }, { module: 'PURCHASE', action: 'view' }],
        audience: ['Kế toán có quyền xem Dòng tiền', 'Kế toán thanh toán', 'Kế toán đối chiếu'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:639',
            'frontend/src/pages/FinancePage.tsx:1380',
            'frontend/src/pages/FinancePage.tsx:1382',
            'frontend/src/components/finance/CashFlowDashboard.tsx:75',
            'frontend/src/components/finance/CashFlowDashboard.tsx:315',
            'src/finance/cash-flow.controller.ts:51',
            'src/finance/cash-flow.controller.ts:52',
            'src/finance/cash-flow.service.ts:265',
            'src/finance/cash-flow.service.ts:267',
            'frontend/src/App.tsx:618',
            'frontend/src/pages/PurchasingPage.tsx:2017',
            'frontend/src/components/purchasing/POPayments.tsx:90',
            'frontend/src/components/purchasing/POPayments.tsx:97',
            'frontend/src/components/purchasing/POPayments.tsx:253',
            'frontend/src/components/purchasing/POPayments.tsx:267',
            'frontend/src/components/purchasing/POPayments.tsx:326',
            'src/purchasing/purchasing.controller.ts:45',
            'src/finance/finance.controller.ts:92',
            'src/finance/finance.controller.ts:93',
            'frontend/src/components/purchasing/POPayments.tsx:29',
            'frontend/src/components/purchasing/POPayments.tsx:292',
            'frontend/src/components/purchasing/POPayments.tsx:304',
            'src/purchasing/purchasing.controller.ts:46',
            'src/finance/finance.service.ts:140',
            'src/finance/finance.service.ts:147',
        ],
        related: ['BP-002', 'COR-015', 'FAQ-020'],
        deepLink: { label: 'Mở màn hình', path: '/finance' },
        steps: [
            // TODO(KH-014 screenshot): BP-006-step-01-vi.png — /finance, Kế toán có quyền xem Dòng tiền
            {
                title: '1. Xác định khoản phải trả',
                description: 'Mở “Dòng tiền”, xác định nhà cung cấp trong bảng phải trả và đối chiếu số còn lại trước khi mở PO.',
            },
            // TODO(KH-014 screenshot): BP-006-step-02-vi.png — /purchasing, Kế toán thanh toán
            {
                title: '2. Ghi số tiền thực chi',
                description: 'Mở đúng PO rồi chọn “Lịch sử thanh toán” và “Thêm thanh toán”. Nhập số thực chi lớn hơn 0 rồi lưu.',
                warning: 'Đối với PO con của PO gộp, thanh toán ở PO gộp. Kiểm tra số phân bổ tự động ở PO con.',
            },
            // TODO(KH-014 screenshot): BP-006-step-03-vi.png — /purchasing, Kế toán đối chiếu
            {
                title: '3. Kiểm tra lịch sử và số còn lại',
                description: 'Xem giao dịch vừa ghi, “Đã thanh toán” và “Còn lại cần thanh toán”. Khoản chi một phần để lại số phải trả cho đợt sau. Đối chiếu lại với bảng phải trả trên /finance.',
            },
        ],
    },

    // ----------------------------------------------------
    // PHÂN HỆ KHO VẬN
    // ----------------------------------------------------
    {
        id: 'inventory-guide',
        title: 'Quản Lý Kho & Quy Đổi Đơn Vị Tính (Unit Conversion)',
        category: 'INVENTORY',
        categoryName: 'Kho Vận & Nhà Cung Cấp',
        tags: ['Kho', 'Đơn vị tính', 'Quy đổi', 'Base Unit', 'Factor'],
        summary: 'Nguyên lý quản lý kho đa đơn vị tính: Nhập kho theo quy cách mua hàng (Cây, Cuộn, Thùng) và tự động quy đổi về đơn vị cơ sở (Mét, Cái, Gram) để phục vụ sản xuất.',
        estimatedReadTime: '5 phút',
        updatedAt: '14/09/2026',
        deepLink: {
            label: 'Mở Danh Mục Nguyên Liệu',
            path: '/materials'
        },
        steps: [
            {
                title: '1. Đơn vị Cơ sở (Base Unit)',
                description: 'Là đơn vị nhỏ nhất dùng để tính toán tồn kho và cấu thành Định mức BOM (Ví dụ: Mét, Gram, Cái).',
            },
            {
                title: '2. Đơn vị Mua (Purchase Unit) & Hệ số Quy đổi (Factor)',
                description: 'Là đơn vị khi đặt hàng từ nhà cung cấp (Ví dụ: Cây vải, Bao gòn). Hệ số quy đổi là tỷ lệ giữa 2 đơn vị (Ví dụ: 1 Cây vải = 50 Mét -> Factor = 50).',
            },
            {
                title: '3. Công thức nhập xuất kho chuẩn hóa',
                description: 'Số lượng Tồn kho thực tế (Base) = Số lượng Nhập (Mua) x Hệ số quy đổi. Đơn giá cơ sở = Đơn giá mua / Hệ số quy đổi.',
            }
        ]
    },
    {
        id: 'supplier-stock',
        title: 'Quản Lý Tồn Kho NPL Tại Xưởng Gia Công Ngoài',
        category: 'INVENTORY',
        categoryName: 'Kho Vận & Nhà Cung Cấp',
        tags: ['Kho gia công', 'Tồn kho xưởng ngoài', 'NPL', 'Gửi hàng'],
        summary: 'Kiểm soát số lượng vải và nguyên phụ liệu đang gửi tại các xưởng may/in gia công ngoài, tự động trừ tồn kho theo định mức khi xưởng giao thành phẩm.',
        estimatedReadTime: '4 phút',
        updatedAt: '14/09/2026',
        steps: [
            {
                title: '1. Xuất NPL sang xưởng gia công',
                description: 'Tạo phiếu xuất kho NPL kèm nhãn chỉ định Xưởng gia công tiếp nhận. Số dư live của xưởng lập tức tăng tương ứng.',
            },
            {
                title: '2. Nhập thành phẩm & Trừ kho tự động',
                description: 'Khi xưởng giao thành phẩm, hệ thống căn cứ theo định mức BOM để tự động trừ số lượng NPL tương ứng mà xưởng đang nắm giữ.',
            },
            {
                title: '3. Bù trừ hao hụt & Kiểm kê',
                description: 'Nếu thực tế xưởng tiêu hao nhiều hơn định mức, lập Phiếu Điều Chỉnh Kho hoặc Phiếu Bù NPL để đồng bộ với số liệu kiểm kê tại xưởng.',
            }
        ]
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
        verifiedAt: { sha: 'c04cac5', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:295',
            'frontend/src/App.tsx:298',
            'frontend/src/App.tsx:583',
            'frontend/src/App.tsx:357',
            'frontend/src/App.tsx:629',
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
        related: ['GS-001', 'mrp-guide'],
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
            // TODO(KH-014 screenshot): PRD-001-step-01-vi.webp — /products, nhân viên PRODUCT:view/update và INVENTORY:view
            {
                title: '1. Mở “Sản phẩm (Lẻ)” và chọn “BOM (Nguyên liệu)”',
                description: 'Vào “Quản lý sản phẩm” → “Sản phẩm (Lẻ)” (/products). Bấm biểu tượng bút chì trên dòng sản phẩm có sẵn rồi mở tab “BOM (Nguyên liệu)”. Cần CORE và PRODUCT:view để vào menu, PRODUCT:update để sửa và lưu BOM.',
            },
            // TODO(KH-014 screenshot): PRD-001-step-02-vi.webp — /products, nhân viên PRODUCT:view/update và INVENTORY:view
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
        id: 'mrp-guide',
        type: 'process',
        status: 'review',
        title: 'Từ định mức đến kế hoạch, kiểm tra chất lượng và nhập hàng',
        category: 'PRODUCTION',
        categoryName: 'Sản xuất',
        tags: ['Sản xuất', 'Quy trình'],
        summary: 'Theo dõi nhánh sản xuất có PO gia công và phiếu QC. Kế hoạch lập PFO từ SO, mua hàng theo dõi PO, QC kiểm lô và kho xác nhận thực nhận.',
        estimatedReadTime: '4 phút',
        updatedAt: '30/11/2026',
        packages: [PackageKey.CORE, PackageKey.PRODUCTION, PackageKey.INVENTORY],
        permissions: [{ module: 'PRODUCT', action: 'update' }, { module: 'PRODUCTION', action: 'view' }, { module: 'PRODUCTION', action: 'create' }, { module: 'INVENTORY', action: 'create' }],
        audience: ['Nhân viên quản lý định mức', 'Nhân viên kế hoạch', 'Nhân viên QC', 'Nhân viên kho'],
        verifiedAt: { sha: 'd538cb6', date: '2026-11-30' },
        evidence: [
            'frontend/src/App.tsx:584',
            'frontend/src/components/products/ProductBOMTab.tsx:61',
            'src/products/products.controller.ts:233',
            'frontend/src/App.tsx:630',
            'frontend/src/pages/PlanningPage.tsx:100',
            'frontend/src/pages/PlanningPage.tsx:164',
            'frontend/src/pages/PlanningPage.tsx:220',
            'frontend/src/pages/PlanningPage.tsx:298',
            'frontend/src/pages/PlanningPage.tsx:339',
            'frontend/src/pages/PlanningPage.tsx:400',
            'frontend/src/pages/PlanningPage.tsx:439',
            'frontend/src/pages/PlanningPage.tsx:440',
            'frontend/src/components/planning/PfoKanbanBoard.tsx:459',
            'src/planning/planning.controller.ts:67',
            'src/planning/planning.controller.ts:126',
            'src/planning/planning.controller.ts:162',
            'src/planning/planning.controller.ts:163',
            'frontend/src/App.tsx:633',
            'frontend/src/pages/QCPage.tsx:81',
            'frontend/src/pages/QCPage.tsx:110',
            'frontend/src/pages/QCPage.tsx:156',
            'frontend/src/pages/QCPage.tsx:206',
            'frontend/src/pages/QCPage.tsx:330',
            'frontend/src/pages/QCPage.tsx:426',
            'frontend/src/pages/QCPage.tsx:566',
            'src/qc/qc.controller.ts:15',
            'src/qc/qc.controller.ts:62',
            'src/qc/qc.controller.ts:63',
            'src/qc/qc.controller.ts:69',
            'src/qc/qc.service.ts:124',
            'src/qc/qc.service.ts:134',
            'frontend/src/App.tsx:597',
            'frontend/src/pages/InventoryPage.tsx:290',
            'frontend/src/pages/InventoryPage.tsx:1041',
            'frontend/src/pages/InventoryPage.tsx:1380',
            'frontend/src/pages/InventoryPage.tsx:1612',
            'src/inventory/inventory.controller.ts:91',
            'src/inventory/inventory.controller.ts:92',
            'src/inventory/inventory.service.ts:612',
        ],
        related: ['PRD-001', 'qc-guide', 'BP-002', 'FAQ-021', 'FAQ-022', 'FAQ-024'],
        deepLink: { label: 'Mở màn hình', path: '/planning' },
        steps: [
            // TODO(KH-014 screenshot): BP-003-step-01-vi.png — /products, Nhân viên quản lý định mức
            {
                title: '1. Chuẩn bị BOM',
                description: 'Mở sản phẩm của SO, đối chiếu BOM theo PRD-001 và bổ sung nguyên phụ liệu nếu còn thiếu. Kiểm tra định mức trước khi chuyển cho kế hoạch.',
            },
            // TODO(KH-014 screenshot): BP-003-step-02-vi.png — /planning, Nhân viên kế hoạch
            {
                title: '2. Phát hành PFO và tính nhu cầu',
                description: 'Chọn một SO rồi hoàn thành hộp “Phát hành Lệnh SX (PFO)”. Mở PFO và chọn “Tính BOM & Vật tư”. Đối chiếu định mức và nhu cầu trước khi chọn “Phát Hành Các PO (Gate 4)” nếu cần mua vật tư hoặc gia công.',
                warning: 'Nếu giao diện hỏi lượng BTP dùng từ kho, đối chiếu lượng sẽ dùng. Phần thiếu được tính vào nhu cầu nguyên phụ liệu.',
            },
            // TODO(KH-014 screenshot): BP-003-step-03-vi.png — /qc, Nhân viên QC
            {
                title: '3. Kiểm tra chất lượng lô gia công',
                description: 'Chọn “Tạo Phiếu QC” và liên kết PO cần kiểm. Sau khi kiểm hàng và ghi lỗi thực tế, dùng “✅ Hoàn thành” và ghi nhận kết quả. Xem qc-guide và FAQ-024 để đối chiếu kết quả.',
                warning: 'QC có thể cho kết quả đạt, có điều kiện hoặc không đạt. Nếu có điều kiện hoặc không đạt, bàn giao cách xử lý lô cho mua hàng và kho trước khi nhận.',
            },
            // TODO(KH-014 screenshot): BP-003-step-04-vi.png — /inventory, Nhân viên kho
            {
                title: '4. Nhập lượng đã đối chiếu',
                description: 'Sau khi mua hàng tạo phiếu nhập nháp cho PO theo BP-002, chọn “Nhập Kho” tại “Nhập Kho Chờ Duyệt”, kiểm tra thực nhận và xác nhận. Đối chiếu phiếu với PO và kho.',
                warning: 'Nếu chỉ nhận một phần, dùng số thực nhận của đợt này và kiểm tra phần còn lại với mua hàng.',
            },
        ],
    },
    {
        id: 'mrp-tracking',
        title: 'Theo Dõi Tiến Độ Kế Hoạch Sản Xuất & Lịch Sử Phiên Bản',
        category: 'PRODUCTION',
        categoryName: 'Sản Xuất & MRP',
        tags: ['Tiến độ', 'Pipeline', 'Lịch sử', 'BOD FollowUp'],
        summary: 'Quản lý trạng thái từng công đoạn sản xuất (Pipeline), lưu trữ Snapshot các phiên bản tính toán và đồng bộ dữ liệu sang BOD FollowUp của Đơn hàng.',
        estimatedReadTime: '5 phút',
        updatedAt: '14/09/2026',
        steps: [
            {
                title: '1. Theo dõi Pipeline công đoạn',
                description: 'Cập nhật trạng thái từng công đoạn (Chờ NPL -> Cắt -> In/Thêu -> May -> Đóng gói) trực tiếp trên thanh tiến độ.',
            },
            {
                title: '2. Lịch sử phiên bản (Version History)',
                description: 'Mỗi lần lưu kết quả hoặc tính lại, hệ thống tự động lưu 1 bản Snapshot. Người dùng có thể xem lại hoặc so sánh sự thay đổi định mức.',
            },
            {
                title: '3. Đồng bộ BOD FollowUp',
                description: 'Bấm nút "Sync BOD" để cập nhật nhanh tiến độ NPL và Sản xuất vào màn hình giám sát BOD của Đơn hàng mà không ghi đè ghi chú cũ.',
            }
        ]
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
    ...CORE_ARTICLES,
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
