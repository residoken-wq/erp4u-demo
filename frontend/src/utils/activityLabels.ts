export const ACTIVITY_ACTION_LABELS: Record<string, string> = {
    CREATE: 'Tạo mới',
    UPDATE: 'Cập nhật',
    DELETE: 'Xóa',
    DEACTIVATE: 'Ngừng dùng',
    REACTIVATE: 'Kích hoạt lại',
    REVERSE_STOCKTAKE: 'Đảo phiếu kiểm kê',
    FREE_REPLACEMENT_DELIVERY: 'Xuất bảo hành miễn phí',
    CLOSE_SHORT: 'Chốt thiếu đơn mua',
    REVERT_STATUS: 'Hoàn trạng thái đơn mua',
    CREATE_ORDER: 'Tạo đơn hàng',
    UPDATE_ORDER: 'Cập nhật đơn hàng',
    POS_CHECKOUT: 'Thanh toán POS',
    CONFIRM_ORDER: 'Xác nhận đơn hàng',
    CREATE_REVISION: 'Tạo phiên bản báo giá',
    CUSTOMER_ACCEPT: 'Khách xác nhận đơn',
    DELETE_QUOTE: 'Xóa báo giá',
    DELETE_ORDER: 'Xóa đơn hàng',
    CREATE_VAT_INVOICE_DRAFT: 'Tạo hóa đơn VAT nháp',
    SEND_VAT_INVOICE_EMAIL: 'Gửi email hóa đơn VAT',
    DELETE_VAT_INVOICE_DRAFT: 'Xóa hóa đơn VAT nháp',
    CONFIRM_POS_RETURN: 'Xác nhận trả hàng POS',
    CREATE_SALES_RETURN_DRAFT: 'Tạo nháp phiếu trả hàng',
    UPDATE_SALES_RETURN_DRAFT: 'Cập nhật nháp phiếu trả hàng',
    DELETE_SALES_RETURN_DRAFT: 'Xóa nháp phiếu trả hàng',
    SUBMIT_SALES_RETURN: 'Gửi duyệt phiếu trả hàng',
    APPROVE_SALES_RETURN: 'Duyệt phiếu trả hàng',
    REJECT_SALES_RETURN: 'Từ chối phiếu trả hàng',
    CANCEL_SALES_RETURN: 'Hủy phiếu trả hàng',
    RECEIVE_SALES_RETURN: 'Nhập kho phiếu trả hàng',
    SETTLE_SALES_RETURN: 'Quyết toán phiếu trả hàng',
    HANDLE_SALES_RETURN_VAT: 'Xử lý VAT phiếu trả hàng',
    PAY: 'Thanh toán',
};

export const ACTIVITY_MODULE_LABELS: Record<string, string> = {
    quality_inspections: 'Phiếu kiểm hàng',
    quality_inspection_checks: 'Mục kiểm hàng',
    quality_inspection_lines: 'Dòng kiểm hàng',
    qc_templates: 'Mẫu kiểm hàng',
    qc_template_criteria: 'Tiêu chí kiểm hàng',
    qc_template_assignments: 'Gán mẫu kiểm hàng',
    qc_defect_items: 'Lỗi kiểm hàng',
    sales: 'Bán hàng',
    sales_orders: 'Đơn bán hàng',
    sales_order_items: 'Dòng đơn bán hàng',
    sales_order_versions: 'Phiên bản báo giá',
    sales_deliveries: 'Phiếu giao hàng',
    sales_delivery_items: 'Dòng giao hàng',
    sales_returns: 'Phiếu trả hàng',
    sales_return_items: 'Dòng trả hàng',
    sales_return_settlements: 'Quyết toán trả hàng',
    sales_comments: 'Trao đổi đơn hàng',
    sales_checklists: 'Checklist đơn hàng',
    purchase: 'Mua hàng',
    purchase_orders: 'Đơn mua hàng',
    purchase_order_items: 'Dòng đơn mua hàng',
    purchase_deliveries: 'Giao hàng mua',
    purchase_returns: 'Phiếu trả hàng mua',
    inventory: 'Kho hàng',
    inventory_vouchers: 'Phiếu kho',
    inventory_voucher_items: 'Dòng phiếu kho',
    inventory_stocks: 'Tồn kho',
    inventory_adjustment_requests: 'Yêu cầu điều chỉnh kho',
    goods_receipts: 'Phiếu nhập kho',
    goods_receipt_items: 'Dòng nhập kho',
    goods_issues: 'Phiếu xuất kho',
    goods_issue_items: 'Dòng xuất kho',
    stock_history: 'Lịch sử kho',
    warehouses: 'Kho hàng',
    products: 'Sản phẩm',
    product_bom: 'Định mức sản phẩm',
    product_routings: 'Định tuyến sản xuất',
    categories: 'Danh mục',
    materials: 'Nguyên phụ liệu',
    suppliers: 'Nhà cung cấp',
    supplier_materials: 'Giá nhà cung cấp',
    supplier_transactions: 'Công nợ nhà cung cấp',
    customers: 'Khách hàng',
    customer_contacts: 'Liên hệ khách hàng',
    customer_credits: 'Tín dụng khách hàng',
    projects: 'Dự án',
    milestones: 'Mốc dự án',
    tasks: 'Công việc',
    production: 'Sản xuất',
    production_orders: 'Lệnh sản xuất',
    production_fulfillment_orders: 'Đơn gia công',
    work_orders: 'Lệnh công việc',
    outsourcing_assignments: 'Giao việc gia công',
    finance: 'Tài chính',
    transactions: 'Thu chi',
    transaction_categories: 'Danh mục thu chi',
    cash_accounts: 'Quỹ / Tài khoản tiền',
    accounting_periods: 'Kỳ kế toán',
    pos_shifts: 'Ca bán hàng POS',
    pos_shift_cash_movements: 'Thu chi ca POS',
    promotions: 'Khuyến mãi',
    price_lists: 'Bảng giá',
    users: 'Người dùng',
    user_groups: 'Nhóm quyền',
    group_permissions: 'Phân quyền',
    employees: 'Nhân sự',
    attendances: 'Chấm công',
    leave_requests: 'Đơn nghỉ phép',
    payslips: 'Phiếu lương',
    discussions: 'Thảo luận',
    discussion_comments: 'Bình luận thảo luận',
    announcements: 'Thông báo nội bộ',
    notifications: 'Thông báo',
    design_orders: 'Đơn thiết kế',
    print_designs: 'Mẫu thiết kế in',
    print_samples: 'Mẫu in',
    shipping_carriers: 'Đơn vị vận chuyển',
    zns_message_logs: 'Tin nhắn ZNS',
};

