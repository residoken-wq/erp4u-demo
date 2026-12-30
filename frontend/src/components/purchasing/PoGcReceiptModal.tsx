import { vnCalendarDay, formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Table, InputNumber, Input, DatePicker, Alert, Tag, Space, Typography, Button, message } from 'antd';
import dayjs from 'dayjs';
import {
    buildPoGcReceiptRows, buildReceiptPayload, summarizeBatch, validateDeliverQty, type PoGcReceiptRow,
} from '../../utils/poGcReceipt';

const { Text } = Typography;

interface PoGcReceiptModalProps {
    open: boolean;
    po: any;
    /** Các dòng hàng của PO (đang hiển thị trong modal chi tiết). */
    items: any[];
    /** Lịch sử phiếu nhập của PO (GET /inventory/goods-receipt/po/:id), gồm cả phiếu huỷ. */
    receipts: any[];
    onClose: () => void;
    /** Gọi API tạo phiếu nháp; ném lỗi nếu thất bại. */
    onSubmit: (lines: any[], note: string, receiveDate: string | null) => Promise<void>;
}

const fmt = (n: number) => Number(n || 0).toLocaleString('vi-VN');

const statusTag = (s: string) => s === 'COMPLETED' ? <Tag color="green">Đã nhập kho</Tag>
    : s === 'DRAFT' ? <Tag color="orange">Chờ duyệt</Tag>
        : s === 'CANCELLED' ? <Tag>Đã huỷ</Tag> : <Tag>{s}</Tag>;

