import { formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useState } from 'react';
import {
  Button,
  Input,
  Select,
  Space,
  Table,
  Tag,
  message,
} from 'antd';
import {
  DollarOutlined,
  EyeOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import {
  RETURN_STATUS_META,
  SalesReturnStatus,
} from '../../utils/salesReturnHelper';
import { buildFinanceSalesReturnsUrl, parseFinanceSalesReturns } from '../../utils/financeSalesReturnsQuery';
import SalesReturnAccountingModal from '../sales/SalesReturnAccountingModal';

interface Props {
  onPendingCountChange?: (count: number) => void;
  onSettled?: () => void;
}

const FinanceSalesReturnsTab: React.FC<Props> = ({
  onPendingCountChange,
  onSettled,
}) => {
  const { canUpdate } = usePermission('FINANCE');
  const [returns, setReturns] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState('');
  const [activeReturnId, setActiveReturnId] = useState<number | null>(null);
  const [capInfo, setCapInfo] = useState<{ shown: number; total: number } | null>(null);

  const fetchList = async () => {
    setLoading(true);
    try {
      const res = await api.get(buildFinanceSalesReturnsUrl(statusFilter, searchText));
      const { rows, capInfo: cap } = parseFinanceSalesReturns(res.data);
      setReturns(rows);
      setCapInfo(cap);
      onPendingCountChange?.(
        rows.filter((r: any) => r.status === 'RECEIVED').length,
      );
    } catch (err: any) {
      message.error(
        err?.response?.data?.message || 'Lỗi tải danh sách hàng trả chờ kế toán',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchList();
  }, [statusFilter]);

  const columns: any[] = [
    {
      title: 'Mã phiếu trả',
      dataIndex: 'return_code',
      width: 145,
      render: (code: string) => <b style={{ color: '#272F72' }}>{code}</b>,
    },
    {
      title: 'Đơn hàng / Khách',
      width: 190,
      render: (_: any, r: any) => (
        <div>
          <Tag color="blue">{r.order_code}</Tag>
          <div style={{ fontSize: 12, color: '#555' }}>
            {r.customer_name || 'Khách lẻ'}
          </div>
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 185,
      render: (status: SalesReturnStatus, r: any) => {
        const meta = RETURN_STATUS_META[status] || {
          label: status,
          color: 'default',
        };
        return (
          <div>
            <Tag color={meta.color}>{meta.label}</Tag>
            {r.has_pending_vat && (
              <div style={{ marginTop: 2 }}>
                <Tag color="red" style={{ fontSize: 10 }}>
                  Cần xử lý VAT
                </Tag>
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: 'Giá trị trả thực nhận',
      dataIndex: 'total_received_amount',
      width: 145,
      align: 'right' as const,
      render: (v: number) => <b>{Number(v || 0).toLocaleString()} ₫</b>,
    },
    {
      title: 'Giá vốn đảo',
      dataIndex: 'total_reversed_cost',
      width: 130,
      align: 'right' as const,
      render: (v: any) =>
        v !== undefined ? `${Number(v || 0).toLocaleString()} ₫` : '—',
    },
    {
      title: 'Quyết toán tiền',
      width: 165,
      render: (_: any, r: any) =>
        r.settlement_status === 'SETTLED' ? (
          <Tag color="green">
            Đã quyết toán ({Number(r.settled_amount || 0).toLocaleString()} ₫)
          </Tag>
        ) : (
          <Tag color="orange">Chờ hoàn tiền / ghi có</Tag>
        ),
    },
    {
      title: 'Ngày nhận kho',
      dataIndex: 'received_at',
      width: 135,
      render: (d: string) => (d ? formatVnDateTime(d) : '—'),
    },
    {
      title: 'Thao tác',
      width: 155,
      align: 'center' as const,
      render: (_: any, r: any) => (
        <Button
          size="small"
          type={r.status === 'RECEIVED' && canUpdate ? 'primary' : 'default'}
          icon={r.status === 'RECEIVED' && canUpdate ? <DollarOutlined /> : <EyeOutlined />}
          onClick={() => setActiveReturnId(r.id)}
        >
          {r.status === 'RECEIVED' && canUpdate ? 'Xử lý Kế toán' : 'Xem chi tiết'}
        </Button>
      ),
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          marginBottom: 12,
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <Space wrap>
          <Input
            prefix={<SearchOutlined style={{ color: '#bfbfbf' }} />}
            placeholder="Tìm mã phiếu trả, SO, khách hàng..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onPressEnter={fetchList}
            style={{ width: 260 }}
            allowClear
          />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            style={{ width: 210 }}
            options={[
              { label: 'Chờ xử lý & Hoàn tất', value: 'ALL' },
              { label: 'Đã nhập kho (Chờ kế toán)', value: 'RECEIVED' },
              { label: 'Hoàn tất', value: 'COMPLETED' },
            ]}
          />
        </Space>
        <Button icon={<ReloadOutlined />} onClick={fetchList} loading={loading}>
          Làm mới
        </Button>
      </div>

      {capInfo && (
        <div style={{ marginBottom: 8, color: '#8c8c8c' }}>
          Đang hiện {capInfo.shown}/{capInfo.total} (phiếu chưa hoàn tiền / chờ xử lý luôn hiện đủ, phiếu đã kết thúc hiện các phiếu mới nhất)
          <div style={{ fontSize: 12 }}>Tìm kiếm (Enter) sẽ tra trên toàn bộ phiếu</div>
        </div>
      )}

      <Table
        dataSource={returns}
        columns={columns}
        rowKey="id"
        loading={loading}
        size="small"
        pagination={{ pageSize: 12 }}
      />

      <SalesReturnAccountingModal
        open={Boolean(activeReturnId)}
        returnId={activeReturnId}
        onClose={() => setActiveReturnId(null)}
        onSuccess={() => {
          fetchList();
          onSettled?.();
        }}
      />
    </div>
  );
};

export default FinanceSalesReturnsTab;
