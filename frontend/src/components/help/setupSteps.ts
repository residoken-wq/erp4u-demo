import { PackageKey, getRoutePackage } from '../../config/packages.ts';

export type ManualStep = 'users' | 'warehouses' | 'openingStock' | 'smtp';
export type Confirmation = { done: boolean; updatedAt: string; updatedBy: number };
export type Checklist = {
    company: boolean;
    catalog: boolean;
    products: boolean;
    materials: boolean;
    cashAccounts: boolean;
    sale: boolean;
    confirmations: Record<ManualStep, Confirmation | null>;
};

const steps = [
    { id: 'company', title: 'Thông tin công ty', detail: 'Lưu tên và địa chỉ doanh nghiệp.',
        links: [['Cấu hình doanh nghiệp', '/system/settings?tab=company', 'SYSTEM']] },
    { id: 'users', title: 'Người dùng và nhóm quyền', detail: 'Tạo tài khoản và rà soát quyền theo vai trò.',
        links: [['Người dùng', '/users', 'USERS'], ['Nhóm và phân quyền', '/users/groups', 'USERS']] },
    { id: 'catalog', title: 'Danh mục sản phẩm và nguyên liệu', detail: 'Cần có ít nhất một sản phẩm và một nguyên liệu.',
        links: [['Sản phẩm', '/products', 'PRODUCT'], ['Nguyên liệu', '/materials', 'INVENTORY']] },
    { id: 'warehouses', title: 'Kho', detail: 'Rà soát các kho sẽ sử dụng khi triển khai.',
        links: [['Danh mục kho', '/inventory/warehouses', 'INVENTORY']] },
    { id: 'cashAccounts', title: 'Quỹ / tài khoản nhận tiền', detail: 'Cần có ít nhất một quỹ hoặc tài khoản đang hoạt động để nhận tiền.',
        links: [['Quỹ và tài khoản', '/finance?tab=CASH_ACCOUNTS', 'FINANCE']] },
    { id: 'openingStock', title: 'Tồn đầu kỳ', detail: 'Xác nhận số tồn tại thời điểm chuyển đổi.',
        links: [['Tồn đầu kỳ', '/inventory/opening-stock', 'INVENTORY']] },
    { id: 'smtp', title: 'Email (SMTP)', detail: 'Xác nhận gửi email thử thành công.',
        links: [['Cấu hình SMTP', '/system/settings?tab=email', 'SYSTEM']] },
    { id: 'sale', title: 'Bán thử một đơn', detail: 'Tạo đơn tại điểm bán hoặc trong danh sách đơn hàng.',
        links: [['Điểm bán', '/sales/pos', 'SALES'], ['Đơn hàng', '/orders', 'SALES']] },
] as const;

type Enabled = (pkg: PackageKey) => boolean;

export function setupSteps(data: Checklist, isEnabled: Enabled) {
    const production = isEnabled(PackageKey.PRODUCTION);
    return steps.filter(step => isEnabled(getRoutePackage(step.links[0][1].split('?')[0])))
        .map(step => {
            const id = step.id;
            if (id === 'catalog' && !production) {
                return { ...step, title: 'Danh mục sản phẩm', detail: 'Cần có ít nhất một sản phẩm.',
                    links: [step.links[0]], done: data.products, manualId: undefined };
            }
            if (id === 'company' || id === 'catalog' || id === 'cashAccounts' || id === 'sale') {
                return { ...step, done: data[id], manualId: undefined };
            }
            return { ...step, done: data.confirmations[id]?.done === true, manualId: id };
        });
}

export function setupTab(search: string, allowed: boolean) {
    return allowed && new URLSearchParams(search).get('tab') === 'setup' ? 'setup' : 'docs';
}

export function setupStorageKey(userId: number) {
    return 'setup-hidden:' + userId;
}

export async function loadSetupProgress(userId: number, canView: boolean, isEnabled: Enabled,
    fetchData: () => Promise<Checklist>) {
    if (!canView) return null;
    try {
        if (localStorage.getItem(setupStorageKey(userId))) return null;
        const visible = setupSteps(await fetchData(), isEnabled);
        const done = visible.filter(step => step.done).length;
        return done < visible.length ? { done, total: visible.length } : null;
    } catch {
        return null;
    }
}
