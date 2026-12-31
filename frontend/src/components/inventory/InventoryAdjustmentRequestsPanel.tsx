import { formatVnDateTime } from '../../utils/dateUtils';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Segmented, Space, Table, Tag, Tooltip, message } from 'antd';
import { CheckOutlined, CloseOutlined, ReloadOutlined, WarningOutlined } from '@ant-design/icons';
import api from '../../utils/api';

export interface InventoryAdjustmentRequestRow {
    id: number;
    code: string;
    adjust_type: 'IMPORT' | 'EXPORT';
    item_type: 'PRODUCT' | 'MATERIAL';
    item_id: number;
    warehouse_code: string;
    quantity: number;
    reason: string;
    ref: string | null;
    note: string | null;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    requested_by: string | null;
    requested_by_user_id?: number | null;
    decided_by: string | null;
    decided_at: string | null;
    decision_note: string | null;
    created_at: string;
    /** Tồn hệ thống lúc lập phiếu */
    stock_at_request?: number | string | null;
    /** Tồn hiện tại (chỉ có với phiếu chờ duyệt) */
    current_stock?: number | null;
    stock_changed_since_request?: boolean;
}

/** Id người dùng đang đăng nhập (lưu trong localStorage khi đăng nhập). */
export function readCurrentUserId(): number | null {
    try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('user') : null;
        const id = raw ? Number(JSON.parse(raw)?.id) : NaN;
        return Number.isFinite(id) && id > 0 ? id : null;
    } catch {
        return null;
    }
}

/** Người lập phiếu không thấy nút Duyệt trên phiếu của mình. */
export function canApproveRow(row: Pick<InventoryAdjustmentRequestRow, 'requested_by_user_id'>, currentUserId: number | null): boolean {
    if (currentUserId == null || row.requested_by_user_id == null) return true;
    return Number(row.requested_by_user_id) !== Number(currentUserId);
}

const fmtQty = (v: unknown) => (v === null || v === undefined || v === '' ? '-' : Number(v).toLocaleString('vi-VN'));

const ADJUSTMENT_LIST_CAP = 500;

interface Props {
    canUpdate: boolean;
    itemLabel: (itemType: string, itemId: number) => string;
    refreshKey?: number;
    onChanged?: () => void;
    onPendingCountChange?: (count: number) => void;
    onBadgeRefresh?: () => void;
}

const STATUS_TAG: Record<InventoryAdjustmentRequestRow['status'], { color: string; text: string }> = {
    PENDING: { color: 'gold', text: 'Chờ duyệt' },
    APPROVED: { color: 'green', text: 'Đã duyệt' },
    REJECTED: { color: 'red', text: 'Từ chối' },
};

