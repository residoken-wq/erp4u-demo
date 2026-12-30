import { vnCalendarDay } from '../../utils/dateUtils';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  BankOutlined,
  DownloadOutlined,
  ReloadOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import api from '../../utils/api';

const { Text } = Typography;

interface Props {
  accounts: any[];
  refreshKey?: number;
}

const CashLedgerTab: React.FC<Props> = ({ accounts, refreshKey }) => {
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [periodMode, setPeriodMode] = useState<'MONTH' | 'RANGE'>('MONTH');
  const [month, setMonth] = useState<Dayjs>(vnCalendarDay());
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs]>([
    vnCalendarDay().startOf('month'),
    vnCalendarDay().endOf('month'),
  ]);
  const [selectedAccountId, setSelectedAccountId] = useState<number | undefined>(
    undefined,
  );
  const [includeUnclassified, setIncludeUnclassified] = useState(true);
  const [ledger, setLedger] = useState<any>({
    period: null,
    accounts: [],
    totals: {
      opening_balance: 0,
      inflow: 0,
      outflow: 0,
      net_change: 0,
      closing_balance: 0,
      transaction_count: 0,
    },
    transactions: [],
  });

  const buildQueryParams = () => {
    const params = new URLSearchParams();
    if (selectedAccountId) {
      params.set('accountId', String(selectedAccountId));
    }
    if (periodMode === 'MONTH') {
      params.set('month', month.format('YYYY-MM'));
    } else if (dateRange?.[0] && dateRange?.[1]) {
      params.set('dateFrom', dateRange[0].format('YYYY-MM-DD'));
      params.set('dateTo', dateRange[1].format('YYYY-MM-DD'));
    }
    params.set('includeUnclassified', includeUnclassified ? 'true' : 'false');
    return params.toString();
  };

  const fetchLedger = async () => {
    setLoading(true);
    try {
      const qs = buildQueryParams();
      const res = await api.get(`/finance/cash-accounts/ledger?${qs}`);
      setLedger(
        res.data || {
          period: null,
          accounts: [],
          totals: {
            opening_balance: 0,
            inflow: 0,
            outflow: 0,
            net_change: 0,
            closing_balance: 0,
            transaction_count: 0,
          },
          transactions: [],
        },
      );
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Lỗi tải sổ quỹ theo tài khoản');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLedger();
  }, [
    periodMode,
    month,
    dateRange,
    selectedAccountId,
    includeUnclassified,
    refreshKey,
  ]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = buildQueryParams();
      const res = await api.get(`/finance/cash-accounts/ledger/export?${qs}`, {
        responseType: 'blob',
      });
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const periodLabel =
        periodMode === 'MONTH'
          ? month.format('YYYY-MM')
          : `${dateRange[0].format('YYYY-MM-DD')}_${dateRange[1].format('YYYY-MM-DD')}`;
      a.download = `so-quy-${selectedAccountId || 'tat-ca'}-${periodLabel}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      message.success('Đã xuất file CSV sổ quỹ');
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Lỗi xuất CSV sổ quỹ');
    } finally {
      setExporting(false);
    }
  };

  const totals = ledger.totals || {};
  const hasNegative =
    Number(totals.closing_balance || 0) < 0 ||
    (ledger.accounts || []).some((a: any) => Number(a.closing_balance || 0) < 0);

  const accountColumns = [
    {
      title: 'Quỹ / Tài khoản',
      key: 'name',
      render: (_: any, r: any) => (
        <Space direction="vertical" size={0}>
          <Space size={6}>
            <Tag
              color={
                r.type === 'BANK'
                  ? 'blue'
                  : r.type === 'UNCLASSIFIED'
                    ? 'orange'
                    : 'green'
              }
            >
              {r.type === 'BANK'
                ? 'Ngân hàng'
                : r.type === 'UNCLASSIFIED'
                  ? 'Hệ thống'
                  : 'Tiền mặt'}
            </Tag>
            <b>{r.name}</b>
            <Text type="secondary" style={{ fontSize: 12 }}>
              ({r.code})
            </Text>
            {!r.is_active && <Tag color="default">Ngừng dùng</Tag>}
          </Space>
          {(r.bank_name || r.account_number_masked) && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              {[r.bank_name, r.account_number_masked].filter(Boolean).join(' • ')}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: 'Đầu kỳ',
      dataIndex: 'opening_balance',
      align: 'right' as const,
      width: 140,
      render: (v: number) => (
        <span style={{ color: Number(v) < 0 ? '#cf1322' : undefined }}>
          {Number(v || 0).toLocaleString()} ₫
        </span>
      ),
    },
    {
      title: 'Phát sinh Thu',
      dataIndex: 'inflow',
      align: 'right' as const,
      width: 140,
      render: (v: number) => (
        <span style={{ color: '#389e0d', fontWeight: 600 }}>
          +{Number(v || 0).toLocaleString()} ₫
        </span>
      ),
    },
    {
      title: 'Phát sinh Chi',
      dataIndex: 'outflow',
      align: 'right' as const,
      width: 140,
      render: (v: number) => (
        <span style={{ color: '#cf1322', fontWeight: 600 }}>
          -{Number(v || 0).toLocaleString()} ₫
        </span>
      ),
    },
    {
      title: 'Cuối kỳ',
      dataIndex: 'closing_balance',
      align: 'right' as const,
      width: 150,
      render: (v: number) => (
        <b style={{ color: Number(v) < 0 ? '#cf1322' : '#1d39c4', fontSize: 14 }}>
          {Number(v || 0).toLocaleString()} ₫
        </b>
      ),
    },
    {
      title: 'Số GD',
      dataIndex: 'transaction_count',
      align: 'center' as const,
      width: 80,
      render: (v: number) => <Tag>{v || 0}</Tag>,
    },
  ];

  const txColumns = [
    {
      title: 'Ngày',
      dataIndex: 'date',
      width: 105,
      render: (d: string) => dayjs(d).format('DD/MM/YYYY'),
    },
    {
      title: 'Mã phiếu',
      width: 105,
      render: (_: any, r: any) => (
        <span
          style={{
            fontFamily: 'monospace',
            fontWeight: 600,
            color: r.type === 'INCOME' ? '#389e0d' : '#cf1322',
          }}
        >
          #{r.type === 'INCOME' ? 'PT' : 'PC'}-{String(r.id).padStart(4, '0')}
        </span>
      ),
    },
    {
      title: 'Quỹ / Tài khoản',
      width: 190,
      render: (_: any, r: any) => (
        <div>
          <Tag
            color={
              r.cash_account?.type === 'BANK'
                ? 'blue'
                : r.cash_account?.type === 'UNCLASSIFIED'
                  ? 'orange'
                  : 'green'
            }
          >
            {r.cash_account?.name || 'Chưa phân loại'}
          </Tag>
          {r.cash_account?.account_number_masked && (
            <div style={{ fontSize: 11, color: '#888' }}>
              {r.cash_account.account_number_masked}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Đối tác',
      dataIndex: 'partner_name',
      width: 150,
      ellipsis: true,
      render: (v: string) => v || '—',
    },
    {
      title: 'Mã tham chiếu',
      dataIndex: 'reference_code',
      width: 130,
      ellipsis: true,
      render: (v: string) => (v ? <Tag color="blue">{v}</Tag> : '—'),
    },
    {
      title: 'Diễn giải',
      dataIndex: 'description',
      ellipsis: true,
      render: (v: string) => v || '—',
    },
    {
      title: 'Thu (+)',
      align: 'right' as const,
      width: 130,
      render: (_: any, r: any) =>
        r.type === 'INCOME' ? (
          <b style={{ color: '#389e0d' }}>
            +{Number(r.amount || 0).toLocaleString()}
          </b>
        ) : (
          <span style={{ color: '#ccc' }}>—</span>
        ),
    },
    {
      title: 'Chi (-)',
      align: 'right' as const,
      width: 130,
      render: (_: any, r: any) =>
        r.type === 'EXPENSE' ? (
          <b style={{ color: '#cf1322' }}>
            -{Number(r.amount || 0).toLocaleString()}
          </b>
        ) : (
          <span style={{ color: '#ccc' }}>—</span>
        ),
    },
    ...(selectedAccountId
      ? [
          {
            title: 'Số dư lũy kế',
            dataIndex: 'running_balance',
            align: 'right' as const,
            width: 145,
            render: (v: number) => (
              <b style={{ color: Number(v) < 0 ? '#cf1322' : '#272F72' }}>
                {Number(v || 0).toLocaleString()} ₫
              </b>
            ),
          },
        ]
      : []),
  ];

  return (
    <div style={{ padding: 8 }}>
      <Card
        size="small"
        style={{ marginBottom: 16, background: '#fafafa', borderRadius: 8 }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <Space wrap>
            <Segmented
              value={periodMode}
              onChange={(v: any) => setPeriodMode(v)}
              options={[
                { label: 'Theo tháng', value: 'MONTH' },
                { label: 'Khoảng ngày', value: 'RANGE' },
              ]}
            />
            {periodMode === 'MONTH' ? (
              <DatePicker
                picker="month"
                value={month}
                onChange={(v) => v && setMonth(v)}
                allowClear={false}
              />
            ) : (
              <DatePicker.RangePicker
                value={dateRange}
                onChange={(vals) => {
                  if (vals && vals[0] && vals[1]) {
                    setDateRange([vals[0], vals[1]]);
                  }
                }}
                format="DD/MM/YYYY"
                allowClear={false}
              />
            )}
            <Select
              allowClear
              placeholder="Tất cả quỹ / tài khoản"
              style={{ minWidth: 260 }}
              value={selectedAccountId}
              onChange={(v) => setSelectedAccountId(v)}
              options={accounts.map((a) => ({
                value: a.id,
                label: `${a.name}${a.account_number_masked ? ` (${a.account_number_masked})` : ''}`,
              }))}
            />
            {!selectedAccountId && (
              <Checkbox
                checked={includeUnclassified}
                onChange={(e) => setIncludeUnclassified(e.target.checked)}
              >
                Hiện nhóm Chưa phân loại
              </Checkbox>
            )}
          </Space>

          <Space>
            <Button
              icon={<ReloadOutlined />}
              onClick={fetchLedger}
              loading={loading}
            >
              Tải lại
            </Button>
            <Button
              type="primary"
              icon={<DownloadOutlined />}
              onClick={handleExportCsv}
              loading={exporting}
            >
              Xuất CSV
            </Button>
          </Space>
        </div>
      </Card>

      {hasNegative && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="Có tài khoản có số dư âm trong kỳ"
          description="Sổ quỹ ghi nhận đầy đủ số dư âm theo các giao dịch đã duyệt (COMPLETED). Kiểm tra lại giao dịch chi hoặc phân bổ các phiếu chưa phân loại."
        />
      )}

      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={24} sm={12} md={6}>
          <Card size="small" style={{ borderRadius: 8 }}>
            <Statistic
              title="Số dư đầu kỳ"
              value={Number(totals.opening_balance || 0)}
              suffix="₫"
              valueStyle={{
                color: Number(totals.opening_balance || 0) < 0 ? '#cf1322' : '#272F72',
                fontWeight: 700,
              }}
              prefix={<WalletOutlined />}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small" style={{ borderRadius: 8 }}>
            <Statistic
              title="Phát sinh Thu"
              value={Number(totals.inflow || 0)}
              suffix="₫"
              valueStyle={{ color: '#389e0d', fontWeight: 700 }}
              prefix={<ArrowUpOutlined />}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small" style={{ borderRadius: 8 }}>
            <Statistic
              title="Phát sinh Chi"
              value={Number(totals.outflow || 0)}
              suffix="₫"
              valueStyle={{ color: '#cf1322', fontWeight: 700 }}
              prefix={<ArrowDownOutlined />}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small" style={{ borderRadius: 8 }}>
            <Statistic
              title="Số dư cuối kỳ"
              value={Number(totals.closing_balance || 0)}
              suffix="₫"
              valueStyle={{
                color: Number(totals.closing_balance || 0) < 0 ? '#cf1322' : '#0958d9',
                fontWeight: 700,
              }}
              prefix={<BankOutlined />}
            />
          </Card>
        </Col>
      </Row>

      <Card
        title="Tổng hợp theo Tài khoản / Quỹ (Giao dịch đã hoàn tất)"
        size="small"
        style={{ marginBottom: 16 }}
        extra={
          selectedAccountId && (
            <Button size="small" onClick={() => setSelectedAccountId(undefined)}>
              Xem tất cả tài khoản
            </Button>
          )
        }
      >
        <Table
          dataSource={ledger.accounts || []}
          columns={accountColumns}
          rowKey="account_id"
          loading={loading}
          pagination={false}
          size="small"
          onRow={(record) => ({
            onClick: () => setSelectedAccountId(record.account_id),
            style: { cursor: 'pointer' },
          })}
        />
      </Card>

      <Card
        title={
          selectedAccountId
            ? `Chi tiết sổ quỹ (${ledger.transactions?.length || 0} giao dịch đã hoàn tất)`
            : `Chi tiết phát sinh trong kỳ (${ledger.transactions?.length || 0} giao dịch đã hoàn tất)`
        }
        size="small"
      >
        <Table
          dataSource={ledger.transactions || []}
          columns={txColumns}
          rowKey="id"
          loading={loading}
          size="small"
          pagination={{ pageSize: 20, showSizeChanger: true }}
          locale={{ emptyText: 'Không có giao dịch hoàn tất nào trong kỳ đã chọn' }}
        />
      </Card>
    </div>
  );
};

export default CashLedgerTab;
