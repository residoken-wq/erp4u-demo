import React, { useEffect, useState } from 'react';
import { Button, Steps, Card, Spin, message, Space, Tag, Popconfirm } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import {
    WorkOrderItem,
    getCurrentStepIndex,
    getWorkOrderStepAntdStatus,
    normalizeWorkOrders,
    sortWorkOrderSteps,
} from './productionStatusHelpers';

interface ProductionStatusTabProps {
    planId: number;
    onCreateProductionOrder?: () => void;
}

const ProductionStatusTab: React.FC<ProductionStatusTabProps> = ({ planId, onCreateProductionOrder }) => {
    const { canView, canCreate, canUpdate, canDelete } = usePermission('PRODUCTION');
    const [loading, setLoading] = useState(false);
    const [workOrders, setWorkOrders] = useState<WorkOrderItem[]>([]);

    const fetchData = async () => {
        if (!planId || !canView) {
            setWorkOrders([]);
            return;
        }
        setLoading(true);
        try {
            const res = await api.get(`/production/work-orders/plan/${planId}`);
            setWorkOrders(normalizeWorkOrders(res.data));
        } catch (error) {
            console.error('Failed to load production status', error);
            setWorkOrders([]);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (planId && canView) {
            fetchData();
        } else {
            setWorkOrders([]);
        }
    }, [planId, canView]);

    const handleUpdateStepStatus = async (stepId: number, currentStatus: string) => {
        const nextStatus = currentStatus === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED';
        try {
            await api.put(`/production/steps/${stepId}/status`, { status: nextStatus });
            message.success('Cập nhật trạng thái thành công');
            fetchData();
        } catch (error: any) {
            message.error(error?.response?.data?.message || 'Cập nhật thất bại');
        }
    };

    const handleDeleteStep = async (stepId: number) => {
        try {
            await api.delete(`/production/steps/${stepId}`);
            message.success('Đã xóa công đoạn');
            fetchData();
        } catch (error: any) {
            message.error(error?.response?.data?.message || 'Xóa thất bại');
        }
    };

    if (!canView) {
        return (
            <div style={{ textAlign: 'center', padding: 50, color: '#888' }}>
                Bạn không có quyền xem tiến độ công đoạn sản xuất (PRODUCTION:view).
            </div>
        );
    }

    if (loading) return <div style={{ textAlign: 'center', padding: 50 }}><Spin /></div>;

    if (workOrders.length === 0) {
        return (
            <div style={{ textAlign: 'center', padding: 50 }}>
                <h3>Kế hoạch này chưa có Lệnh Sản Xuất / WorkOrder</h3>
                <p style={{ color: '#666', marginBottom: 16 }}>
                    Tạo Lệnh Sản Xuất (LSX) từ kế hoạch này để hệ thống tự động sinh WorkOrder và các công đoạn sản xuất.
                </p>
                {canCreate && onCreateProductionOrder && (
                    <Button type="primary" icon={<PlusOutlined />} onClick={onCreateProductionOrder}>
                        Tạo Lệnh SX
                    </Button>
                )}
                {canCreate && !onCreateProductionOrder && (
                    <p style={{ color: '#888' }}>
                        Vui lòng sử dụng nút &quot;Tạo Lệnh SX&quot; ở thanh công cụ phía trên để khởi tạo lệnh sản xuất.
                    </p>
                )}
            </div>
        );
    }

    return (
        <div>
            {workOrders.map((wo) => {
                const steps = sortWorkOrderSteps(wo.steps);

                return (
                    <Card
                        key={wo.id}
                        size="small"
                        title={
                            <Space wrap>
                                <span>SKU: <b>{wo.product_sku}</b></span>
                                <Tag color="blue">WO #{wo.id}: {wo.code}</Tag>
                                {wo.production_order && (
                                    <Tag color="purple">
                                        LSX #{wo.production_order.id}: {wo.production_order.code}
                                    </Tag>
                                )}
                            </Space>
                        }
                        style={{ marginBottom: 16 }}
                    >
                        <Steps
                            direction="horizontal"
                            size="small"
                            current={getCurrentStepIndex(steps)}
                            items={steps.map((step) => {
                                const status = getWorkOrderStepAntdStatus(step.status);

                                return {
                                    title: step.step_name,
                                    status,
                                    description: (
                                        <div style={{ marginTop: 8, fontSize: 12 }}>
                                            <div style={{ marginBottom: 4 }}>
                                                {step.assigned_to ? <Tag color="blue">{step.assigned_to}</Tag> : <Tag>Chưa giao</Tag>}
                                            </div>
                                            <Space>
                                                {canUpdate && step.status !== 'COMPLETED' && (
                                                    <Button
                                                        size="small"
                                                        type={step.status === 'PENDING' ? 'default' : 'primary'}
                                                        onClick={() => handleUpdateStepStatus(step.id, step.status)}
                                                    >
                                                        {step.status === 'PENDING' ? 'Bắt đầu' : 'Hoàn thành'}
                                                    </Button>
                                                )}
                                                {canDelete && (
                                                    <Popconfirm title="Xóa công đoạn này?" onConfirm={() => handleDeleteStep(step.id)}>
                                                        <Button size="small" danger icon={<DeleteOutlined />} />
                                                    </Popconfirm>
                                                )}
                                            </Space>
                                        </div>
                                    )
                                };
                            })}
                        />
                    </Card>
                );
            })}
        </div>
    );
};

export default ProductionStatusTab;