/** Modal "Tạo Phiếu Kho" cho PO gia công: chọn SP NCC giao, sửa SL giao, nhiều đợt. */
const PoGcReceiptModal: React.FC<PoGcReceiptModalProps> = ({ open, po, items, receipts, onClose, onSubmit }) => {
    const rows = useMemo(() => buildPoGcReceiptRows(po, items, receipts), [po, items, receipts]);
    const [qty, setQty] = useState<Record<string, number | null>>({});
    const [note, setNote] = useState('');
    const [receiveDate, setReceiveDate] = useState<dayjs.Dayjs | null>(vnCalendarDay());
    const [submitting, setSubmitting] = useState(false);

    // Mỗi lần mở: SL giao đợt này mặc định = Còn lại.
    useEffect(() => {
        if (!open) return;
        const init: Record<string, number | null> = {};
        buildPoGcReceiptRows(po, items, receipts).forEach((r) => { init[r.key] = r.remaining; });
        setQty(init);
        setNote('');
        setReceiveDate(vnCalendarDay());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, po?.id]);

    const summary = useMemo(() => summarizeBatch(rows, qty), [rows, qty]);
    const hasError = rows.some((r) => validateDeliverQty(qty[r.key], r.remaining));
    const history = useMemo(
        () => [...(receipts || [])].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))),
        [receipts],
    );

    const submit = async () => {
        if (hasError) return message.error('Có dòng nhập sai số lượng giao, vui lòng kiểm tra lại');
        const lines = buildReceiptPayload(rows, qty);
        if (!lines) return message.warning('Chưa có dòng nào có số lượng giao > 0');
        setSubmitting(true);
        try {
            await onSubmit(lines, note.trim(), receiveDate ? receiveDate.format('YYYY-MM-DD') : null);
        } finally {
            setSubmitting(false);
        }
    };

    const allDelivered = rows.length > 0 && rows.every((r) => r.remaining <= 0);

    return (
        <Modal
            title={`Tạo Phiếu Kho — ${po?.po_code || ''} (đợt ${history.filter((r) => r.status !== 'CANCELLED').length + 1})`}
            open={open}
            onCancel={onClose}
            width={980}
            destroyOnClose
            footer={[
                <Button key="close" onClick={onClose}>Đóng</Button>,
                <Button key="ok" type="primary" loading={submitting} disabled={allDelivered || rows.length === 0} onClick={submit}>
                    Tạo phiếu nhập kho (nháp)
                </Button>,
            ]}
        >
            <Alert
                type="info" showIcon style={{ marginBottom: 12 }}
                message="Đã giao = tổng số lượng trong các phiếu nhập chờ duyệt (nháp) + đã nhập kho; phiếu đã huỷ không tính. Có thể giao nhiều đợt, mỗi đợt một phiếu."
            />
            {allDelivered && <Alert type="success" showIcon style={{ marginBottom: 12 }} message="Đơn đã tạo phiếu nhập cho toàn bộ số lượng." />}
            <Table<PoGcReceiptRow>
                size="small" rowKey="key" pagination={false} dataSource={rows}
                locale={{ emptyText: 'PO chưa có sản phẩm để nhập kho' }}
                columns={[
                    { title: 'Sản phẩm', render: (_: any, r) => <div><b>{r.name || '-'}</b><div style={{ color: '#888', fontSize: 12 }}>{r.code}</div></div> },
                    { title: 'ĐVT', dataIndex: 'unit', width: 70, align: 'center' as const },
                    { title: 'SL tổng (PO)', dataIndex: 'total', width: 100, align: 'right' as const, render: (v: number) => fmt(v) },
                    {
                        title: 'Đã giao', width: 120, align: 'right' as const,
                        render: (_: any, r) => (
                            <span title={`Chờ duyệt: ${fmt(r.draft)} · Đã nhập kho: ${fmt(r.confirmed)}`}>
                                <b>{fmt(r.delivered)}</b>
                                {r.draft > 0 && <div style={{ fontSize: 11, color: '#d46b08' }}>nháp {fmt(r.draft)}</div>}
                            </span>
                        ),
                    },
                    { title: 'Còn lại', dataIndex: 'remaining', width: 90, align: 'right' as const, render: (v: number) => <b style={{ color: v > 0 ? '#cf1322' : '#389e0d' }}>{fmt(v)}</b> },
                    {
                        title: 'SL giao đợt này', width: 160,
                        render: (_: any, r) => {
                            const err = validateDeliverQty(qty[r.key], r.remaining);
                            return (
                                <div>
                                    <InputNumber
                                        min={0} precision={2} style={{ width: '100%' }} status={err ? 'error' : undefined}
                                        disabled={r.remaining <= 0} value={qty[r.key] ?? null}
                                        onChange={(v) => setQty((prev) => ({ ...prev, [r.key]: v === null ? null : Number(v) }))}
                                    />
                                    {err && <Text type="danger" style={{ fontSize: 11 }}>{err}</Text>}
                                </div>
                            );
                        },
                    },
                    {
                        title: '', width: 60,
                        render: (_: any, r) => (
                            <Button size="small" type="link" disabled={r.remaining <= 0} onClick={() => setQty((p) => ({ ...p, [r.key]: 0 }))}>Bỏ</Button>
                        ),
                    },
                ]}
            />
            <Space style={{ margin: '12px 0' }} wrap>
                <span>Ngày giao:</span>
                <DatePicker value={receiveDate} onChange={setReceiveDate} format="DD/MM/YYYY" allowClear />
                <Input style={{ width: 360 }} placeholder="Ghi chú đợt giao" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </Space>
            <div style={{ marginBottom: 12 }}>
                <Text strong>Tổng kết đợt này: </Text>
                <Text>{summary.lineCount} dòng · giao {fmt(summary.batch)} · còn lại sau đợt này {fmt(summary.remainingAfter)}</Text>
            </div>
            <div style={{ fontWeight: 600, color: '#272F72', marginBottom: 8 }}>Các đợt đã tạo</div>
            <Table
                size="small" rowKey="id" pagination={false} dataSource={history}
                locale={{ emptyText: 'Chưa có đợt giao nào' }}
                columns={[
                    { title: 'Mã PNK', dataIndex: 'code', render: (t: string) => <b>{t}</b> },
                    { title: 'Trạng thái', dataIndex: 'status', render: statusTag },
                    { title: 'Ngày tạo', dataIndex: 'created_at', render: (t: string) => (t ? formatVnDateTime(t) : '-') },
                    { title: 'Ngày giao', dataIndex: 'actual_receive_date', render: (t: string) => (t ? dayjs(t).format('DD/MM/YYYY') : '-') },
                    { title: 'Tổng SL', align: 'right' as const, render: (_: any, r: any) => fmt((r.items || []).reduce((a: number, i: any) => a + Number(i.quantity || 0), 0)) },
                    { title: 'Ghi chú', dataIndex: 'note', ellipsis: true },
                ]}
            />
        </Modal>
    );
};

export default PoGcReceiptModal;
