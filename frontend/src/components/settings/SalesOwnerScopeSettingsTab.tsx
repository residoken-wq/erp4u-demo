import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Space, Switch, Typography } from 'antd';
import api from '../../utils/api';

interface AssignmentAudit {
    unassignedCustomers: number;
    unassignedOrders: number;
}

export default function SalesOwnerScopeSettingsTab() {
    const [audit, setAudit] = useState<AssignmentAudit>();
    const [enabled, setEnabled] = useState(false);
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const [confirm, setConfirm] = useState(false);

    async function refresh() {
        setBusy(true);
        setError('');
        setAudit(undefined);
        try {
            const [auditResponse, configResponse] = await Promise.all([
                api.get<AssignmentAudit>('/system/sales-owner-scope/audit'),
                api.get<{ value?: string }>('/system/config/SALES_OWNER_SCOPE_ENABLED'),
            ]);
            setAudit(auditResponse.data);
            const value = configResponse.data.value?.trim().toLowerCase();
            setEnabled(value === 'true' || value === '1');
        } catch {
            setError('Không tải được kết quả rà soát hoặc cấu hình.');
        } finally {
            setBusy(false);
        }
    }

    useEffect(() => { void refresh(); }, []);

    async function save() {
        setBusy(true);
        setError('');
        try {
            await api.post('/system/config', {
                key: 'SALES_OWNER_SCOPE_ENABLED',
                value: String(!enabled),
            });
            setEnabled(!enabled);
            setConfirm(false);
        } catch {
            setError('Không lưu được cấu hình phạm vi.');
            setConfirm(false);
        } finally {
            setBusy(false);
        }
    }

    return (
        <Space direction="vertical" size="middle">
            <Typography.Title level={4}>Phạm vi theo người phụ trách</Typography.Title>
            {error && <Alert type="error" showIcon message={error} />}
            {audit && (
                <Alert
                    type={audit.unassignedCustomers || audit.unassignedOrders ? 'warning' : 'success'}
                    showIcon
                    message={<>Khách hàng chưa giao <b>{audit.unassignedCustomers}</b> · Báo giá và đơn bán chưa giao <b>{audit.unassignedOrders}</b></>}
                />
            )}
            <Button loading={busy} onClick={refresh}>Rà soát lại</Button>
            <Space>
                <Switch aria-label="Bật phạm vi theo người phụ trách" checked={enabled} disabled={!audit || busy} onChange={() => setConfirm(true)} />
                <Typography.Text>Bật phạm vi theo người phụ trách</Typography.Text>
            </Space>
            <Modal
                open={confirm}
                title={enabled ? 'Tắt phạm vi người phụ trách?' : 'Bật phạm vi người phụ trách?'}
                onOk={save}
                onCancel={() => setConfirm(false)}
                confirmLoading={busy}
                okText="Xác nhận"
                cancelText="Hủy"
            >
                {enabled
                    ? 'Quyền xem sẽ áp dụng theo quyền phân hệ.'
                    : 'Nhân viên chỉ xem hồ sơ đã giao cho mình. Nhóm có quyền Xem toàn phạm vi bán hàng tiếp tục thấy hồ sơ chưa giao.'}
            </Modal>
        </Space>
    );
}