const InventoryAdjustmentRequestsPanel: React.FC<Props> = ({ canUpdate, itemLabel, refreshKey, onChanged, onPendingCountChange, onBadgeRefresh }) => {
    const [status, setStatus] = useState<string>('PENDING');
    const [rowsTruncated, setRowsTruncated] = useState(false);
    const [rows, setRows] = useState<InventoryAdjustmentRequestRow[]>([]);
    const [loading, setLoading] = useState(false);
    const [rejecting, setRejecting] = useState<InventoryAdjustmentRequestRow | null>(null);
    const [rejectReason, setRejectReason] = useState('');
    const [busyId, setBusyId] = useState<number | null>(null);
    const [currentUserId] = useState<number | null>(() => readCurrentUserId());
    const loadSeqRef = useRef(0);
    const onPendingCountChangeRef = useRef(onPendingCountChange);
    onPendingCountChangeRef.current = onPendingCountChange;
    const onBadgeRefreshRef = useRef(onBadgeRefresh);
    onBadgeRefreshRef.current = onBadgeRefresh;

    const load = useCallback(async () => {
        const reqSeq = ++loadSeqRef.current;
        setLoading(true);
        try {
            const res = await api.get('/inventory/adjustment-requests', { params: status === 'ALL' ? {} : { status } });
            if (reqSeq !== loadSeqRef.current) return;
            const data: InventoryAdjustmentRequestRow[] = Array.isArray(res.data) ? res.data : [];
            setRows(data);
            setRowsTruncated(res.headers?.['x-truncated'] === '1');
            if (status === 'PENDING') {
                if (data.length < ADJUSTMENT_LIST_CAP) {
                    onPendingCountChangeRef.current?.(data.length);
                } else {
                    onBadgeRefreshRef.current?.();
                }
            }
        } catch {
            if (reqSeq !== loadSeqRef.current) return;
            message.error('Không tải được phiếu điều chỉnh tồn');
        } finally {
            if (reqSeq === loadSeqRef.current) {
                setLoading(false);
            }
        }
    }, [status]);

    useEffect(() => { load(); }, [load, refreshKey]);

    const approve = async (row: InventoryAdjustmentRequestRow) => {
        setBusyId(row.id);
        try {
            const res = await api.post(`/inventory/adjustment-requests/${row.id}/approve`, {});
            if (res?.data?.stock_changed_since_request) {
                message.warning(`Đã duyệt ${row.code}. Lưu ý: tồn hệ thống đã thay đổi so với lúc lập phiếu (${fmtQty(row.stock_at_request)} → ${fmtQty(res.data.current_stock_before_approval)}).`);
            } else {
                message.success(`Đã duyệt ${row.code}, tồn kho đã được ghi`);
            }
            await load();
            onChanged?.();
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Không duyệt được phiếu');
        } finally {
            setBusyId(null);
        }
    };

    const submitReject = async () => {
        if (!rejecting) return;
        if (!rejectReason.trim()) {
            message.warning('Nhập lý do từ chối');
            return;
        }
        setBusyId(rejecting.id);
        try {
            await api.post(`/inventory/adjustment-requests/${rejecting.id}/reject`, { reason: rejectReason.trim() });
            message.success(`Đã từ chối ${rejecting.code}`);
            setRejecting(null);
            setRejectReason('');
            await load();
            onBadgeRefresh?.();
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Không từ chối được phiếu');
        } finally {
            setBusyId(null);
        }
    };

    return (
        <div>
            <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message="Khi bật “Duyệt điều chỉnh tồn” trong Cài đặt, mỗi lần điều chỉnh kho tạo phiếu chờ duyệt. Tồn kho chỉ thay đổi khi phiếu được duyệt; người lập không tự duyệt phiếu của mình."
            />
            <Space style={{ marginBottom: 12 }}>
                <Segmented
                    value={status}
                    onChange={v => setStatus(String(v))}
                    options={[
                        { label: 'Chờ duyệt', value: 'PENDING' },
                        { label: 'Đã duyệt', value: 'APPROVED' },
                        { label: 'Từ chối', value: 'REJECTED' },
                        { label: 'Tất cả', value: 'ALL' },
                    ]}
                />
                <Button icon={<ReloadOutlined />} onClick={load}>Tải lại</Button>
            </Space>
            {rowsTruncated && <div role="status">Chỉ hiện {rows.length} dòng gần nhất</div>}
            <Table
                rowKey="id"
                size="small"
                loading={loading}
                dataSource={rows}
                pagination={{ pageSize: 20 }}
                columns={[
                    { title: 'Mã phiếu', dataIndex: 'code', width: 170 },
                    { title: 'Ngày lập', dataIndex: 'created_at', width: 130, render: (v: string) => formatVnDateTime(v) },
                    { title: 'Loại', dataIndex: 'adjust_type', width: 80, render: (v: string) => <Tag color={v === 'IMPORT' ? 'green' : 'volcano'}>{v === 'IMPORT' ? 'Tăng' : 'Giảm'}</Tag> },
                    { title: 'Mặt hàng', key: 'item', render: (_: any, r: InventoryAdjustmentRequestRow) => itemLabel(r.item_type, r.item_id) },
                    { title: 'Kho', dataIndex: 'warehouse_code', width: 100 },
                    { title: 'Số lượng', dataIndex: 'quantity', width: 90, align: 'right' as const, render: (v: number) => Number(v).toLocaleString('vi-VN') },
                    {
                        title: 'Tồn lúc lập / hiện tại', key: 'stock', width: 150, align: 'right' as const,
                        render: (_: any, r: InventoryAdjustmentRequestRow) => {
                            if (r.status !== 'PENDING') return fmtQty(r.stock_at_request);
                            const text = `${fmtQty(r.stock_at_request)} / ${fmtQty(r.current_stock)}`;
                            return r.stock_changed_since_request ? (
                                <Tooltip title="Tồn hệ thống đã thay đổi kể từ lúc lập phiếu. Kiểm tra lại trước khi duyệt.">
                                    <Tag color="orange" icon={<WarningOutlined />}>{text}</Tag>
                                </Tooltip>
                            ) : text;
                        },
                    },
                    { title: 'Lý do', dataIndex: 'reason', ellipsis: true },
                    { title: 'Người lập', dataIndex: 'requested_by', width: 130 },
                    {
                        title: 'Trạng thái', dataIndex: 'status', width: 120,
                        render: (v: InventoryAdjustmentRequestRow['status'], r: InventoryAdjustmentRequestRow) => (
                            <Tooltip title={r.decided_by ? `${r.decided_by}${r.decision_note ? `: ${r.decision_note}` : ''}` : undefined}>
                                <Tag color={STATUS_TAG[v]?.color}>{STATUS_TAG[v]?.text || v}</Tag>
                            </Tooltip>
                        ),
                    },
                    {
                        title: 'Thao tác', key: 'act', width: 110, align: 'center' as const,
                        render: (_: any, r: InventoryAdjustmentRequestRow) => (canUpdate && r.status === 'PENDING' ? (
                            <Space size={4}>
                                {canApproveRow(r, currentUserId) && (
                                    <Button size="small" type="primary" icon={<CheckOutlined />} title="Duyệt" loading={busyId === r.id} onClick={() => approve(r)} />
                                )}
                                <Button size="small" danger icon={<CloseOutlined />} title="Từ chối" onClick={() => { setRejecting(r); setRejectReason(''); }} />
                            </Space>
                        ) : null),
                    },
                ]}
            />
            <Modal
                title={rejecting ? `Từ chối phiếu ${rejecting.code}` : ''}
                open={!!rejecting}
                onCancel={() => setRejecting(null)}
                onOk={submitReject}
                okText="Từ chối"
                okButtonProps={{ danger: true, loading: busyId === rejecting?.id }}
            >
                <Input.TextArea rows={3} value={rejectReason} onChange={e => setRejectReason(e.target.value)} placeholder="Lý do từ chối (bắt buộc)" />
            </Modal>
        </div>
    );
};

export default InventoryAdjustmentRequestsPanel;
