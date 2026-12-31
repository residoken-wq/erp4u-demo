import React, { useEffect, useState } from 'react';
import { Skeleton, Grid } from 'antd';
import api from '../utils/api';
import SetupProgress from '../components/help/SetupProgress';
import type { UserWithPermissions } from '../utils/permissions';
import LeadCareModal from '../components/crm/LeadCareModal';
import { DashboardDataProvider, useDashboardData } from '../dashboard/dashboardData';
import { WIDGETS } from '../dashboard/widgets';
import { WIDGET_META_BY_KEY } from '../dashboard/widgetMeta';
import { resolveVisibleItems, columnSpan, itemMinHeight, placementStyle, groupItemsByRow, hasOverlap, DASHBOARD_GRID_MARGIN, DASHBOARD_ROW_HEIGHT } from '../dashboard/resolveLayout';
import { FALLBACK_DASHBOARD_LAYOUT } from '../dashboard/defaultLayout';
import type { DashboardLayout, DashboardLayoutResponse } from '../dashboard/types';

/** Render bố cục (lưới 12 cột tĩnh). Widget người xem thiếu quyền không được render. */
const DashboardGrid: React.FC<{ layout: DashboardLayout; useLayoutHeight?: boolean }> = ({ layout, useLayoutHeight }) => {
    const { hasPerm, loadingStats } = useDashboardData();
    const screens = Grid.useBreakpoint();
    const bp = { md: !!screens.md, sm: !!screens.sm };
    const items = resolveVisibleItems(layout, WIDGET_META_BY_KEY, hasPerm);

    const renderItem = (it: DashboardLayout['items'][number], style: React.CSSProperties) => {
        const Widget = WIDGETS[it.widget]?.Component;
        if (!Widget) return null;
        return (
            <div key={it.i} data-widget={it.widget} style={{ minWidth: 0, ...style }}>
                <Widget />
            </div>
        );
    };

    // Bố cục vai trò trên desktop: đặt đúng toạ độ (widget bị lọc quyền để trống chỗ, không dồn).
    if (useLayoutHeight && bp.md && !hasOverlap(items)) {
        return (
            <Skeleton loading={loadingStats} active>
                <div
                    data-testid="dashboard-grid"
                    style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gridAutoRows: `minmax(${DASHBOARD_ROW_HEIGHT}px, auto)`, gap: DASHBOARD_GRID_MARGIN }}
                >
                    {items.map((it) => renderItem(it, placementStyle(it)))}
                </div>
            </Skeleton>
        );
    }

    // Bố cục vai trò trên mobile/tablet (hoặc desktop khi dữ liệu bị chồng widget): một cột theo thứ tự (y, x).
    if (useLayoutHeight) {
        return (
            <Skeleton loading={loadingStats} active>
                <div
                    data-testid="dashboard-grid"
                    style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', columnGap: DASHBOARD_GRID_MARGIN, rowGap: DASHBOARD_GRID_MARGIN }}
                >
                    {items.map((it) => renderItem(it, { gridColumn: `span ${columnSpan(it.w, bp)}`, minHeight: itemMinHeight(it.h) }))}
                </div>
            </Skeleton>
        );
    }

    // Bố cục mặc định: mỗi hàng (theo y) một lưới 12 cột riêng; hàng rỗng sau lọc quyền bị bỏ.
    return (
        <Skeleton loading={loadingStats} active>
            <div data-testid="dashboard-grid" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                {groupItemsByRow(items).map((row) => (
                    <div key={row[0].y} data-grid-row={row[0].y} style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', columnGap: 16, rowGap: 24 }}>
                        {row.map((it) => renderItem(it, { gridColumn: `span ${columnSpan(it.w, bp)}` }))}
                    </div>
                ))}
            </div>
        </Skeleton>
    );
};

const DashboardPage: React.FC<{ user?: UserWithPermissions | null }> = ({ user }) => {
    const [layout, setLayout] = useState<DashboardLayout>(FALLBACK_DASHBOARD_LAYOUT);
    const [customLayout, setCustomLayout] = useState(false);
    const [leadCareOpen, setLeadCareOpen] = useState(false);
    const [selectedLeadId, setSelectedLeadId] = useState<number | null>(null);

    useEffect(() => {
        let alive = true;
        api.get<DashboardLayoutResponse>('/system/dashboard-layouts/me')
            .then((res) => {
                // Chỉ dùng bố cục tuỳ biến theo vai trò; mặc định giữ bản FE (giống giao diện cũ).
                if (alive && res.data?.source === 'role' && Array.isArray(res.data.layout?.items)) {
                    setLayout(res.data.layout);
                    setCustomLayout(true);
                }
            })
            .catch(() => { /* lỗi → giữ bố cục mặc định */ });
        return () => { alive = false; };
    }, []);

    return (
        <div style={{ padding: '0 0 24px' }}>
            <SetupProgress key={user?.id} user={user} />
            <DashboardDataProvider
                onOpenLead={(id) => {
                    setSelectedLeadId(id);
                    setLeadCareOpen(true);
                }}
            >
                <DashboardGrid layout={layout} useLayoutHeight={customLayout} />
            </DashboardDataProvider>

            <LeadCareModal
                visible={leadCareOpen}
                onClose={() => {
                    setLeadCareOpen(false);
                    setSelectedLeadId(null);
                }}
                initialCustomerId={selectedLeadId || undefined}
            />
        </div>
    );
};

export default DashboardPage;
