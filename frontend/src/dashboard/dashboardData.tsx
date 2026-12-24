import React, { createContext, useContext, useEffect, useState } from 'react';
import api from '../utils/api';
import { hasPermission } from '../utils/permissions';

export interface DashboardData {
    user: any;
    hasPerm: (moduleCode: string) => boolean;
    stats: any;
    recentLogs: any[];
    myTasks: any[];
    incompleteLeads: any[];
    loadingStats: boolean;
    loadingLogs: boolean;
    loadingTasks: boolean;
    loadingLeads: boolean;
    openLead: (id: number) => void;
}

const DashboardDataContext = createContext<DashboardData | null>(null);

export const useDashboardData = (): DashboardData => {
    const ctx = useContext(DashboardDataContext);
    if (!ctx) throw new Error('useDashboardData phải nằm trong DashboardDataProvider');
    return ctx;
};

/** Tải dữ liệu dùng chung cho các widget — giữ nguyên các lời gọi API và điều kiện quyền của DashboardPage cũ. */
export const DashboardDataProvider: React.FC<{ onOpenLead: (id: number) => void; children: React.ReactNode }> = ({ onOpenLead, children }) => {
    const [stats, setStats] = useState<any>(null);
    const [recentLogs, setRecentLogs] = useState<any[]>([]);
    const [myTasks, setMyTasks] = useState<any[]>([]);
    const [incompleteLeads, setIncompleteLeads] = useState<any[]>([]);
    const [loadingStats, setLoadingStats] = useState(true);
    const [loadingTasks, setLoadingTasks] = useState(true);
    const [loadingLeads, setLoadingLeads] = useState(true);
    const [loadingLogs, setLoadingLogs] = useState(true);

    const userStr = localStorage.getItem('user');
    const user = userStr ? JSON.parse(userStr) : null;
    const hasPerm = (moduleCode: string) => hasPermission(user, moduleCode, 'view');

    useEffect(() => {
        let isMounted = true;

        api.get('/system/dashboard/stats')
            .then((res) => { if (isMounted) setStats(res.data); })
            .catch((e) => console.error('Stats load error:', e))
            .finally(() => { if (isMounted) setLoadingStats(false); });

        // Nhật ký: chỉ tải khi có quyền USERS
        if (hasPerm('USERS')) {
            api.get('/system/logs?limit=5')
                .then((res) => {
                    if (isMounted) {
                        const data = res.data?.data || res.data || [];
                        setRecentLogs(Array.isArray(data) ? data : []);
                    }
                })
                .catch((e) => console.error('Logs load error:', e))
                .finally(() => { if (isMounted) setLoadingLogs(false); });
        } else {
            setLoadingLogs(false);
            setRecentLogs([]);
        }

        const userId = user?.id;
        const taskUrl = userId
            ? `/tasks?assigned_to_id=${userId}&status_not=DONE&limit=5`
            : '/tasks?status_not=DONE&limit=5';
        api.get(taskUrl)
            .then((res) => {
                if (!isMounted) return;
                const allTasks = res.data?.data || res.data || [];
                const filtered = Array.isArray(allTasks)
                    ? allTasks.filter((t: any) =>
                        t.status !== 'DONE' && (!userId || t.assigned_to_id === userId || t.assignee_id === userId || t.assigned_to?.id === userId || t.assignee?.id === userId)
                    )
                    : [];
                setMyTasks(filtered.slice(0, 5));
            })
            .catch(() => { if (isMounted) setMyTasks([]); })
            .finally(() => { if (isMounted) setLoadingTasks(false); });

        // Leads: chỉ tải khi có quyền SALES
        if (hasPerm('SALES')) {
            api.get('/customers?type=LEAD&limit=5&compact=true')
                .then((res) => {
                    if (!isMounted) return;
                    const allCustomers = res.data?.data || res.data || [];
                    const leads = Array.isArray(allCustomers)
                        ? allCustomers.filter((c: any) =>
                            c.type === 'LEAD' && (!c.orders || c.orders.length === 0 || c.orders.every((o: any) => o.status === 'QUOTATION'))
                        )
                        : [];
                    setIncompleteLeads(leads.slice(0, 5));
                })
                .catch(() => { if (isMounted) setIncompleteLeads([]); })
                .finally(() => { if (isMounted) setLoadingLeads(false); });
        } else {
            setLoadingLeads(false);
            setIncompleteLeads([]);
        }

        return () => { isMounted = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const value: DashboardData = {
        user, hasPerm, stats, recentLogs, myTasks, incompleteLeads,
        loadingStats, loadingLogs, loadingTasks, loadingLeads, openLead: onOpenLead,
    };
    return <DashboardDataContext.Provider value={value}>{children}</DashboardDataContext.Provider>;
};
