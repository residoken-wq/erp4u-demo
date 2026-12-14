export type PermAction = 'view' | 'create' | 'update' | 'delete';

export const ACTION_COLUMN = {
  view: 'can_view',
  create: 'can_create',
  update: 'can_update',
  delete: 'can_delete',
} as const;

export interface PermissionModule {
  code: string;
  name: string;
  group: string;
}

// Thứ tự = thứ tự hiển thị trên màn hình phân quyền.
// P0 = đúng các mã UI đang có (kể cả PURCHASE, CMS dù backend chưa check) + SYSTEM (backend ZNS đã dùng).
// P1 = thêm MARKETING cùng lúc với seed dữ liệu.
export const PERMISSION_MODULES: PermissionModule[] = [
  { code: 'DASHBOARD', name: 'Tổng quan', group: 'Chung' },
  { code: 'PRODUCT', name: 'Quản lý Sản phẩm', group: 'Nghiệp vụ' },
  { code: 'SALES', name: 'Bán hàng (Sales/CRM)', group: 'Nghiệp vụ' },
  { code: 'SALES_SCOPE_ALL', name: 'Xem toàn phạm vi khách hàng và bán hàng', group: 'Nghiệp vụ' },
  { code: 'SALES_RETURN_APPROVE', name: 'Duyệt phiếu trả hàng (Quản lý bán hàng)', group: 'Nghiệp vụ' },
  { code: 'POS_RETURN', name: 'Trả hàng nhanh tại POS', group: 'Nghiệp vụ' },
  { code: 'POS_RETURN_OTHER', name: 'Tra cứu và trả đơn POS của người khác', group: 'Nghiệp vụ' },
  { code: 'POS_SHIFT', name: 'Ca thu ngân POS', group: 'Nghiệp vụ' },
  { code: 'PROJECTS', name: 'Dự án', group: 'Nghiệp vụ' },
  { code: 'MARKETING', name: 'Marketing & Kênh bán (Social/TikTok)', group: 'Nghiệp vụ' },
  { code: 'INVENTORY', name: 'Kho & Tồn kho', group: 'Nghiệp vụ' },
  { code: 'INVENTORY_ADJ_APPROVE', name: 'Duyệt phiếu điều chỉnh tồn (Quản lý kho)', group: 'Nghiệp vụ' },
  { code: 'DOC_STATUS_REVERT', name: 'Lùi trạng thái chứng từ (đơn bán, đơn mua)', group: 'Nghiệp vụ' },
  { code: 'PURCHASE', name: 'Mua hàng (PO)', group: 'Nghiệp vụ' },
  { code: 'PRODUCTION', name: 'Sản xuất (MRP)', group: 'Nghiệp vụ' },
  { code: 'FINANCE', name: 'Tài chính (Thu/Chi)', group: 'Nghiệp vụ' },
  { code: 'HR', name: 'Nhân sự (HR)', group: 'Nghiệp vụ' },
  { code: 'HR_SENSITIVE', name: 'Nhân sự - Lương và dữ liệu cá nhân', group: 'Nghiệp vụ' },
  { code: 'CMS', name: 'CMS Website', group: 'Website' },
  { code: 'CHATBOT', name: 'Trợ lý AI website — Hộp thư, Yêu cầu, CSKH', group: 'Website' },
  { code: 'CHATBOT_KB', name: 'Trợ lý AI website — Tri thức & Giá (Xoá = Duyệt/Xuất bản)', group: 'Website' },
  { code: 'USERS', name: 'Hệ thống & User', group: 'Quản trị' },
  { code: 'SYSTEM', name: 'Cấu hình tích hợp (SMTP, Hoá đơn, Vận chuyển, ZNS)', group: 'Quản trị' },
  { code: 'COST_FORMULA', name: 'Công thức giá vốn', group: 'Quản trị' },
  // 6 mã FUP_* copy nguyên tên từ frontend/src/pages/UserGroupsPage.tsx:18-23 (FUP_SALES … FUP_OTHER), group: 'BOD FollowUp'
  { code: 'FUP_SALES', name: 'BOD FollowUp - Cột Sales (Chăm sóc, Giao hàng)', group: 'BOD FollowUp' },
  { code: 'FUP_PURCHASE', name: 'BOD FollowUp - Cột Mua hàng (NPL)', group: 'BOD FollowUp' },
  { code: 'FUP_PRODUCTION', name: 'BOD FollowUp - Cột Sản xuất (Sản xuất, Thiết kế...)', group: 'BOD FollowUp' },
  { code: 'FUP_ACCOUNTING', name: 'BOD FollowUp - Cột Công Nợ', group: 'BOD FollowUp' },
  { code: 'FUP_MEDIA', name: 'BOD FollowUp - Cột Chụp Mẫu (Media)', group: 'BOD FollowUp' },
  { code: 'FUP_OTHER', name: 'BOD FollowUp - Cột Ghi chú Khác', group: 'BOD FollowUp' },
];
