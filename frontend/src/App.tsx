/// <reference types="vite/client" />
// ERP4U Frontend Application
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Layout, Menu, theme, Button, Avatar, Dropdown, Modal, Form, Input, message, Alert, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import { antdTheme, brandColors } from './theme/brand';
import type { MenuProps } from 'antd';
import {
    DesktopOutlined, PieChartOutlined, TeamOutlined, ShopOutlined, DropboxOutlined, CloudUploadOutlined,
    SettingOutlined, UserOutlined, LogoutOutlined, BankOutlined, CalendarOutlined, ShoppingCartOutlined, QuestionCircleOutlined, CodeOutlined, MenuOutlined, IdcardOutlined,
    LinkOutlined, RocketOutlined, FacebookOutlined, NotificationOutlined, FolderOutlined, MessageOutlined, GlobalOutlined, ExperimentOutlined, RobotOutlined,
    SafetyCertificateOutlined, AlertOutlined, BarChartOutlined
} from '@ant-design/icons';
import { BrowserRouter as Router, Routes, Route, Link, Navigate, useLocation } from 'react-router-dom';
import { Drawer } from 'antd'; // <--- Import Drawer
import useMobile from './hooks/useMobile'; // <--- Import Hook
import useDemoMode from './hooks/useDemoMode';
import { getAlertsSummary } from './utils/alertsSummary';
import api from './utils/api';
import { PackageKey, getRoutePackage, AddonKey, getRouteAddon } from './config/packages';
import { FLOATING_ACTION_SAFE_BOTTOM, FLOATING_ACTION_SIZE } from './config/layout';
import { isPosRoute, shouldAutoCollapsePosSidebar, shouldHideCopilotFloatButton } from './utils/posResponsive';
import { clearStoredSession, isPublicAppRoute, readAppSession } from './utils/authSession';
import { EntitlementsProvider, useEntitlements, resetEntitlementsCache } from './hooks/useEntitlements';
import { SubscriptionProvider, useSubscription, resetSubscriptionCache } from './hooks/useSubscription';
import { HelpContentProvider } from './hooks/useHelpContent';
import PackageLockedPage from './pages/PackageLockedPage';
import AddonUnavailablePage from './pages/AddonUnavailablePage';

// Import Components
import HeaderNotifications from './components/HeaderNotifications';
import SubscriptionTag from './components/SubscriptionTag';
import LoadingDisplay from './components/LoadingDisplay';
import CopilotPanel from './components/copilot/CopilotPanel';
import AnnouncementBanner from './components/common/AnnouncementBanner'; // <--- Import Announcement Banner
import { LanguageSwitcher } from './components/common/LanguageSwitcher';
import {
    canAccessDeliveries,
    canAccessMaterials,
    canAccessRbacLog,
    canAccessSuppliers,
    getInventoryMenuAccess,
    hasPermission,
} from './utils/permissions';
import { allowedImportTypes } from './utils/importPermissions';

ConfigProvider.config({
    holderRender: (children) => <ConfigProvider theme={antdTheme} locale={viVN}>{children}</ConfigProvider>,
});

const { Header, Content, Footer, Sider } = Layout;
type MenuItem = Required<MenuProps>['items'][number];

// Lazy Load Pages
const ProductsPage = React.lazy(() => import('./pages/ProductsPage'));
const CombosPage = React.lazy(() => import('./pages/CombosPage'));
const PackingSpecsPage = React.lazy(() => import('./pages/PackingSpecsPage'));
const UploadPage = React.lazy(() => import('./pages/UploadPage'));
const MaterialsPage = React.lazy(() => import('./pages/MaterialsPage'));
const SuppliersPage = React.lazy(() => import('./pages/SuppliersPage'));
const CrmPage = React.lazy(() => import('./pages/CrmPage'));
const CustomersPage = React.lazy(() => import('./pages/CustomersPage'));
const PlanningPage = React.lazy(() => import('./pages/PlanningPage'));
const ManufacturersPage = React.lazy(() => import('./pages/ManufacturersPage'));
const ProductionRoutePage = React.lazy(() => import('./pages/ProductionRoutePage'));
const CategoriesPage = React.lazy(() => import('./pages/CategoriesPage'));
const DesignManagementPage = React.lazy(() => import('./pages/DesignManagementPage')); // <--- MỚI
const PortalQuotePage = React.lazy(() => import('./pages/PortalQuotePage'));
const PortalPurchasePage = React.lazy(() => import('./pages/PortalPurchasePage'));
const PortalRecruitmentPage = React.lazy(() => import('./pages/PortalRecruitmentPage'));
const PortalLoginPage = React.lazy(() => import('./pages/PortalLoginPage'));
const PortalDashboardPage = React.lazy(() => import('./pages/PortalDashboardPage'));
const PortalSupplierDashboard = React.lazy(() => import('./pages/PortalSupplierDashboard'));
const PromotionPage = React.lazy(() => import('./pages/PromotionPage'));
const PriceListsPage = React.lazy(() => import('./pages/PriceListPage'));
const UsersPage = React.lazy(() => import('./pages/UsersPage'));
const UserGroupsPage = React.lazy(() => import('./pages/UserGroupsPage'));
const LoginPage = React.lazy(() => import('./pages/LoginPage'));
const PasswordResetPage = React.lazy(() => import('./pages/PasswordResetPage'));
const ActivatePage = React.lazy(() => import('./pages/ActivatePage'));
const InventoryPage = React.lazy(() => import('./pages/InventoryPage'));
const WarehousesPage = React.lazy(() => import('./pages/inventory/WarehousesPage'));
const OpeningStockPage = React.lazy(() => import('./pages/inventory/OpeningStockPage'));
const StocktakePage = React.lazy(() => import('./pages/inventory/StocktakePage'));
const SampleInventoryPage = React.lazy(() => import('./pages/inventory/SampleInventoryPage'));
const DeliveriesManagementPage = React.lazy(() => import('./pages/DeliveriesManagementPage'));
const FinancePage = React.lazy(() => import('./pages/FinancePage'));
const PayrollPaymentsTab = React.lazy(() => import('./components/finance/PayrollPaymentsTab'));
const TasksPage = React.lazy(() => import('./pages/TasksPage'));
const PurchasingPage = React.lazy(() => import('./pages/PurchasingPage'));
const SalesPage = React.lazy(() => import('./pages/SalesPage'));
const SalesInboxPage = React.lazy(() => import('./pages/sales/SalesInboxPage'));
const OrderWorkspacePage = React.lazy(() => import('./pages/sales/OrderWorkspacePage'));
const QuoteComposerPage = React.lazy(() => import('./pages/sales/QuoteComposerPage'));
const PosPage = React.lazy(() => import('./pages/PosPage')); // <--- MỚI
const BodFollowUpPage = React.lazy(() => import('./pages/sales/BodFollowUpPage'));
const HelpPage = React.lazy(() => import('./pages/HelpPage'));
const ContextHelpButton = React.lazy(() => import('./components/help/ContextHelpButton'));
const DocsPage = import.meta.env.DEV
    ? React.lazy(() => import('./pages/DocsPage'))
    : null;
