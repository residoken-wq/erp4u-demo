import { Alert, Input, Table, Tag } from 'antd';
import { useEffect, useState } from 'react';
import api from '../../utils/api';
import { fetchLookup } from '../../utils/lookups';

type ReferenceRow = { id: number; code: string; status: string; supplierName?: string | null };

export default function OrderReferenceLookup({
    kind,
    initialSearch = '',
}: {
    kind: 'purchase-orders' | 'pfos';
    initialSearch?: string;
}) {
    const [search, setSearch] = useState(initialSearch);
    const [rows, setRows] = useState<ReferenceRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const isPurchaseOrder = kind === 'purchase-orders';

    useEffect(() => {
        let active = true;
        setRows([]);
        setError(false);
        setLoading(true);
        const timer = setTimeout(() => {
            fetchLookup(api.get, kind, search)
                .then(data => { if (active) setRows(data); })
                .catch(() => { if (active) setError(true); })
                .finally(() => { if (active) setLoading(false); });
        }, 250);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [kind, search]);

    return (
        <>
            <Input
                allowClear
                aria-label={isPurchaseOrder ? 'Tra cứu theo mã PO hoặc nhà cung cấp' : 'Tra cứu theo mã PFO'}
                placeholder={isPurchaseOrder ? 'Tìm theo mã PO hoặc nhà cung cấp' : 'Tìm theo mã PFO'}
                value={search}
                onChange={event => setSearch(event.target.value)}
                style={{ marginBottom: 8 }}
            />
            {error && <Alert type="error" message={isPurchaseOrder ? 'Lỗi tra cứu PO.' : 'Lỗi tra cứu PFO.'} />}
            <Table<ReferenceRow>
                rowKey="id"
                size="small"
                loading={loading}
                dataSource={rows}
                pagination={{ pageSize: 10 }}
                columns={[
                    { title: isPurchaseOrder ? 'Mã PO' : 'Mã PFO', dataIndex: 'code' },
                    ...(isPurchaseOrder ? [{ title: 'Nhà cung cấp', dataIndex: 'supplierName' }] : []),
                    { title: 'Trạng thái', dataIndex: 'status', render: (status: string) => <Tag>{status}</Tag> },
                ]}
            />
        </>
    );
}
