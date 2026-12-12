import React, { useCallback, useEffect, useState } from 'react';
import { Button, DatePicker, Drawer, Input, Select, Space, Table, Tag, Typography, message } from 'antd';
import { EyeOutlined, HistoryOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import api from '../../utils/api';
import { formatCurrencyVND } from '../../utils/alertsHelper';
import { formatInvoiceDate } from '../../utils/dateUtils';
import { ListPosShiftsResponse, PosShiftRecord } from '../../utils/posShiftHelpers';

const { Text } = Typography;
const { RangePicker } = DatePicker;

interface Props {
  open: boolean;
  canView?: boolean;
  refreshKey?: number;
  onClose: () => void;
  onSelectShift: (shift: PosShiftRecord) => void;
}

const PosShiftHistoryDrawer: React.FC<Props> = ({
  open,
  canView = true,
  refreshKey = 0,
  onClose,
  onSelectShift,
}) => {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<PosShiftRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [registerFilter, setRegisterFilter] = useState('');
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);

  const loadShifts = useCallback(async () => {
    if (!open || !canView) return;
    setLoading(true);
    try {
      const params: Record<string, any> = {
        page,
        limit,
      };
      if (statusFilter !== 'ALL') params.status = statusFilter;
      if (registerFilter.trim()) params.register_code = registerFilter.trim();
      if (dateRange?.[0]) params.date_from = dateRange[0].format('YYYY-MM-DD');
      if (dateRange?.[1]) params.date_to = dateRange[1].format('YYYY-MM-DD');

      const res = await api.get<ListPosShiftsResponse>('/sales/pos/shifts', { params });
      setRows(Array.isArray(res.data?.data) ? res.data.data : []);
      setTotal(Number(res.data?.total || 0));
    } catch {
      message.error('Không tải được lịch sử ca thu ngân');
    } finally {
      setLoading(false);
    }
  }, [open, canView, page, limit, statusFilter, registerFilter, dateRange]);

  useEffect(() => {
    loadShifts();
  }, [loadShifts, refreshKey]);

  return (
    <Drawer
      title={
        <span>
          <HistoryOutlined style={{ marginRight: 8 }} />
          Lịch sử ca thu ngân POS
        </span>
      }
      open={open}
      onClose={onClose}
      width={920}
    >
      <Space wrap style={{ marginBottom: 16 }}>
        <RangePicker
          value={dateRange}
          format="DD/MM/YYYY"
          placeholder={['Từ ngày', 'Đến ngày']}
          onChange={(vals) => {
            setDateRange(vals);
            setPage(1);
          }}
        />
        <Select
          value={statusFilter}
          style={{ width: 150 }}
          onChange={(val) => {
            setStatusFilter(val);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'Tất cả trạng thái' },
            { value: 'OPEN', label: 'Đang mở' },
            { value: 'CLOSED', label: 'Đã đóng' },
          ]}
        />
        <Input
          placeholder="Lọc mã quầy (VD: QUAY-01)"
          value={registerFilter}
          allowClear
          style={{ width: 180 }}
          onChange={(e) => {
            setRegisterFilter(e.target.value);
            setPage(1);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={loadShifts} loading={loading}>
          Làm mới
        </Button>
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        dataSource={rows}
        size="small"
        scroll={{ x: 760 }}
        pagination={{
          current: page,
          pageSize: limit,
          total,
          showSizeChanger: true,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setLimit(nextSize);
          },
        }}
        columns={[
          {
            title: 'Mã ca',
            dataIndex: 'shift_code',
            render: (code: string) => <Text strong>{code}</Text>,
          },
          {
            title: 'Quầy',
            dataIndex: 'register_code',
            width: 95,
          },
          {
            title: 'Ngày',
            dataIndex: 'business_date',
            width: 105,
            render: (d: string) => formatInvoiceDate(d),
          },
          {
            title: 'Thu ngân',
            key: 'cashier',
            render: (_: unknown, r: PosShiftRecord) =>
              r.cashier?.full_name || r.cashier?.username || `#${r.cashier_id}`,
          },
          {
            title: 'Trạng thái',
            dataIndex: 'status',
            width: 95,
            render: (s: string) => (
              <Tag color={s === 'OPEN' ? 'green' : 'default'}>
                {s === 'OPEN' ? 'Đang mở' : 'Đã đóng'}
              </Tag>
            ),
          },
          {
            title: 'Đầu ca',
            dataIndex: 'opening_cash',
            align: 'right' as const,
            render: (v: number) => formatCurrencyVND(v),
          },
          {
            title: 'Thực tế',
            dataIndex: 'actual_cash',
            align: 'right' as const,
            render: (v: number | null) => (v !== null && v !== undefined ? formatCurrencyVND(v) : '-'),
          },
          {
            title: 'Chênh lệch',
            dataIndex: 'difference_amount',
            align: 'right' as const,
            render: (v: number | null) => {
              if (v === null || v === undefined) return '-';
              const num = Number(v);
              if (num === 0) return <Tag color="green">0 ₫</Tag>;
              if (num > 0) return <Tag color="blue">+{formatCurrencyVND(num)}</Tag>;
              return <Tag color="red">-{formatCurrencyVND(Math.abs(num))}</Tag>;
            },
          },
          {
            title: 'Giờ mở',
            dataIndex: 'opened_at',
            width: 115,
            render: (v: string) => dayjs(v).format('DD/MM HH:mm'),
          },
          {
            title: 'Thao tác',
            key: 'action',
            width: 115,
            render: (_: unknown, record: PosShiftRecord) => (
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => onSelectShift(record)}
              >
                Báo cáo
              </Button>
            ),
          },
        ]}
      />
    </Drawer>
  );
};

export default PosShiftHistoryDrawer;