const SystemSettingsPage = React.lazy(() => import('./pages/SystemSettingsPage'));
const ActivityLogPage = React.lazy(() => import('./pages/ActivityLogPage'));
const DashboardPage = React.lazy(() => import('./pages/DashboardPage')); // <--- Import Dashboard
const WebsiteProductsPage = React.lazy(() => import('./pages/WebsiteProductsPage')); // <--- Website Products
const HRPage = React.lazy(() => import('./pages/HRPage')); // <--- HR Module
const ProfilePage = React.lazy(() => import('./pages/ProfilePage')); // <--- Profile Page
const SocialChannelsPage = React.lazy(() => import('./pages/SocialChannelsPage')); // <--- Social Channels
const SocialOrdersPage = React.lazy(() => import('./pages/SocialOrdersPage')); // <--- Social Orders
const MarketingPage = React.lazy(() => import('./pages/MarketingPage')); // <--- Marketing
const AnnouncementsPage = React.lazy(() => import('./pages/AnnouncementsPage')); // <--- Announcements
const ProjectsPage = React.lazy(() => import('./pages/ProjectsPage')); // <--- Projects
const ProjectDetailPage = React.lazy(() => import('./pages/ProjectDetailPage')); // <--- Project Detail
const WorkSpacePage = React.lazy(() => import('./pages/WorkSpacePage')); // <--- Consolidated WorkSpace
const SalesStrategyDashboard = React.lazy(() => import('./pages/SalesStrategyDashboard')); // <--- Sales Strategy
const BodDashboard = React.lazy(() => import('./pages/BodDashboard'));
const DiscussionDetailPage = React.lazy(() => import('./pages/DiscussionDetailPage'));
const QCPage = React.lazy(() => import('./pages/QCPage'));
const ProductionDashboardPage = React.lazy(() => import('./pages/ProductionDashboardPage'));
const ProcessesPage = React.lazy(() => import('./pages/ProcessesPage'));
const PrintReportDashboard = React.lazy(() => import('./pages/PrintReportDashboard'));
const AiDashboardPage = React.lazy(() => import('./pages/AiDashboardPage'));
const RbacLogPage = React.lazy(() => import('./pages/RbacLogPage'));
const ChatbotInboxPage = React.lazy(() => import('./pages/chatbot/ChatbotInboxPage'));
const ChatbotRequestsPage = React.lazy(() => import('./pages/chatbot/ChatbotRequestsPage'));
const SubscriptionPage = React.lazy(() => import('./pages/SubscriptionPage'));
const AlertsPage = React.lazy(() => import('./pages/AlertsPage'));

// Chờ API: GET /reports/print-production chưa tồn tại ở core lẫn cloud
export const PRINT_REPORT_ENABLED = false;


function getItem(label: React.ReactNode, key: React.Key, icon?: React.ReactNode, children?: MenuItem[]): MenuItem {
    return { key, icon, children, label } as MenuItem;
}

interface AppShellProps {
    isAuthenticated: boolean;
    setIsAuthenticated: React.Dispatch<React.SetStateAction<boolean>>;
    currentUser: any;
    setCurrentUser: React.Dispatch<React.SetStateAction<any>>;
    permissions: any[];
    setPermissions: React.Dispatch<React.SetStateAction<any[]>>;
}

const PosRouteObserver: React.FC<{ onPathnameChange: (path: string) => void }> = ({ onPathnameChange }) => {
    const location = useLocation();
    useEffect(() => {
        onPathnameChange(location.pathname);
    }, [location.pathname, onPathnameChange]);
    return null;
};

