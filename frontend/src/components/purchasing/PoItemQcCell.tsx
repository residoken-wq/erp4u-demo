import React, { useState } from 'react';
import { Button, InputNumber, Modal, Space, Tag, message } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import { getItemQcRemaining } from '../../utils/portalLinkHelper';

interface PoItemQcCellProps {
    po: any;
    itemId: number | string | undefined;
    canUpdate: boolean;
    onExtraAdded: (poId: number, itemId: number, newRemaining: number, addedCount: number) => void;
}

const PoItemQcCell: React.FC<PoItemQcCellProps> = ({ po, itemId, canUpdate, onExtraAdded }) => {
    const [open, setOpen] = useState(false);
    const [count, setCount] = useState<number>(1);
    const [submitting, setSubmitting] = useState(false);

    const remaining = getItemQcRemaining(po, itemId);
    if (remaining === null) {
        return <span>-</span>;
    }

    const numericItemId = Number(itemId);

    const handleConfirm = async () => {
        const targetPoId = Number(po?.id);
        if (!Number.isSafeInteger(targetPoId) || targetPoId <= 0 || !Number.isSafeInteger(numericItemId) || numericItemId <= 0) return;
        const safeCount = Number(count);
        if (!Number.isInteger(safeCount) || safeCount < 1 || safeCount > 5) {
            message.warning('Số lượt mở thêm phải là số nguyên từ 1 đến 5');
            return;
        }
        setSubmitting(true);
        try {
            const res = await api.post(`/purchasing/${targetPoId}/qc-extra`, {
                item_id: numericItemId,
                count: safeCount,
            });
            const updatedRemaining = Number(res.data?.qc_remaining ?? remaining + safeCount);
            onExtraAdded(targetPoId, numericItemId, updatedRemaining, safeCount);
            message.success(`Đã mở thêm ${safeCount} lượt QC (còn ${updatedRemaining} lượt)`);
            setOpen(false);
            setCount(1);
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Không thể mở thêm lượt QC');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <>
            <Space direction="vertical" size={2}>
                <Tag color={remaining > 0 ? 'blue' : 'error'} style={{ margin: 0 }}>
                    Còn {remaining} lượt
                </Tag>
                {canUpdate && (
                    <Button
                        size="small"
                        type="link"
                        icon={<PlusOutlined />}
                        style={{ padding: 0, height: 'auto' }}
                        onClick={() => {
                            setCount(1);
                            setOpen(true);
                        }}
                    >
                        Mở thêm lượt
                    </Button>
                )}
            </Space>
            <Modal
                title="Mở thêm lượt gửi QC"
                open={open}
                onCancel={() => !submitting && setOpen(false)}
                onOk={handleConfirm}
                confirmLoading={submitting}
                okText="Xác nhận"
                cancelText="Hủy"
                width={380}
                destroyOnClose
            >
                <div style={{ marginBottom: 8 }}>
                    Số lượt QC còn lại hiện tại: <b>{remaining}</b>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span>Số lượt mở thêm (1–5):</span>
                    <InputNumber
                        min={1}
                        max={5}
                        precision={0}
                        value={count}
                        onChange={(val) => setCount(typeof val === 'number' ? val : 1)}
                    />
                </div>
            </Modal>
        </>
    );
};

export default PoItemQcCell;
