import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Card, List, Space, Spin, Tag, message } from 'antd';
import { getRoutePackage } from '../../config/packages';
import { useEntitlements } from '../../hooks/useEntitlements';
import api from '../../utils/api';
import { hasPermission, type UserWithPermissions } from '../../utils/permissions';

type ManualStep = 'users' | 'warehouses' | 'openingStock' | 'smtp';
type Confirmation = { done: boolean; updatedAt: string; updatedBy: number };
type Checklist = {
    company: boolean;
    catalog: boolean;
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
        links: [['Nhập xuất kho', '/inventory', 'INVENTORY']] },
    { id: 'openingStock', title: 'Tồn đầu kỳ', detail: 'Xác nhận số tồn tại thời điểm chuyển đổi.',
        links: [['Nhập xuất kho', '/inventory', 'INVENTORY']] },
    { id: 'smtp', title: 'Email (SMTP)', detail: 'Xác nhận gửi email thử thành công.',
        links: [['Cấu hình SMTP', '/system/settings?tab=email', 'SYSTEM']] },
] as const;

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
        <Card title="Checklist triển khai">
            {loadError && <Alert type="error" message="Không thể tải checklist"
                action={<Button onClick={() => setAttempt(value => value + 1)}>Thử lại</Button>} />}
            {!data && !loadError && <Spin />}
            {data && <List dataSource={[...steps]} renderItem={step => {
                const id = step.id;
                const manualId = id === 'company' || id === 'catalog' ? undefined : id;
                const confirmation = manualId ? data.confirmations[manualId] : null;
                const done = id === 'company' || id === 'catalog' ? data[id] : confirmation?.done === true;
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