const SUBSCRIBER_VERB_LABELS: Record<string, string> = {
    created: 'Tạo mới',
    updated: 'Cập nhật',
    deleted: 'Xóa',
};

export function formatActivityAction(action?: string | null): string {
    const raw = typeof action === 'string' ? action.trim() : '';
    if (!raw) return 'Hoạt động';
    return ACTIVITY_ACTION_LABELS[raw.toUpperCase()] ?? raw;
}

export function formatActivityModule(module?: string | null): string {
    const raw = typeof module === 'string' ? module.trim() : '';
    if (!raw) return '';
    return ACTIVITY_MODULE_LABELS[raw.toLowerCase()] ?? raw;
}

export function truncateActivityText(text: string, maxLength = 60): string {
    if (!text) return '';
    if (maxLength <= 0 || text.length <= maxLength) return text;
    return `${text.slice(0, maxLength).trimEnd()}...`;
}

export function formatActivityDescription(description?: string | null, maxLength = 60): string {
    const raw = typeof description === 'string' ? description.trim() : '';
    if (!raw) return '';

    let formatted = raw;
    const subMatch = raw.match(/^(Created|Updated|Deleted)\s+([a-z0-9_]+)\s+#([^\s:]+)(?::\s*(.+))?$/i);
    if (subMatch) {
        const [, verb, table, entityId, details] = subMatch;
        const verbLabel = SUBSCRIBER_VERB_LABELS[verb.toLowerCase()] ?? verb;
        const tableLabel = formatActivityModule(table);
        formatted = `${verbLabel} · ${tableLabel} #${entityId}${details ? `: ${details}` : ''}`;
    } else {
        const rules: Array<[RegExp, (...groups: string[]) => string]> = [
            [/^Created Order\/Quote\s+(.+)$/i, (code) => `Tạo đơn/báo giá ${code}`],
            [/^Updated Order\s+(.+)$/i, (code) => `Cập nhật đơn ${code}`],
            [/^Deleted Quote\s+(.+)$/i, (code) => `Xóa báo giá ${code}`],
            [/^Deleted Order\s+(.+)$/i, (code) => `Xóa đơn hàng ${code}`],
            [/^Created Version\s+(\S+)\s+for\s+(.+)$/i, (ver, code) => `Tạo phiên bản ${ver} cho ${code}`],
            [/^POS return\s+(.+)$/i, (code) => `Trả hàng POS ${code}`],
        ];
        for (const [pattern, builder] of rules) {
            const match = raw.match(pattern);
            if (match) {
                formatted = builder(...match.slice(1));
                break;
            }
        }
    }

    return truncateActivityText(formatted, maxLength);
}

export function formatActivityItem(
    item?: {
        action?: string | null;
        action_type?: string | null;
        module?: string | null;
        description?: string | null;
    } | null,
    maxLength = 60,
): { title: string; description: string } {
    const actionLabel = formatActivityAction(item?.action || item?.action_type);
    const moduleLabel = formatActivityModule(item?.module);
    const title = moduleLabel ? `${actionLabel} · ${moduleLabel}` : actionLabel;
    const description = formatActivityDescription(item?.description, maxLength);
    return { title, description };
}
