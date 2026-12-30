import { formatVnDateTime } from '../utils/dateUtils';
import { salesOrderStatus } from '../utils/salesOrderStatus';
import usePermission from '../hooks/usePermission';
import React, { useState } from 'react';
import { isCurrentRequest } from '../utils/requestGuard';
import { Checkbox, List, Tag, Progress, Button, Input, message, Collapse, Tooltip, Spin, Empty } from 'antd';
import { PlusOutlined, DeleteOutlined, CheckCircleOutlined, ClockCircleOutlined, SyncOutlined, UserOutlined } from '@ant-design/icons';
import api from '../utils/api';
import dayjs from 'dayjs';
import { getSalesOrderStatusMeta } from '../utils/salesOrderDetailHelpers';

interface ChecklistItem {
    id: number;
    task_code: string;
    task_name: string;
    stage: string;
    is_completed: boolean;
    completed_at?: string;
    completed_by?: string;
    assigned_to_name?: string;
    assignee_name?: string;
    assigned_to?: { full_name?: string; username?: string } | null;
    due_date?: string;
    note?: string;
    sort_order: number;
}

interface ChecklistData {
    id: number;
    order_id: number;
    items: ChecklistItem[];
    progress: {
        total: number;
        completed: number;
        percent: number;
    };
}

interface Props {
    orderId: number;
    orderStatus?: string;
    assigneeName?: string;
    onRefresh?: () => void;
}

const STAGE_LABELS: Record<string, { label: string; color: string }> = {
    QUOTATION: { label: 'Báo giá', color: 'blue' },
    SO_PENDING: { label: 'Chờ xác nhận', color: 'orange' },
    SO_CONFIRMED: { label: 'Đã xác nhận', color: 'blue' },
    SAMPLE_APPROVED: { label: 'Đã duyệt mẫu SX', color: 'cyan' },
    DEPOSITED: { label: 'Đã đặt cọc', color: 'purple' },
    PLANNED: { label: 'Đã lập kế hoạch', color: 'geekblue' },
    IN_PRODUCTION: { label: 'Sản xuất', color: 'purple' },
    MANUFACTURING_COMPLETED: { label: 'Hoàn thành SX', color: 'gold' },
    PARTIAL_DELIVERY: { label: 'Giao 1 phần', color: 'cyan' },
    DELIVERED: { label: 'Đã giao', color: 'green' },
    COMPLETED: { label: 'Hoàn thành', color: 'cyan' },
    CANCELLED: { label: 'Đã hủy', color: 'red' },
    CUSTOM: { label: 'Tùy chỉnh', color: 'magenta' },
};

