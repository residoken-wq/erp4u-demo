import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Card, List, Space, Spin, Tag, message } from 'antd';
import { getRoutePackage } from '../../config/packages';
import { useEntitlements } from '../../hooks/useEntitlements';
import api from '../../utils/api';
import { hasPermission, type UserWithPermissions } from '../../utils/permissions';

import { setupSteps, type Checklist, type Confirmation, type ManualStep } from './setupSteps';

export default function SetupChecklist({ user, canUpdate }: { user?: UserWithPermissions | null; canUpdate: boolean }) {
    const { isEnabled } = useEntitlements();
    const [data, setData] = useState<Checklist>();
    const [attempt, setAttempt] = useState(0);
    const [loadError, setLoadError] = useState(false);
    const [saving, setSaving] = useState<ManualStep>();

    useEffect(() => {
        let current = true;
        setLoadError(false);
        api.get<Checklist>('/system/setup-checklist')
            .then(response => { if (current) setData(response.data); })
            .catch(() => { if (current) setLoadError(true); });
        return () => { current = false; };
    }, [attempt]);

    const confirm = async (id: ManualStep, done: boolean) => {
        if (!canUpdate || saving) return;
        setSaving(id);
        try {
            const response = await api.patch<Confirmation>(`/system/setup-checklist/${id}`, { done });
            setData(current => current && ({
                ...current, confirmations: { ...current.confirmations, [id]: response.data },
            }));
        } catch {
            message.error('Không thể lưu trạng thái triển khai');
        } finally {
            setSaving(undefined);
        }
    };

    return (
        <Card title="Bắt đầu">
            {loadError && <Alert type="error" message="Không thể tải checklist"
                action={<Button onClick={() => setAttempt(value => value + 1)}>Thử lại</Button>} />}
            {!data && !loadError && <Spin />}
            {data && <List dataSource={setupSteps(data, isEnabled)} renderItem={step => {
                const { manualId, done } = step;
                const confirmation = manualId ? data.confirmations[manualId] : null;
                return (
                    <List.Item>
                        <Space direction="vertical" size={4} style={{ width: '100%' }}>
                            <Space wrap>
                                <strong>{step.title}</strong>
                                <Tag color={done ? 'green' : 'default'}>{done ? 'Hoàn thành' : 'Chưa hoàn thành'}</Tag>
                                {manualId && canUpdate && (
                                    <Button size="small" loading={saving === manualId}
                                        disabled={!!saving} onClick={() => void confirm(manualId, !done)}>
                                        {done ? 'Bỏ đánh dấu' : 'Đánh dấu hoàn thành'}
                                    </Button>
                                )}
                            </Space>
                            <span>{step.detail}</span>
                            {confirmation && <span>Cập nhật {new Date(confirmation.updatedAt).toLocaleString('vi-VN')} · ID người dùng {confirmation.updatedBy}</span>}
                            <Space wrap>
                                {step.links.filter(([, path, module]) =>
                                    isEnabled(getRoutePackage(path.split('?')[0])) &&
                                    hasPermission(user, module, 'view')
                                ).map(([label, path]) => <Link key={path} to={path}>{label}</Link>)}
                            </Space>
                        </Space>
                    </List.Item>
                );
            }} />}
        </Card>
    );
}
