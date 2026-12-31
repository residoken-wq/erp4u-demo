import { useEffect, useState } from 'react';
import { Button, Card, Space } from 'antd';
import { Link } from 'react-router-dom';
import { useEntitlements } from '../../hooks/useEntitlements';
import api from '../../utils/api';
import { hasPermission, type UserWithPermissions } from '../../utils/permissions';
import { loadSetupProgress, setupStorageKey, type Checklist } from './setupSteps';

export default function SetupProgress({ user }: { user?: UserWithPermissions | null }) {
    const { loading, isEnabled } = useEntitlements();
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const canView = hasPermission(user, 'SYSTEM', 'view');
    const id = user?.id;

    useEffect(() => {
        if (loading || !canView || id == null) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            const config = { signal: controller.signal, silent: true };
            const result = await loadSetupProgress(id, canView, isEnabled, async () =>
                (await api.get<Checklist>('/system/setup-checklist', config)).data);
            if (!controller.signal.aborted) setProgress(result);
        }, 0);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [loading, canView, id, isEnabled]);

    if (!progress || loading || !canView || id == null) return null;
    const hide = () => {
        setProgress(null);
        try { localStorage.setItem(setupStorageKey(id), '1'); } catch { /* Bộ nhớ bị chặn */ }
    };
    return (
        <Card size="small" style={{ marginBottom: 16 }}>
            <Space wrap>
                <strong>Bắt đầu sử dụng: {progress.done}/{progress.total} bước</strong>
                <Link to="/help?tab=setup">Xem các bước</Link>
                <Button size="small" type="text" onClick={hide}>Ẩn</Button>
            </Space>
        </Card>
    );
}
