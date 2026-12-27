import { Table } from 'antd';

type Voucher = { id: number; date: string; type: string; amount: number; description?: string; status: string };

export default function ExternalOrderVouchers({ rows }: { rows: Voucher[] }) {
    if (!rows.length) return null;
    return (
        <section style={{ marginBottom: 20 }}>
            <b>Thu/chi ngoài gắn đơn (không tính công nợ)</b>
            <Table<Voucher> rowKey="id" size="small" dataSource={rows} pagination={false} scroll={{ x: 530 }}
                columns={[
                    { title: 'Phiếu', dataIndex: 'id', render: id => '#' + id },
                    { title: 'Ngày', dataIndex: 'date' },
                    { title: 'Loại', dataIndex: 'type', render: type => type === 'INCOME' ? 'Thu' : 'Chi' },
                    { title: 'Số tiền', dataIndex: 'amount', align: 'right', render: value => Number(value).toLocaleString('vi-VN') + ' ₫' },
                    { title: 'Diễn giải', dataIndex: 'description' },
                    { title: 'Trạng thái', dataIndex: 'status', render: status => status === 'DRAFT' ? 'Nháp' : status === 'COMPLETED' ? 'Đã duyệt' : 'Đã hủy' },
                ]}
            />
        </section>
    );
}