const AppShell: React.FC<AppShellProps> = ({
    isAuthenticated,
    setIsAuthenticated,
    currentUser,
    setCurrentUser,
    permissions,
    setPermissions,
}) => {
    const [pathname, setPathname] = useState<string>(() =>
        typeof window !== 'undefined' ? window.location.pathname : '/',
    );
    const isPos = Boolean(isPosRoute(pathname));
    const hideCopilotFloat = Boolean(shouldHideCopilotFloatButton(pathname));
    const [collapsed, setCollapsed] = useState(() =>
        typeof window !== 'undefined' && Boolean(shouldAutoCollapsePosSidebar(window.location.pathname, window.innerWidth)),
    );
    const autoCollapsedForPosRef = useRef(false);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const syncPosSidebar = () => {
            if (shouldAutoCollapsePosSidebar(pathname, window.innerWidth)) {
                setCollapsed((prev) => {
                    if (!prev) {
                        autoCollapsedForPosRef.current = true;
                        return true;
                    }
                    return prev;
                });
            } else if (autoCollapsedForPosRef.current) {
                autoCollapsedForPosRef.current = false;
                setCollapsed(false);
            }
        };
        syncPosSidebar();
        window.addEventListener('resize', syncPosSidebar);
        return () => window.removeEventListener('resize', syncPosSidebar);
    }, [pathname]);
    const { token: { colorBgContainer, borderRadiusLG } } = theme.useToken();
    const { isEnabled, isAddonInstalled, loading: entLoading } = useEntitlements();
    const hasAI = !entLoading && isEnabled(PackageKey.AI);
    const { subscription } = useSubscription();
    const isDemo = useDemoMode();

    const [openAlertsCount, setOpenAlertsCount] = useState<number>(0);

    // Fetch alert summary for menu badge
    useEffect(() => {
        if (!isAuthenticated || (typeof window !== 'undefined' && isPublicAppRoute(window.location.pathname)) || !hasAI) return;
        let revision = 0;
        const fetchAlertSummary = (refresh = false) => {
            const request = ++revision;
            getAlertsSummary(refresh)
                .then((res) => {
                    if (request === revision && res.data) {
                        const count = res.data.total_open ?? (
                            (res.data.by_type?.['stock.low_cover'] || 0) +
                            (res.data.by_type?.['order.at_risk'] || 0) +
                            (res.data.by_type?.['receivable.overdue'] || 0) +
                            (res.data.by_type?.['cash.anomaly'] || 0)
                        );
                        setOpenAlertsCount(count);
                    }
                })
                .catch(() => { if (request === revision) setOpenAlertsCount(0); });
        };
        fetchAlertSummary();
        const refreshSummary = () => fetchAlertSummary(true);
        window.addEventListener('erp4u:alerts-updated', refreshSummary);
        return () => {
            revision++;
            window.removeEventListener('erp4u:alerts-updated', refreshSummary);
        };
    }, [isAuthenticated, hasAI]);

    const isRouteEnabled = (path: string) => isEnabled(getRoutePackage(path));
    const renderRoute = (path: string, element: React.ReactElement) => {
        const routeAddon = getRouteAddon(path);
        if (routeAddon && !isAddonInstalled(routeAddon)) {
            return <AddonUnavailablePage addon={routeAddon} />;
        }
        return isRouteEnabled(path) ? element : <PackageLockedPage packageKey={getRoutePackage(path)} />;
    };

    // --- CHANGE PASSWORD STATE ---
    const [isChangePassOpen, setIsChangePassOpen] = useState(false);
    const [passForm] = Form.useForm();

    const handleChangePass = async (values: any) => {
        try {
            const res = await api.post(`/users/${currentUser?.id}/change-password`, {
                current_password: values.current_password,
                password: values.password,
            });
            if (res?.data?.access_token) {
                localStorage.setItem('token', res.data.access_token);
            }
            message.success('Đổi mật khẩu thành công');
            setIsChangePassOpen(false);
            passForm.resetFields();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Có lỗi xảy ra');
        }
    };

    // Mobile Logic
    const isMobile = useMobile();
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const mobileMenuTrigger = useRef<HTMLButtonElement>(null);

    const handleLogout = () => {
        clearStoredSession();
        resetEntitlementsCache();
        resetSubscriptionCache();
        setIsAuthenticated(false);
        window.location.href = '/login';
    };

    const hasPerm = (moduleCode: string) => {
        return hasPermission(currentUser, moduleCode, 'view');
    };

    const canPayPayroll = hasPermission(currentUser, 'FINANCE', 'create') && isEnabled(PackageKey.HR);
    const canImport = allowedImportTypes(module => hasPermission(currentUser, module, 'create')).length > 0;
    const menuItems = useMemo(() => {
        const items: MenuItem[] = [];

        const cloudBadge = (
            <span
                style={{
                    marginLeft: 6,
                    fontSize: 10,
                    padding: '1px 5px',
                    borderRadius: 4,
                    background: brandColors.navy,
                    color: '#fff',
                    fontWeight: 'normal',
                    display: 'inline-block',
                    lineHeight: '14px',
                }}
            >
                Cloud
            </span>
        );
        const isAiInstalled = isAddonInstalled(AddonKey.AI);
        const isOmniInstalled = isAddonInstalled(AddonKey.OMNICHANNEL);
        const isDesignInstalled = isAddonInstalled(AddonKey.DESIGN);
        const isWebsiteInstalled = isAddonInstalled(AddonKey.WEBSITE);

        // 1. Tổng quan
        if (hasPerm('DASHBOARD') || true) {
            items.push(getItem(<Link to="/">Tổng quan</Link>, '1', <PieChartOutlined />));
        }

        // 1b. Cảnh báo & Dự báo (Gói AI)
        if (isEnabled(PackageKey.AI)) {
            items.push(getItem(
                <Link to="/alerts" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                    <span>Cảnh báo</span>
                    {openAlertsCount > 0 && (
                        <span
                            style={{
                                marginLeft: 6,
                                fontSize: 11,
                                padding: '1px 6px',
                                borderRadius: 10,
                                background: '#ff4d4f',
                                color: '#fff',
                                fontWeight: 'bold',
                                lineHeight: '16px',
                            }}
                        >
                            {openAlertsCount > 99 ? '99+' : openAlertsCount}
                        </span>
                    )}
                </Link>,
                '/alerts',
                <AlertOutlined />
            ));
        }

        // 2. Báo cáo — các màn hình xem số liệu tổng hợp (BOD, sản xuất, gia công in)
        const reportChildren: MenuItem[] = [];
        if (hasPerm('SALES')) {
            if (isRouteEnabled('/sales/bod')) reportChildren.push(getItem(<Link to="/sales/bod">BOD Dashboard</Link>, 'sales_bod'));
            if (isRouteEnabled('/sales/bod-follow-up')) reportChildren.push(getItem(<Link to="/sales/bod-follow-up">BOD Follow Up</Link>, 'bod_followup'));
        }
        if (hasPerm('PRODUCTION') && isRouteEnabled('/production-dashboard')) {
            reportChildren.push(getItem(<Link to="/production-dashboard">Dashboard Sản xuất</Link>, 'prod_dashboard'));
        }
        if ((hasPerm('PRODUCT') || hasPerm('PRODUCTION')) && PRINT_REPORT_ENABLED) {
            reportChildren.push(getItem(<Link to="/print-production">Báo cáo Gia công In {!isDesignInstalled && cloudBadge}</Link>, 'print-production'));
        }
        if (reportChildren.length > 0) {
            items.push(getItem('Báo cáo', 'sub_reports', <BarChartOutlined />, reportChildren));
        }

        // 3. Bán hàng (CRM & Orders)
        if (hasPerm('SALES')) {
            const salesChildren: MenuItem[] = [];
            if (isRouteEnabled('/sales/inbox')) salesChildren.push(getItem(<Link to="/sales/inbox">Việc cần xử lý</Link>, '/sales/inbox'));
            if (isRouteEnabled('/sales')) salesChildren.push(getItem(<Link to="/sales">Leads & Báo giá</Link>, 'crm_lead'));
            if (isRouteEnabled('/orders')) salesChildren.push(getItem(<Link to="/orders">Đơn Hàng (SO)</Link>, 'crm_order'));
            if (isRouteEnabled('/customers')) salesChildren.push(getItem(<Link to="/customers">Danh sách Khách hàng</Link>, 'cust'));
            if (isRouteEnabled('/sales/pricelist')) salesChildren.push(getItem(<Link to="/sales/pricelist">Bảng giá (Price List)</Link>, 'pl_page'));
            if (isRouteEnabled('/sales/promotions')) salesChildren.push(getItem(<Link to="/sales/promotions">Khuyến mãi</Link>, 'promotions'));
            if (isRouteEnabled('/sales/strategy')) salesChildren.push(getItem(<Link to="/sales/strategy">Chiến lược Sales</Link>, 'sales_strategy'));
            if (salesChildren.length > 0) {
                items.push(getItem('Bán hàng (CRM)', 'sub2', <TeamOutlined />, salesChildren));
            }
        }

        // 4. Kênh online: Social, Marketing, Website, Trợ lý AI — đặt cạnh Bán hàng
        if (hasPerm('MARKETING')) {
            const socialChildren: MenuItem[] = [
                getItem(<Link to="/social/channels">Quản lý Kênh {!isOmniInstalled && cloudBadge}</Link>, 'social_channels'),
                getItem(<Link to="/social/orders">Đơn hàng từ Sàn {!isOmniInstalled && cloudBadge}</Link>, 'social_orders'),
            ];
            items.push(getItem(
                <span>Kênh Bán Hàng Social {!isOmniInstalled && cloudBadge}</span>,
                'sub_social',
                <FacebookOutlined />,
                socialChildren
            ));
            items.push(getItem(
                <Link to="/marketing">Marketing {!isOmniInstalled && cloudBadge}</Link>,
                'marketing',
                <RocketOutlined />
            ));
        }
        if (hasPerm('PRODUCT')) {
            items.push(getItem(
                <span>CMS Website {!isWebsiteInstalled && cloudBadge}</span>,
                'sub_cms',
                <GlobalOutlined />,
                [
                    getItem(
                        <Link to="/website-products">Sản phẩm (Bán online) {!isWebsiteInstalled && cloudBadge}</Link>,
                        'web_prod'
                    ),
                ]
            ));
        }
        if (hasPerm('CHATBOT')) {
            items.push(getItem(
                <span>Trợ lý AI {!isAiInstalled && cloudBadge}</span>,
                'sub_chatbot',
                <MessageOutlined />,
                [
                    getItem(<Link to="/chatbot/inbox">Hộp thư hội thoại {!isAiInstalled && cloudBadge}</Link>, 'cb_inbox'),
                    getItem(<Link to="/chatbot/requests">Yêu cầu tư vấn {!isAiInstalled && cloudBadge}</Link>, 'cb_requests'),
                ]
            ));
        }

        // 5. Sản phẩm
        if (hasPerm('PRODUCT')) {
            items.push(getItem('Sản phẩm', 'sub_prod', <ShopOutlined />, [
                getItem(<Link to="/categories">Danh mục & Định giá</Link>, 'cat_page'),
                getItem(<Link to="/products">Sản phẩm (Lẻ)</Link>, '2'),
                getItem(<Link to="/combos">Combo sản phẩm</Link>, 'combo_page'),
                getItem(<Link to="/packing-specs">Quy cách đóng gói (Packing List)</Link>, 'packing_specs_page')
            ]));
        }

        // 6. Kho hàng & NCC
        const invAccess = getInventoryMenuAccess(currentUser, isRouteEnabled);
        if (invAccess.showSection) {
            const invChildren: MenuItem[] = [];
            if (invAccess.materials) invChildren.push(getItem(<Link to="/materials">Nguyên liệu</Link>, '3'));
            if (invAccess.suppliers) invChildren.push(getItem(<Link to="/suppliers">Nhà cung cấp (NPL)</Link>, 'supp'));
            if (hasPerm('INVENTORY')) {
                if (isRouteEnabled('/manufacturers')) invChildren.push(getItem(<Link to="/manufacturers">Nhà gia công</Link>, 'manu'));
                if (isRouteEnabled('/inventory')) invChildren.push(getItem(<Link to="/inventory">Nhập xuất kho</Link>, '4'));
                if (isRouteEnabled('/inventory/warehouses')) invChildren.push(getItem(<Link to="/inventory/warehouses">Danh mục kho</Link>, 'inv_warehouses'));
                if (isRouteEnabled('/inventory/opening-stock')) invChildren.push(getItem(<Link to="/inventory/opening-stock">Tồn đầu kỳ</Link>, 'inv_opening_stock'));
                if (isRouteEnabled('/inventory/stocktake')) invChildren.push(getItem(<Link to="/inventory/stocktake">Kiểm kê kho</Link>, 'inv_stocktake'));
                if (isRouteEnabled('/inventory/samples')) invChildren.push(getItem(<Link to="/inventory/samples">Kho hàng mẫu</Link>, 'inv_samples'));
            }
            if (invAccess.deliveries) invChildren.push(getItem(<Link to="/inventory/deliveries">Giao nhận</Link>, 'inv_deliveries'));
            if (invChildren.length > 0) {
                items.push(getItem('Kho hàng & NCC', 'sub1', <DropboxOutlined />, invChildren));
            }
        }

        // 7. Sản xuất (MRP) & Mua hàng
        const prodChildren: MenuItem[] = [];
        if (hasPerm('PRODUCTION') && isRouteEnabled('/planning')) {
            prodChildren.push(getItem(<Link to="/planning">Lập Kế Hoạch SX</Link>, 'plan'));
        }
        if (hasPerm('PURCHASE') && isRouteEnabled('/purchasing')) {
            prodChildren.push(getItem(<Link to="/purchasing">Đơn Mua Hàng & GC</Link>, 'po_page'));
        }
        if (hasPerm('PRODUCT') || hasPerm('PRODUCTION')) {
            prodChildren.push(
                getItem(
                    <Link to="/designs">Thiết kế In ấn & Thêu {!isDesignInstalled && cloudBadge}</Link>,
                    'designs_page'
                )
            );
        }
        if (hasPerm('PRODUCTION')) {
            if (isRouteEnabled('/routes')) prodChildren.push(getItem(<Link to="/routes">Định nghĩa Quy trình</Link>, 'route'));
            if (isRouteEnabled('/processes')) prodChildren.push(getItem(<Link to="/processes">DM Công Đoạn</Link>, 'proc_list'));
            if (isRouteEnabled('/qc')) prodChildren.push(getItem(<Link to="/qc">Kiểm Tra Chất Lượng</Link>, 'qc_page'));
        }
        if (prodChildren.length > 0) {
            items.push(getItem('Sản xuất (MRP)', '9', <DesktopOutlined />, prodChildren));
        }

        // 8. Tài chính
        if ((hasPerm('FINANCE') || canPayPayroll) && isRouteEnabled('/finance')) {
            items.push(getItem(<Link to="/finance">Tài chính (Thu/Chi)</Link>, 'finance', <BankOutlined />));
        }

        // 9. Nhân sự (HR)
        if (hasPerm('HR') && isRouteEnabled('/hr')) {
            items.push(getItem(<Link to="/hr">Nhân sự (HR)</Link>, '/hr', <IdcardOutlined />));
        }

        // 10. Công việc & Dự án
        if (isAuthenticated) {
            items.push(getItem(<Link to="/workspace">Công việc chung</Link>, '/workspace', <CalendarOutlined />));
            if (hasPerm('PROJECTS') && isRouteEnabled('/projects')) {
                items.push(getItem(<Link to="/projects">Quản lý Dự án</Link>, '/projects', <FolderOutlined />));
            }
        }

        // 11. Nhập liệu (Excel)
        if (canImport && isRouteEnabled('/upload')) {
            items.push(getItem(<Link to="/upload">Nhập liệu (Excel)</Link>, 'upload', <CloudUploadOutlined />));
        }

        // 12. Hệ thống
        if (hasPerm('USERS') || hasPerm('SYSTEM') || hasPerm('COST_FORMULA')) {
            const systemChildren: MenuItem[] = [];
            if (hasPerm('USERS')) {
                systemChildren.push(getItem(<Link to="/users">Danh sách User</Link>, 'user_list'));
                systemChildren.push(getItem(<Link to="/users/groups">Nhóm & Phân quyền</Link>, 'group_perm'));
                systemChildren.push(getItem(<Link to="/announcements">Thông báo nội bộ</Link>, 'announcements'));
            }
            if (hasPerm('SYSTEM') || hasPerm('COST_FORMULA')) {
                systemChildren.push(getItem(<Link to="/system/settings">Cài đặt hệ thống</Link>, 'sys_smtp'));
            }
            if (hasPerm('USERS')) {
                systemChildren.push(getItem(<Link to="/system/logs">Nhật ký hoạt động</Link>, 'sys_logs'));
                systemChildren.push(
                    getItem(
                        <Link to="/ai-dashboard">AI Dashboard {!isAiInstalled && cloudBadge}</Link>,
                        'ai_dash',
                        <RobotOutlined />
                    )
                );
            }

            if (canAccessRbacLog(currentUser)) {
                systemChildren.push(
                    getItem(<Link to="/system/rbac">Nhật ký RBAC</Link>, 'sys_rbac', <SafetyCertificateOutlined />)
                );
            }

            if (subscription) {
                systemChildren.push(
                    getItem(<Link to="/subscription">Gói dịch vụ</Link>, 'sys_subscription')
                );
            }

            items.push(getItem('Hệ thống', 'sub_sys', <SettingOutlined />, systemChildren));
        }

        // 13. Hướng dẫn & cá nhân — luôn ở cuối
        if (isAuthenticated) {
            items.push(getItem(<Link to="/help">Hướng dẫn sử dụng</Link>, '/help', <QuestionCircleOutlined />));
            if (import.meta.env.DEV) {
                items.push(getItem(<Link to="/docs">Dev Docs (Technical)</Link>, '/docs', <CodeOutlined />));
            }
            items.push(getItem(<Link to="/profile">Hồ sơ cá nhân</Link>, '/profile', <UserOutlined />));
        }

        return items;
    }, [permissions, currentUser, isAuthenticated, isEnabled, isAddonInstalled, subscription]);

    const userMenu = (
        <Menu items={[
            { key: '1', label: <span>Xin chào, <b>{currentUser?.full_name}</b></span>, icon: <UserOutlined /> },
            { key: 'change_pass', label: 'Đổi mật khẩu', icon: <SettingOutlined />, onClick: () => setIsChangePassOpen(true) },
            { key: '2', label: 'Đăng xuất', icon: <LogoutOutlined />, onClick: handleLogout, danger: true }
        ]} />
    );

    return (
        <Router>
            <PosRouteObserver onPathnameChange={setPathname} />
            <div
                style={
                    isPos && isAuthenticated
                        ? { height: '100dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }
                        : undefined
                }
            >
            {isDemo && (
                <Alert
                    message="Bản demo — dữ liệu tự reset mỗi đêm"
                    type="warning"
                    banner
                    closable={false}
                    style={{ textAlign: 'center', fontWeight: 'bold', flexShrink: 0 }}
                />
            )}
            <Routes>
                <Route path="/login" element={!isAuthenticated ? <LoginPage /> : <Navigate to="/" />} />
                <Route path="/forgot-password" element={<PasswordResetPage key="forgot" mode="forgot" />} />
                <Route path="/reset-password" element={<PasswordResetPage key="reset" mode="reset" />} />
                <Route path="/activate" element={<ActivatePage />} />
                <Route path="/portal/quote/:uuid" element={<PortalQuotePage />} />
                <Route path="/portal/po/:uuid" element={<PortalPurchasePage />} />
                <Route path="/portal/recruitment/:token" element={<PortalRecruitmentPage />} />
                <Route path="/portal/login" element={<PortalLoginPage />} />
                <Route path="/portal/supplier/:uuid" element={<PortalSupplierDashboard />} />
                <Route path="/portal/:slug" element={<PortalDashboardPage />} />

                <Route path="*" element={
                    isAuthenticated ? (
                        <Layout
                            style={{
                                ...(isPos ? { flex: 1, minHeight: 0 } : { minHeight: '100vh' }),
                                background: brandColors.creamLayout,
                            }}
                        >
                            {/* DESKTOP SIDER */}
                            {!isMobile && (
                                <Sider
                                    collapsible
                                    collapsed={collapsed}
                                    onCollapse={(value) => {
                                        autoCollapsedForPosRef.current = false;
                                        setCollapsed(value);
                                    }}
                                    style={{ background: brandColors.navy }}
                                >
                                    <div style={{ height: 32, margin: 16, background: 'rgba(255, 255, 255, 0.12)', textAlign: 'center', color: '#fff', lineHeight: '32px', fontWeight: 'bold', borderRadius: 8, letterSpacing: 1 }}>ERP4U</div>
                                    <Menu theme="dark" selectedKeys={[pathname]} mode="inline" items={menuItems} style={{ background: brandColors.navy }} />
                                </Sider>
                            )}

                            {/* MOBILE DRAWER MENU */}
                            {isMobile && (
                                <Drawer
                                    title={<span style={{ fontWeight: 'bold', color: brandColors.navy }}>ERP4U</span>}
                                    placement="left"
                                    onClose={() => setMobileMenuOpen(false)}
                                    afterOpenChange={open => {
                                        if (!open) mobileMenuTrigger.current?.focus();
                                    }}
                                    open={mobileMenuOpen}
                                    bodyStyle={{ padding: 0 }}
                                    width={260}
                                >
                                    <Menu
                                        theme="light"
                                        selectedKeys={[pathname]}
                                        mode="inline"
                                        items={menuItems}
                                        onClick={() => setMobileMenuOpen(false)} // Auto close on click
                                    />
                                </Drawer>
                            )}
                            <Layout style={{ ...(isPos ? { flex: 1, minHeight: 0, minWidth: 0 } : {}), background: brandColors.creamLayout }}>
                                <Header
                                    style={{
                                        padding: isPos ? (isMobile ? '0 12px' : '0 20px') : '0 24px',
                                        ...(isPos ? { flexShrink: 0, height: 56, lineHeight: '56px' } : {}),
                                        background: colorBgContainer,
                                        borderBottom: '1px solid rgba(39, 47, 114, 0.08)',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                    }}
                                >
                                    {/* MOBILE BURGER TRIGGER */}
                                    {isMobile ? (
                                        <Button ref={mobileMenuTrigger} type="text" icon={<MenuOutlined />}
                                            aria-label="Mở menu điều hướng" aria-expanded={mobileMenuOpen}
                                            onClick={() => setMobileMenuOpen(true)} style={{ fontSize: '18px', width: 46, height: 46 }} />
                                    ) : (
                                        <div /> // Spacer if needed or just justify-end
                                    )}

                                    <div style={{ display: 'flex', alignItems: 'center' }}>
                                        <SubscriptionTag />
                                        <div style={{ width: 12 }} />
                                        <LanguageSwitcher />
                                        <div style={{ width: 10 }} />
                                        <HeaderNotifications />
                                        <React.Suspense fallback={null}>
                                            <ContextHelpButton user={currentUser} />
                                        </React.Suspense>
                                        <div style={{ width: 20 }} />
                                        <Dropdown overlay={userMenu}>
                                            <div style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10 }}>
                                                <Avatar style={{ backgroundColor: '#87d068' }} icon={<UserOutlined />} />
                                            </div>
                                        </Dropdown>
                                    </div>
                                </Header>
                                <Content
                                    style={{
                                        margin: isPos ? 0 : (isMobile ? '16px 8px' : '0 16px'),
                                        // Chỉ chừa chỗ cho nút Copilot nổi khi gói AI bật (cùng điều kiện dựng CopilotPanel bên dưới).
                                        paddingBottom: isPos ? 0 : (hasAI ? (isMobile ? FLOATING_ACTION_SIZE : FLOATING_ACTION_SAFE_BOTTOM) : undefined),
                                        ...(isPos ? { flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } : {}),
                                        background: brandColors.creamLayout,
                                    }}
                                > {/* Less margin on mobile */}
                                    <div
                                        style={
                                            isPos
                                                ? { flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: 0, marginTop: 0, background: colorBgContainer }
                                                : { padding: isMobile ? 12 : 24, minHeight: 360, background: colorBgContainer, borderRadius: borderRadiusLG, marginTop: 16, border: '1px solid rgba(39, 47, 114, 0.06)' }
                                        }
                                    >
                                        <AnnouncementBanner />
                                        <React.Suspense fallback={<LoadingDisplay />}>
                                            <Routes>
                                                <Route path="/" element={renderRoute('/', <DashboardPage user={currentUser} />)} />
                                                {isEnabled(PackageKey.AI) && (
                                                    <Route path="/alerts" element={renderRoute('/alerts', <AlertsPage />)} />
                                                )}

                                                {canImport && <Route path="/upload" element={renderRoute('/upload', <UploadPage />)} />}

                                                {hasPerm('PRODUCT') && (
                                                    <>
                                                        <Route path="/products" element={renderRoute('/products', <ProductsPage />)} />
                                                        <Route path="/combos" element={renderRoute('/combos', <CombosPage />)} />
                                                        <Route path="/categories" element={renderRoute('/categories', <CategoriesPage />)} />
                                                        <Route path="/packing-specs" element={renderRoute('/packing-specs', <PackingSpecsPage />)} />
                                                        <Route path="/website-products" element={renderRoute('/website-products', <WebsiteProductsPage />)} />
                                                    </>
                                                )}

                                                {canAccessMaterials(currentUser) && (
                                                    <Route path="/materials" element={renderRoute('/materials', <MaterialsPage />)} />
                                                )}
                                                {canAccessSuppliers(currentUser) && (
                                                    <Route path="/suppliers" element={renderRoute('/suppliers', <SuppliersPage />)} />
                                                )}
                                                {hasPerm('INVENTORY') && (
                                                    <>
                                                        <Route path="/manufacturers" element={renderRoute('/manufacturers', <ManufacturersPage />)} />
                                                        <Route path="/inventory" element={renderRoute('/inventory', <InventoryPage />)} />
                                                        <Route path="/inventory/warehouses" element={renderRoute('/inventory/warehouses', <WarehousesPage />)} />
                                                        <Route path="/inventory/opening-stock" element={renderRoute('/inventory/opening-stock', <OpeningStockPage />)} />
                                                        <Route path="/inventory/stocktake" element={renderRoute('/inventory/stocktake', <StocktakePage />)} />
                                                        <Route path="/inventory/samples" element={renderRoute('/inventory/samples', <SampleInventoryPage />)} />
                                                    </>
                                                )}
                                                {canAccessDeliveries(currentUser) && (
                                                    <Route path="/inventory/deliveries" element={renderRoute('/inventory/deliveries', <DeliveriesManagementPage />)} />
                                                )}

                                                {hasPerm('SALES') && (
                                                    <>
                                                        <Route path="/sales/inbox" element={renderRoute('/sales/inbox', <SalesInboxPage />)} />
                                                        <Route path="/sales" element={renderRoute('/sales', <CrmPage />)} /> {/* CRM Page */}
                                                        <Route path="/sales/pos" element={renderRoute('/sales/pos', <PosPage />)} /> {/* <--- MỚI: Route POS */}
                                                        <Route path="/sales/strategy" element={renderRoute('/sales/strategy', <SalesStrategyDashboard />)} />
                                                        <Route path="/sales/bod" element={renderRoute('/sales/bod', <BodDashboard />)} />
                                                        <Route path="/sales/bod-follow-up" element={renderRoute('/sales/bod-follow-up', <BodFollowUpPage />)} />
                                                        <Route path="/orders" element={renderRoute('/orders', <SalesPage />)} />
                                                        <Route path="/orders/:id" element={renderRoute('/orders/:id', <OrderWorkspacePage />)} /> {/* <--- MỚI: Route cho trang Đơn hàng */}
                                                        <Route path="/quotes/new" element={renderRoute('/quotes/new', <QuoteComposerPage />)} />
                                                        <Route path="/quotes/:id" element={renderRoute('/quotes/:id', <QuoteComposerPage />)} />
                                                        <Route path="/customers" element={renderRoute('/customers', <CustomersPage />)} />
                                                        <Route path="/sales/pricelist" element={renderRoute('/sales/pricelist', <PriceListsPage />)} />
                                                        <Route path="/sales/promotions" element={renderRoute('/sales/promotions', <PromotionPage />)} />
                                                    </>
                                                )}

                                                {hasPerm('PURCHASE') && (
                                                    <Route path="/purchasing" element={renderRoute('/purchasing', <PurchasingPage />)} />
                                                )}

                                                {(hasPerm('PRODUCT') || hasPerm('PRODUCTION')) && (
                                                    <>
                                                        <Route path="/designs" element={renderRoute('/designs', <DesignManagementPage />)} />
                                                        {PRINT_REPORT_ENABLED && (
                                                            <Route path="/print-production" element={renderRoute('/print-production', <PrintReportDashboard />)} />
                                                        )}
                                                    </>
                                                )}

                                                {hasPerm('PRODUCTION') && (
                                                    <>
                                                        <Route path="/planning" element={renderRoute('/planning', <PlanningPage />)} />
                                                        <Route path="/routes" element={renderRoute('/routes', <ProductionRoutePage />)} />
                                                        <Route path="/processes" element={renderRoute('/processes', <ProcessesPage />)} />
                                                        <Route path="/qc" element={renderRoute('/qc', <QCPage />)} />
                                                        <Route path="/production-dashboard" element={renderRoute('/production-dashboard', <ProductionDashboardPage />)} />
                                                    </>
                                                )}

                                                {(hasPerm('FINANCE') || canPayPayroll) && (
                                                    <Route path="/finance" element={renderRoute('/finance',
                                                        hasPerm('FINANCE') ? <FinancePage /> : <PayrollPaymentsTab />,
                                                    )} />
                                                )}

                                                <Route path="/workspace" element={renderRoute('/workspace', <WorkSpacePage />)} />
                                                <Route path="/tasks" element={renderRoute('/tasks', <TasksPage />)} />
                                                <Route path="/workspace/discussions/:id" element={renderRoute('/workspace/discussions/:id', <DiscussionDetailPage />)} />
                                                {hasPerm('PROJECTS') && <>
                                                    <Route path="/projects" element={renderRoute('/projects', <ProjectsPage />)} />
                                                    <Route path="/projects/:id" element={renderRoute('/projects/:id', <ProjectDetailPage />)} />
                                                </>}
                                                <Route path="/help/:articleId?" element={renderRoute('/help', <HelpPage user={currentUser} />)} />
                                                {import.meta.env.DEV && DocsPage && (
                                                    <Route path="/docs" element={renderRoute('/docs', <DocsPage />)} />
                                                )}
                                                <Route path="/profile" element={renderRoute('/profile', <ProfilePage />)} />

                                                {hasPerm('HR') && (
                                                    <Route path="/hr" element={renderRoute('/hr', <HRPage />)} />
                                                )}

                                                {/* CHATBOT ROUTES */}
                                                {hasPerm('CHATBOT') && (
                                                    <>
                                                        <Route path="/chatbot/inbox" element={renderRoute('/chatbot/inbox', <ChatbotInboxPage />)} />
                                                        <Route path="/chatbot/inbox/:id" element={renderRoute('/chatbot/inbox/:id', <ChatbotInboxPage />)} />
                                                        <Route path="/chatbot/requests" element={renderRoute('/chatbot/requests', <ChatbotRequestsPage />)} />
                                                        <Route path="/chatbot/requests/:id" element={renderRoute('/chatbot/requests/:id', <ChatbotRequestsPage />)} />
                                                    </>
                                                )}

                                                {/* SOCIAL & MARKETING ROUTES */}
                                                {hasPerm('MARKETING') && (
                                                    <>
                                                        <Route path="/social/channels" element={renderRoute('/social/channels', <SocialChannelsPage />)} />
                                                        <Route path="/social/orders" element={renderRoute('/social/orders', <SocialOrdersPage />)} />
                                                        <Route path="/marketing" element={renderRoute('/marketing', <MarketingPage />)} />
                                                    </>
                                                )}

                                                {hasPerm('USERS') && (
                                                    <>
                                                        <Route path="/users" element={renderRoute('/users', <UsersPage />)} />
                                                        <Route path="/users/groups" element={renderRoute('/users/groups', <UserGroupsPage />)} />
                                                        <Route path="/announcements" element={renderRoute('/announcements', <AnnouncementsPage />)} />
                                                        <Route path="/system/logs" element={renderRoute('/system/logs', <ActivityLogPage />)} /> {/* <--- Activity Log Route */}
                                                        <Route path="/ai-dashboard" element={renderRoute('/ai-dashboard', <AiDashboardPage />)} />
                                                    </>
                                                )}

                                                {(hasPerm('SYSTEM') || hasPerm('COST_FORMULA')) && (
                                                    <Route path="/system/settings" element={renderRoute('/system/settings', <SystemSettingsPage />)} />
                                                )}
                                                {canAccessRbacLog(currentUser) && (
                                                    <Route path="/system/rbac" element={renderRoute('/system/rbac', <RbacLogPage />)} />
                                                )}

                                                {subscription && (
                                                    <Route path="/subscription" element={renderRoute('/subscription', <SubscriptionPage />)} />
                                                )}

                                                <Route path="*" element={<h2>Không tìm thấy trang hoặc bạn không có quyền truy cập.</h2>} />
                                            </Routes>
                                        </React.Suspense>
                                    </div>
                                </Content>
                                {!isPos && <Footer style={{ textAlign: 'center' }}>© {new Date().getFullYear()} ERP4U</Footer>}
                                {hasAI && <CopilotPanel hideFloatButton={hideCopilotFloat} />}
                            </Layout>
                        </Layout>
                    ) : (
                        <Navigate to="/login" />
                    )
                } />
            </Routes>
            <Modal
                title={`Đổi mật khẩu: ${currentUser?.username}`}
                open={isChangePassOpen}
                onCancel={() => {
                    setIsChangePassOpen(false);
                    passForm.resetFields();
                }}
                onOk={() => passForm.submit()}
            >
                <Form form={passForm} layout="vertical" onFinish={handleChangePass}>
                    <Form.Item
                        name="current_password"
                        label="Mật khẩu hiện tại"
                        rules={[{ required: true, message: 'Vui lòng nhập mật khẩu hiện tại' }]}
                    >
                        <Input.Password placeholder="Nhập mật khẩu hiện tại..." />
                    </Form.Item>
                    <Form.Item
                        name="password"
                        label="Mật khẩu mới"
                        extra="Ít nhất 8 ký tự, tối đa 72 byte UTF-8."
                        rules={[
                            { required: true, message: 'Vui lòng nhập mật khẩu mới' },
                            { min: 8, message: 'Mật khẩu mới phải có ít nhất 8 ký tự' },
                            {
                                validator: (_, value: string | undefined) => !value || new TextEncoder().encode(value).length <= 72
                                    ? Promise.resolve()
                                    : Promise.reject(new Error('Mật khẩu mới không được vượt quá 72 byte UTF-8.')),
                            },
                        ]}
                    >
                        <Input.Password placeholder="Nhập mật khẩu mới (tối thiểu 8 ký tự)..." />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
        </Router>
    );
};