const SalesChecklistPanel: React.FC<Props> = ({ orderId, orderStatus, assigneeName, onRefresh }) => {
    const canUpdate = usePermission('SALES', 'update');
    const canDelete = usePermission('SALES', 'delete');
    const [checklist, setChecklist] = useState<ChecklistData | null>(null);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const request = React.useRef(0);
    const activeOrder = React.useRef<Props['orderId'] | null>(null);
    const [newTaskName, setNewTaskName] = useState('');
    const [addingTask, setAddingTask] = useState(false);

    const fetchChecklist = async () => {
        if (!orderId || activeOrder.current !== orderId) return;
        const turn = ++request.current;
        setChecklist(null);
        setFailed(false);
        setLoading(true);
        try {
            const res = await api.get(`/sales/${orderId}/checklist`);
            if (isCurrentRequest(turn, request.current)) setChecklist(res.data);
        } catch {
            if (isCurrentRequest(turn, request.current)) setFailed(true);
        } finally {
            if (isCurrentRequest(turn, request.current)) setLoading(false);
        }
    };

    React.useLayoutEffect(() => {
        activeOrder.current = orderId;
        void fetchChecklist();
        return () => { activeOrder.current = null; ++request.current; };
    }, [orderId]);

    const handleToggle = async (itemId: number) => {
        if (loading || !canUpdate) return;
        try {
            await api.post(`/sales/${orderId}/checklist/toggle/${itemId}`);
            fetchChecklist();
        } catch (err) {
            message.error('Không thể cập nhật');
        }
    };

    const handleAddTask = async () => {
        if (loading || !canUpdate || !newTaskName.trim()) return;
        setAddingTask(true);
        try {
            await api.post(`/sales/${orderId}/checklist/add`, {
                task_name: newTaskName.trim()
            });
            setNewTaskName('');
            fetchChecklist();
            message.success('Đã thêm task');
        } catch (err) {
            message.error('Thêm task thất bại');
        } finally {
            setAddingTask(false);
        }
    };

    const handleDeleteTask = async (itemId: number) => {
        if (loading || !canDelete) return;
        try {
            await api.delete(`/sales/${orderId}/checklist/${itemId}`);
            fetchChecklist();
            message.success('Đã xóa');
        } catch (err: any) {
            message.error(err?.response?.data?.message || 'Không thể xóa task hệ thống');
        }
    };

    const handleSyncStatus = async () => {
        if (loading || !canUpdate || !orderStatus) return;
        try {
            await api.post(`/sales/${orderId}/checklist/sync`, { status: orderStatus });
            fetchChecklist();
            message.success('Đã đồng bộ checklist');
        } catch (err) {
            message.error('Đồng bộ thất bại');
        }
    };

    if (loading) {
        return <Spin tip="Đang tải checklist..." />;
    }
    if (failed) {
        return <Empty description="Không tải được checklist.">
            <Button onClick={() => void fetchChecklist()}>Thử lại</Button>
        </Empty>;
    }

    if (!checklist || !checklist.items || checklist.items.length === 0) {
        return (
            <div style={{ textAlign: 'center', padding: 20 }}>
                <Empty description="Chưa có checklist" />
                {canUpdate && orderStatus && (
                    <Button type="primary" onClick={handleSyncStatus} icon={<SyncOutlined />} style={{ marginTop: 16 }}>
                        Tạo checklist cho đơn hàng
                    </Button>
                )}
            </div>
        );
    }

    // Group items by stage
    const groupedByStage = checklist.items.reduce((acc, item) => {
        if (!acc[item.stage]) acc[item.stage] = [];
        acc[item.stage].push(item);
        return acc;
    }, {} as Record<string, ChecklistItem[]>);

    const stageOrder = ['QUOTATION', 'SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED', 'PLANNED', 'IN_PRODUCTION', 'MANUFACTURING_COMPLETED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED', 'CUSTOM'];
    const orderStatusLabel = getSalesOrderStatusMeta(orderStatus).label;

    return (
        <div style={{ padding: '0 8px' }}>
            {/* Progress Bar */}
            <div style={{ marginBottom: 12 }}>
                <Progress
                    percent={checklist.progress.percent}
                    format={() => `${checklist.progress.completed}/${checklist.progress.total}`}
                    status={checklist.progress.percent === 100 ? 'success' : 'active'}
                    strokeColor={{ '0%': '#108ee9', '100%': '#87d068' }}
                />
            </div>

            {/* Sync Button & Assignee */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                {canUpdate && orderStatus ? (
                    <Button
                        size="small"
                        icon={<SyncOutlined />}
                        onClick={handleSyncStatus}
                    >
                        Đồng bộ theo trạng thái ({orderStatusLabel})
                    </Button>
                ) : <span />}
                {assigneeName && (
                    <span style={{ fontSize: 12, color: '#595959' }}>
                        <UserOutlined style={{ marginRight: 4 }} />
                        Phụ trách đơn: <b>{assigneeName}</b>
                    </span>
                )}
            </div>

            {/* Checklist by Stage */}
            <Collapse defaultActiveKey={stageOrder} ghost>
                {stageOrder.map(stage => {
                    const items = groupedByStage[stage];
                    if (!items || items.length === 0) return null;

                    const stageInfo = STAGE_LABELS[stage] || salesOrderStatus(stage);
                    const stageCompleted = items.filter(i => i.is_completed).length;

                    return (
                        <Collapse.Panel
                            key={stage}
                            header={
                                <span>
                                    <Tag color={stageInfo.color}>{stageInfo.label}</Tag>
                                    <span style={{ fontSize: 12, color: '#888' }}>
                                        ({stageCompleted}/{items.length})
                                    </span>
                                </span>
                            }
                        >
                            <List
                                size="small"
                                dataSource={items}
                                renderItem={(item) => (
                                    <List.Item
                                        style={{
                                            padding: '8px 0',
                                            opacity: item.is_completed ? 0.6 : 1,
                                            textDecoration: item.is_completed ? 'line-through' : 'none'
                                        }}
                                        actions={[
                                            canDelete && item.task_code.startsWith('CUSTOM_') && (
                                                <Tooltip title="Xóa">
                                                    <Button
                                                        size="small"
                                                        danger
                                                        type="text"
                                                        icon={<DeleteOutlined />}
                                                        onClick={() => handleDeleteTask(item.id)}
                                                    />
                                                </Tooltip>
                                            )
                                        ].filter(Boolean)}
                                    >
                                        <Checkbox
                                            checked={item.is_completed}
                                            disabled={!canUpdate}
                                            onChange={() => handleToggle(item.id)}
                                            style={{ marginRight: 8 }}
                                        />
                                        <span style={{ flex: 1 }}>
                                            {item.task_name}
                                            {(item.assigned_to?.full_name || item.assigned_to?.username || item.assigned_to_name || item.assignee_name) && (
                                                <span style={{ fontSize: 11, color: '#1677ff', marginLeft: 8 }}>
                                                    <UserOutlined /> {item.assigned_to?.full_name || item.assigned_to?.username || item.assigned_to_name || item.assignee_name}
                                                </span>
                                            )}
                                            {item.is_completed && item.completed_by && (
                                                <span style={{ fontSize: 11, color: '#52c41a', marginLeft: 8 }}>
                                                    <CheckCircleOutlined /> {item.completed_by}
                                                    {item.completed_at && ` (${formatVnDateTime(item.completed_at, '-', 'DD/MM HH:mm')})`}
                                                </span>
                                            )}
                                            {item.due_date && (
                                                <span style={{ fontSize: 11, color: item.is_completed ? '#8c8c8c' : '#faad14', marginLeft: 8 }}>
                                                    <ClockCircleOutlined /> Hạn: {dayjs(item.due_date).format('DD/MM/YYYY')}
                                                </span>
                                            )}
                                        </span>
                                    </List.Item>
                                )}
                            />
                        </Collapse.Panel>
                    );
                })}
            </Collapse>

            {/* Add Custom Task */}
            <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
                <Input
                    placeholder="Thêm task tùy chỉnh..."
                    disabled={!canUpdate}
                    value={newTaskName}
                    onChange={(e) => setNewTaskName(e.target.value)}
                    onPressEnter={handleAddTask}
                    style={{ flex: 1 }}
                />
                <Button
                    type="primary"
                    icon={<PlusOutlined />}
                    disabled={!canUpdate}
                    onClick={handleAddTask}
                    loading={addingTask}
                >
                    Thêm
                </Button>
            </div>
        </div>
    );
};

export default SalesChecklistPanel;
