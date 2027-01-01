import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Table, Tag, Typography } from 'antd';
import api from '../../utils/api';
import { createLatestGate } from '../../utils/customerPaging';
import {
    LOW_STOCK_PAGE_SIZE, formatMinStock, formatQty, lowStockParams, lowStockTypeLabel,
} from '../../utils/minStock';

const { Text } = Typography;

interface LowStockRow {
    item_type: 'PRODUCT' | 'MATERIAL';
    item_id: number;
    code: string;
    name: string;
    unit: string | null;
    stock: number;
    min_stock: number | null;
    shortage: number;
}

/** Tab "Hết và sắp hết". Chỉ mount khi tab đang mở; mở lại tab thì tải lại. */
const LowStockPanel: React.FC<{ reloadSignal?: number }> = ({ reloadSignal = 0 }) => {
    const [rows, setRows] = useState<LowStockRow[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [searchInput, setSearchInput] = useState('');
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const gateRef = useRef(createLatestGate());

    // Chờ 300 ms khi gõ; đổi từ khoá thì về trang 1.
    useEffect(() => {
        const next = searchInput.trim();
        if (next === search) return undefined;
        const t = window.setTimeout(() => {
            setSearch(next);
            setPage(1);
        }, 300);
        return () => window.clearTimeout(t);
    }, [searchInput, search]);

    const load = useCallback(async () => {
        const turn = gateRef.current.begin();
        setLoading(true);
        setError(null);
        try {
            const res = await api.get('/inventory/low-stock', {
                params: lowStockParams({ page, limit: LOW_STOCK_PAGE_SIZE, search }),
                signal: turn.signal,
            });
            if (!turn.isCurrent()) return;
            setRows(Array.isArray(res.data?.items) ? res.data.items : []);
            setTotal(Number(res.data?.total) || 0);
            setLoading(false);
        } catch (e: any) {
            if (!turn.isCurrent()) return;
            setRows([]);
            setTotal(0);
            setError(e?.response?.data?.message || 'Không tải được danh sách hàng hết và sắp hết.');
            setLoading(false);
        }
    }, [page, search]);

    useEffect(() => {
        load();
    }, [load, reloadSignal]);

    useEffect(() => () => gateRef.current.cancel(), []);

    const columns = useMemo(() => [
        { title: 'Mã', dataIndex: 'code', key: 'code', width: 140 },
        { title: 'Tên', dataIndex: 'name', key: 'name', width: 260 },
        {
            title: 'Loại', dataIndex: 'item_type', key: 'item_type', width: 140,
            render: (v: string) => <Tag color={v === 'MATERIAL' ? 'orange' : 'blue'}>{lowStockTypeLabel(v)}</Tag>,
        },
        { title: 'ĐVT', dataIndex: 'unit', key: 'unit', width: 80, render: (v: string | null) => v || '' },
        { title: 'Tồn dùng được', dataIndex: 'stock', key: 'stock', width: 130, align: 'right' as const, render: (v: number) => formatQty(v) },
        {
            title: 'Tồn tối thiểu', dataIndex: 'min_stock', key: 'min_stock', width: 130, align: 'right' as const,
            render: (v: number | null) => (v === null || v === undefined ? <Text type="secondary">Chưa đặt</Text> : formatMinStock(v)),
        },
        {
            title: 'Còn thiếu', dataIndex: 'shortage', key: 'shortage', width: 110, align: 'right' as const,
            render: (v: number) => <Text type={Number(v) > 0 ? 'danger' : undefined}>{formatQty(v)}</Text>,
        },
    ], []);

    return (
        <div>
            <div style={{ marginBottom: 8 }}>
                <Input.Search
                    placeholder="Tìm mã hoặc tên..."
                    value={searchInput}
                    onChange={e => setSearchInput(e.target.value)}
                    onSearch={val => { setSearchInput(val); setSearch(val.trim()); setPage(1); }}
                    style={{ width: 280, maxWidth: '100%' }}
                    allowClear
                />
            </div>
            <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
                Không tính tồn ở kho hàng lỗi, thanh lý và hàng mẫu.
            </Text>
            {error && (
                <Alert
                    type="error"
                    showIcon
                    message={error}
                    action={<Button size="small" onClick={() => load()}>Thử lại</Button>}
                    style={{ marginBottom: 12 }}
                />
            )}
            {!error && (
                <Table
                    size="small"
                    rowKey={(r: LowStockRow) => `${r.item_type}-${r.item_id}`}
                    dataSource={rows}
                    columns={columns}
                    loading={loading}
                    scroll={{ x: 'max-content' }}
                    locale={{ emptyText: 'Không có mặt hàng nào hết hoặc sắp hết' }}
                    pagination={{
                        current: page,
                        pageSize: LOW_STOCK_PAGE_SIZE,
                        total,
                        showSizeChanger: false,
                        onChange: p => setPage(p),
                    }}
                />
            )}
        </div>
    );
};

export default LowStockPanel;