const App: React.FC = () => {
    const isPublicRoute = typeof window !== 'undefined' && isPublicAppRoute(window.location.pathname);
    // Use the same session snapshot for initial state and the mount-time refresh.
    const [initialSession] = useState(() => typeof window !== 'undefined'
        ? readAppSession(window.location.pathname, localStorage)
        : null);
    const [currentUser, setCurrentUser] = useState<any>(() => {
        try {
            return initialSession ? JSON.parse(initialSession.user) : null;
        } catch {
            return null;
        }
    });
    const [isAuthenticated, setIsAuthenticated] = useState(Boolean(currentUser));
    const [permissions, setPermissions] = useState<any[]>(currentUser?.permissions || []);

    useEffect(() => {
        if (!initialSession) return;
        // P0.9: Auth refresh on mount
        api.get('/auth/me')
            .then(res => {
                if (res.data) {
                    localStorage.setItem('user', JSON.stringify(res.data));
                    setCurrentUser(res.data);
                    setPermissions(res.data.permissions || []);
                    window.dispatchEvent(new Event('erp4u:auth-updated'));
                }
            })
            .catch(err => {
                // Network error: giữ token cũ trong RAM/localStorage, KHÔNG redirect login
                // 401: api interceptor đã xử lý (xóa token, redirect)
                console.warn('[App] Failed to refresh auth info from /auth/me:', err?.message);
            });
    }, [initialSession]);

    return (
        <ConfigProvider theme={antdTheme} locale={viVN}>
            <EntitlementsProvider enabled={isAuthenticated && !isPublicRoute}>
                <SubscriptionProvider isAuthenticated={isAuthenticated && !isPublicRoute}>
                    <HelpContentProvider enabled={isAuthenticated && !isPublicRoute}>
                        <AppShell
                            isAuthenticated={isAuthenticated}
                            setIsAuthenticated={setIsAuthenticated}
                            currentUser={currentUser}
                            setCurrentUser={setCurrentUser}
                            permissions={permissions}
                            setPermissions={setPermissions}
                        />
                    </HelpContentProvider>
                </SubscriptionProvider>
            </EntitlementsProvider>
        </ConfigProvider>
    );
};

export default App;
