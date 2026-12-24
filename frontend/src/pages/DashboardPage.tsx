import React, { useEffect, useState } from 'react';
import { Skeleton, Grid } from 'antd';
import api from '../utils/api';
import LeadCareModal from '../components/crm/LeadCareModal';
import { DashboardDataProvider, useDashboardData } from '../dashboard/dashboardData';
import { WIDGETS } from '../dashboard/widgets';
import { WIDGET_META_BY_KEY } from '../dashboard/widgetMeta';
import { resolveVisibleItems, columnSpan, itemMinHeight, DASHBOARD_GRID_MARGIN } from '../dashboard/resolveLayout';
import { FALLBACK_DASHBOARD_LAYOUT } from '../dashboard/defaultLayout';
import type { DashboardLayout, DashboardLayoutResponse } from '../dashboard/types';

/** Render bố cục (lưới 12 cột tĩnh). Widget người xem thiếu quyền không được render. */
const DashboardGrid: React.FC<{ layout: DashboardLayout; useLayoutHeight?: boolean }> = ({ layout, useLayoutHeight }) => {
    const { hasPerm, loadingStats } = useDashboardData();
    const screens = Grid.useBreakpoint();
    const bp = { md: !!screens.md, sm: !!screens.sm };
    const items = resolveVisibleItems(layout, WIDGET_META_BY_KEY, hasPerm);

    return (
        <Skeleton loading={loadingStats} active>
            <div
                data-testid="dashboard-grid"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gridAutoFlow: 'row dense', columnGap: useLayoutHeight ? DASHBOARD_GRID_MARGIN : 16, rowGap: useLayoutHeight ? DASHBOARD_GRID_MARGIN : 24 }}
            >
                {items.map((it) => {
                    const Widget = WIDGETS[it.widget]?.Component;
                    if (!Widget) return null;
                    return (
                        <div key={it.i} data-widget={it.widget} style={{ gridColumn: `span ${columnSpan(it.w, bp)}`, minWidth: 0, ...(useLayoutHeight ? { minHeight: itemMinHeight(it.h) } : {}) }}>
                            <Widget />
                        </div>
                    );
                })}
            </div>
        </Skeleton>
    );
};

const DashboardPage: React.FC = () => {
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
