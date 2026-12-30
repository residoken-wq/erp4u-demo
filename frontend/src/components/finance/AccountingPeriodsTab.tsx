import { vnCalendarDay, formatVnDate, formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Input,
  InputNumber,
  Modal,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  HistoryOutlined,
  LockOutlined,
  ReloadOutlined,
  SaveOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import {
  buildPendingReceiptLink,
  extractPeriodLockBlockError,
  type PendingPeriodReceiptItem,
  type PeriodLockBlockError,
} from '../../utils/accountingPeriodLockError';

const { Text } = Typography;

interface AccountingPeriodsTabProps {
  canUpdate: boolean;
  canDelete: boolean;
  refreshKey?: number;
  onChanged?: () => void;
}

const AccountingPeriodsTab: React.FC<AccountingPeriodsTabProps> = ({
  canUpdate,
  canDelete,
  refreshKey,
  onChanged,
}) => {
  const [selectedYear, setSelectedYear] = useState<number>(vnCalendarDay().year());
  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string>(
    vnCalendarDay().format('YYYY-MM'),
  );
  const [periods, setPeriods] = useState<any[]>([]);
  const [detail, setDetail] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [savingRecon, setSavingRecon] = useState(false);
  const [locking, setLocking] = useState(false);
  const [reopening, setReopening] = useState(false);

  // Local editable reconciliation state keyed by cash_account_id
  const [actualInputs, setActualInputs] = useState<
    Record<number, number | null>
  >({});
  const [noteInputs, setNoteInputs] = useState<Record<number, string>>({});

  // Modals
  const [isLockModalOpen, setIsLockModalOpen] = useState(false);
  const [lockNote, setLockNote] = useState('');
  const [lockBlockError, setLockBlockError] = useState<PeriodLockBlockError | null>(null);
  const [isReopenModalOpen, setIsReopenModalOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  const fetchPeriods = async (year: number) => {
    setLoadingList(true);
    try {
      const res = await api.get(`/finance/periods?year=${year}`);
      setPeriods(Array.isArray(res.data) ? res.data : []);
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || 'Không tải được danh sách kỳ kế toán',
      );
    } finally {
      setLoadingList(false);
    }
  };

  const fetchDetail = async (periodKey: string) => {
    setLoadingDetail(true);
    try {
      const [detailRes, logsRes] = await Promise.all([
        api.get(`/finance/periods/${periodKey}`),
        api
          .get(`/finance/periods/audit-logs?periodKey=${periodKey}&limit=30`)
          .catch(() => ({ data: [] })),
      ]);
      const data = detailRes.data;
      setDetail(data);
      setAuditLogs(Array.isArray(logsRes.data) ? logsRes.data : []);

      const nextActuals: Record<number, number | null> = {};
      const nextNotes: Record<number, string> = {};
      for (const acc of data?.accounts || []) {
        nextActuals[acc.cash_account_id] =
          acc.actual_closing_balance !== null &&
          acc.actual_closing_balance !== undefined
            ? Number(acc.actual_closing_balance)
            : null;
        nextNotes[acc.cash_account_id] = acc.note || '';
      }
      setActualInputs(nextActuals);
      setNoteInputs(nextNotes);
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || `Không tải được đối chiếu kỳ ${periodKey}`,
      );
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    fetchPeriods(selectedYear);
  }, [selectedYear, refreshKey]);

  useEffect(() => {
    setLockBlockError(null);
    fetchDetail(selectedPeriodKey);
  }, [selectedPeriodKey, refreshKey]);

  const handleRefreshAll = () => {
    setLockBlockError(null);
    fetchPeriods(selectedYear);
    fetchDetail(selectedPeriodKey);
  };

  const isLocked = detail?.period?.status === 'LOCKED';

  const liveSummary = useMemo(() => {
    const rows = detail?.accounts || [];
    let diffCount = 0;
    let missingCount = 0;
    for (const acc of rows) {
      const val = actualInputs[acc.cash_account_id];
      if (val !== null && val !== undefined) {
        const diff = Number(val) - Number(acc.book_closing_balance || 0);
        if (Math.abs(diff) > 0.01) diffCount += 1;
      } else if (acc.requires_reconciliation) {
        missingCount += 1;
      }
    }
    return { diffCount, missingCount };
  }, [detail, actualInputs]);

  const handleSaveReconciliation = async () => {
    if (!detail?.accounts || isLocked) return;
    setSavingRecon(true);
    try {
      const items = detail.accounts.map((acc: any) => ({
        cash_account_id: acc.cash_account_id,
        actual_closing_balance: actualInputs[acc.cash_account_id] ?? null,
        note: noteInputs[acc.cash_account_id] || null,
      }));
      await api.put(
        `/finance/periods/${selectedPeriodKey}/reconciliation`,
        { items },
      );
      message.success(`Đã lưu bảng đối chiếu kỳ ${selectedPeriodKey}`);
      await fetchPeriods(selectedYear);
      await fetchDetail(selectedPeriodKey);
      onChanged?.();
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || 'Lỗi khi lưu bảng đối chiếu kỳ',
      );
    } finally {
      setSavingRecon(false);
    }
  };

  const handleLockPeriod = async () => {
    setLocking(true);
    try {
      // Save current reconciliation edits first if any before locking
      if (detail?.accounts?.length) {
        const items = detail.accounts.map((acc: any) => ({
          cash_account_id: acc.cash_account_id,
          actual_closing_balance: actualInputs[acc.cash_account_id] ?? null,
          note: noteInputs[acc.cash_account_id] || null,
        }));
        await api.put(
          `/finance/periods/${selectedPeriodKey}/reconciliation`,
          { items },
        );
      }

      await api.post(`/finance/periods/${selectedPeriodKey}/lock`, {
        note: lockNote,
      });
      message.success(`Đã khóa kỳ kế toán ${selectedPeriodKey}`);
      setLockBlockError(null);
      setIsLockModalOpen(false);
      setLockNote('');
      await fetchPeriods(selectedYear);
      await fetchDetail(selectedPeriodKey);
      onChanged?.();
    } catch (e: any) {
      const blocked = extractPeriodLockBlockError(e);
      if (blocked) {
        setLockBlockError(blocked);
      }
      message.error(
        e?.response?.data?.message || `Không thể khóa kỳ ${selectedPeriodKey}`,
      );
    } finally {
      setLocking(false);
    }
  };

  const handleReopenPeriod = async () => {
    if (!reopenReason.trim()) {
      return message.warning('Vui lòng nhập lý do mở lại kỳ kế toán');
    }
    setReopening(true);
    try {
      await api.post(`/finance/periods/${selectedPeriodKey}/reopen`, {
        reason: reopenReason.trim(),
      });
      message.success(`Đã mở lại kỳ kế toán ${selectedPeriodKey}`);
      setIsReopenModalOpen(false);
      setReopenReason('');
      await fetchPeriods(selectedYear);
      await fetchDetail(selectedPeriodKey);
      onChanged?.();
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || `Không thể mở lại kỳ ${selectedPeriodKey}`,
      );
    } finally {
      setReopening(false);
    }
  };

  const periodListColumns = [
    {
      title: 'Kỳ (Tháng)',
      dataIndex: 'period_key',
      width: 110,
      render: (k: string) => (
        <Button
          type={k === selectedPeriodKey ? 'primary' : 'link'}
          size="small"
          onClick={() => setSelectedPeriodKey(k)}
        >
          {k}
        </Button>
      ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 110,
      render: (status: string) =>
        status === 'LOCKED' ? (
          <Tag color="red" icon={<LockOutlined />}>
            Đã khóa
          </Tag>
        ) : (
          <Tag color="green" icon={<UnlockOutlined />}>
            Đang mở
          </Tag>
        ),
    },
    {
      title: 'Khóa bởi / Lúc',
      width: 190,
      render: (_: any, r: any) =>
        r.locked_at ? (
          <div style={{ fontSize: 12 }}>
            <div>
              <b>{r.locked_by || '—'}</b>
            </div>
            <div style={{ color: '#888' }}>
              {formatVnDateTime(r.locked_at)}
            </div>
          </div>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: 'Mở lại gần nhất & Lý do',
      render: (_: any, r: any) =>
        r.reopened_at ? (
          <div style={{ fontSize: 12 }}>
            <div>
              <b>{r.reopened_by || '—'}</b> (
              {formatVnDateTime(r.reopened_at)})
            </div>
            {r.reopen_reason && (
              <div style={{ color: '#cf1322' }}>Lý do: {r.reopen_reason}</div>
            )}
          </div>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: 'Đối chiếu',
      width: 120,
      render: (_: any, r: any) => (
        <Space size={4}>
          {r.diff_accounts_count > 0 ? (
            <Tag color="warning">{r.diff_accounts_count} lệch</Tag>
          ) : r.reconciled_accounts_count > 0 ? (
            <Tag color="blue">{r.reconciled_accounts_count} TK</Tag>
          ) : (
            <Text type="secondary">Chưa ĐC</Text>
          )}
        </Space>
      ),
    },
  ];

  const reconColumns = [
    {
      title: 'Quỹ / Tài khoản',
      dataIndex: 'name',
      width: 210,
      render: (name: string, r: any) => (
        <div>
          <div style={{ fontWeight: 600 }}>{name}</div>
          <div style={{ fontSize: 11, color: '#888' }}>
            {r.code}
            {r.account_number_masked ? ` · ${r.account_number_masked}` : ''}
            {r.is_system ? ' (Hệ thống)' : ''}
          </div>
        </div>
      ),
    },
    {
      title: 'Đầu kỳ',
      dataIndex: 'book_opening_balance',
      align: 'right' as const,
      width: 130,
      render: (v: number) => Number(v || 0).toLocaleString(),
    },
    {
      title: 'Thu kỳ',
      dataIndex: 'book_inflow',
      align: 'right' as const,
      width: 120,
      render: (v: number) => (
        <span style={{ color: '#389e0d' }}>{Number(v || 0).toLocaleString()}</span>
      ),
    },
    {
      title: 'Chi kỳ',
      dataIndex: 'book_outflow',
      align: 'right' as const,
      width: 120,
      render: (v: number) => (
        <span style={{ color: '#cf1322' }}>{Number(v || 0).toLocaleString()}</span>
      ),
    },
    {
      title: 'Cuối kỳ (Sổ FIN-002)',
      dataIndex: 'book_closing_balance',
      align: 'right' as const,
      width: 150,
      render: (v: number) => (
        <b style={{ color: Number(v) < 0 ? '#cf1322' : '#272F72' }}>
          {Number(v || 0).toLocaleString()}
        </b>
      ),
    },
    {
      title: 'Số kiểm thực tế',
      width: 180,
      render: (_: any, r: any) => {
        if (r.is_system) {
          return <Text type="secondary">Không áp dụng</Text>;
        }
        const val = actualInputs[r.cash_account_id];
        return (
          <InputNumber
            style={{ width: '100%' }}
            disabled={isLocked || !canUpdate}
            value={val}
            placeholder="Nhập số kiểm..."
            formatter={(v) =>
              v === undefined || v === null
                ? ''
                : `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
            }
            parser={(v) =>
              v ? Number(v.replace(/,/g, '')) : (null as unknown as number)
            }
            onChange={(nextVal) =>
              setActualInputs((prev) => ({
                ...prev,
                [r.cash_account_id]:
                  nextVal === null || nextVal === undefined
                    ? null
                    : Number(nextVal),
              }))
            }
          />
        );
      },
    },
    {
      title: 'Chênh lệch',
      align: 'right' as const,
      width: 140,
      render: (_: any, r: any) => {
        const val = actualInputs[r.cash_account_id];
        if (r.is_system || val === null || val === undefined) {
          return <Text type="secondary">—</Text>;
        }
        const diff = Number(val) - Number(r.book_closing_balance || 0);
        if (Math.abs(diff) <= 0.01) {
          return (
            <Tag color="success" icon={<CheckCircleOutlined />}>
              Khớp (0)
            </Tag>
          );
        }
        return (
          <Tag color="error" icon={<ExclamationCircleOutlined />}>
            {diff > 0 ? '+' : ''}
            {diff.toLocaleString()}
          </Tag>
        );
      },
    },
    {
      title: 'Ghi chú đối chiếu',
      width: 220,
      render: (_: any, r: any) =>
        r.is_system ? (
          <Text type="secondary">—</Text>
        ) : (
          <Input
            disabled={isLocked || !canUpdate}
            value={noteInputs[r.cash_account_id] || ''}
            placeholder="Ghi chú kiểm quỹ / lệch..."
            onChange={(e) =>
              setNoteInputs((prev) => ({
                ...prev,
                [r.cash_account_id]: e.target.value,
              }))
            }
          />
        ),
    },
  ];

  const renderLockBlockAlert = (closeModalOnNavigate?: boolean) => {
    if (!lockBlockError) return null;
    return (
      <Alert
        type="error"
        showIcon
        closable
        onClose={() => setLockBlockError(null)}
        style={{ marginBottom: 12 }}
        message={lockBlockError.message}
        description={
          <div>
            <div style={{ marginBottom: 8 }}>
              Tổng số khoản thu đang chờ: <b>{lockBlockError.total}</b>
              {lockBlockError.total > lockBlockError.items.length
                ? ` (hiển thị ${lockBlockError.items.length} khoản đầu tiên)`
                : ''}
            </div>
            <Table<PendingPeriodReceiptItem>
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={lockBlockError.items}
              scroll={{ x: 480, y: 220 }}
              columns={[
                {
                  title: 'ID',
                  dataIndex: 'id',
                  width: 70,
                  render: (id: number) => `#${id}`,
                },
                {
                  title: 'Mã đơn',
                  dataIndex: 'order_code',
                  width: 130,
                  render: (code: string) => code || '—',
                },
                {
                  title: 'Ngày',
                  dataIndex: 'date',
                  render: (date: string) => formatVnDate(date),
                  width: 105,
                },
                {
                  title: 'Số tiền',
                  dataIndex: 'amount',
                  align: 'right' as const,
                  width: 115,
                  render: (amt: number) => `${Number(amt || 0).toLocaleString()} đ`,
                },
                {
                  title: 'Thao tác',
                  width: 115,
                  render: (_: any, item: PendingPeriodReceiptItem) => (
                    <Link
                      to={buildPendingReceiptLink(item)}
                      onClick={() => {
                        if (closeModalOnNavigate) setIsLockModalOpen(false);
                      }}
                    >
                      Mở khoản thu
                    </Link>
                  ),
                },
              ]}
            />
          </div>
        }
      />
    );
  };

  return (
    <div>
      {/* Toolbar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <Space wrap>
          <span>Chọn năm:</span>
          <DatePicker
            picker="year"
            allowClear={false}
            value={dayjs(`${selectedYear}-01-01`)}
            onChange={(d) => d && setSelectedYear(d.year())}
          />
          <span>Kỳ đối chiếu:</span>
          <DatePicker
            picker="month"
            allowClear={false}
            value={dayjs(`${selectedPeriodKey}-01`)}
            onChange={(d) => {
              if (d) {
                setSelectedYear(d.year());
                setSelectedPeriodKey(d.format('YYYY-MM'));
              }
            }}
          />
          <Button icon={<ReloadOutlined />} onClick={handleRefreshAll}>
            Tải lại
          </Button>
        </Space>

        <Space wrap>
          {!isLocked && canUpdate && (
            <>
              <Button
                icon={<SaveOutlined />}
                loading={savingRecon}
                onClick={handleSaveReconciliation}
              >
                Lưu đối chiếu
              </Button>
              <Button
                type="primary"
                danger
                icon={<LockOutlined />}
                onClick={() => setIsLockModalOpen(true)}
              >
                Khóa kỳ {selectedPeriodKey}
              </Button>
            </>
          )}
          {isLocked && canDelete && (
            <Button
              type="primary"
              icon={<UnlockOutlined />}
              onClick={() => setIsReopenModalOpen(true)}
            >
              Mở lại kỳ {selectedPeriodKey}
            </Button>
          )}
        </Space>
      </div>

      <Row gutter={[16, 16]}>
        {/* Period Overview List */}
        <Col xs={24} lg={9}>
          <Card
            size="small"
            title={`Danh sách kỳ kế toán năm ${selectedYear}`}
            extra={<Badge count={periods.filter((p) => p.status === 'LOCKED').length} showZero color="#cf1322" title="Số kỳ đã khóa" />}
          >
            <Table
              size="small"
              rowKey="period_key"
              loading={loadingList}
              dataSource={periods}
              columns={periodListColumns}
              pagination={false}
              scroll={{ x: 600 }}
              rowClassName={(r) =>
                r.period_key === selectedPeriodKey ? 'ant-table-row-selected' : ''
              }
            />
          </Card>
        </Col>

        {/* Selected Period Reconciliation */}
        <Col xs={24} lg={15}>
          <Card
            size="small"
            loading={loadingDetail}
            title={
              <Space>
                <span>Đối chiếu & Khóa kỳ {selectedPeriodKey}</span>
                {isLocked ? (
                  <Tag color="red" icon={<LockOutlined />}>
                    ĐÃ KHÓA
                  </Tag>
                ) : (
                  <Tag color="green" icon={<UnlockOutlined />}>
                    ĐANG MỞ
                  </Tag>
                )}
              </Space>
            }
          >
            {detail?.period && (
              <>
                {isLocked ? (
                  <Alert
                    type="error"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message={`Kỳ ${selectedPeriodKey} đã bị khóa bởi ${detail.period.locked_by || '—'} lúc ${
                      detail.period.locked_at
                        ? formatVnDateTime(detail.period.locked_at)
                        : '—'
                    }`}
                    description={
                      <div>
                        <div>
                          Mọi thao tác tạo/sửa/xóa/duyệt giao dịch, thu SO, chi PO, POS, phân bổ quỹ và cấn trừ Credit có ngày trong kỳ này đều bị chặn. Các điều chỉnh phải ghi nhận ở kỳ đang mở có tham chiếu chứng từ gốc.
                        </div>
                        {detail.period.lock_note && (
                          <div style={{ marginTop: 4 }}>
                            <b>Ghi chú khóa:</b> {detail.period.lock_note}
                          </div>
                        )}
                      </div>
                    }
                  />
                ) : (
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message={`Kỳ ${selectedPeriodKey} đang mở (${detail.period.date_from} → ${detail.period.date_to})`}
                    description="Nhập số kiểm thực tế cho từng tài khoản quỹ/ngân hàng dựa trên số sổ FIN-002. Khi tất cả tài khoản khớp và không còn giao dịch chưa phân loại, có thể khóa kỳ."
                  />
                )}

                {detail.period.reopened_at && (
                  <Descriptions
                    size="small"
                    bordered
                    column={2}
                    style={{ marginBottom: 12 }}
                  >
                    <Descriptions.Item label="Mở lại gần nhất">
                      {detail.period.reopened_by || '—'} (
                      {dayjs(detail.period.reopened_at).format(
                        'DD/MM/YYYY HH:mm',
                      )}
                      )
                    </Descriptions.Item>
                    <Descriptions.Item label="Lý do mở lại">
                      {detail.period.reopen_reason || '—'}
                    </Descriptions.Item>
                  </Descriptions>
                )}

                {/* Checks */}
                {renderLockBlockAlert(false)}
                <Space wrap style={{ marginBottom: 12 }}>
                  <Tag
                    color={
                      detail.checks?.unclassified_cash_count > 0
                        ? 'error'
                        : 'success'
                    }
                  >
                    Chưa phân loại: {detail.checks?.unclassified_cash_count || 0}
                  </Tag>
                  <Tag color={detail.checks?.draft_cash_count > 0 ? 'warning' : 'default'}>
                    Phiếu nháp trong kỳ: {detail.checks?.draft_cash_count || 0}
                  </Tag>
                  <Tag color={liveSummary.diffCount > 0 ? 'error' : 'success'}>
                    Tài khoản lệch số kiểm: {liveSummary.diffCount}
                  </Tag>
                  <Tag
                    color={liveSummary.missingCount > 0 ? 'warning' : 'success'}
                  >
                    Chưa nhập số kiểm: {liveSummary.missingCount}
                  </Tag>
                </Space>

                <Row gutter={12} style={{ marginBottom: 14 }}>
                  <Col span={6}>
                    <Statistic
                      title="Đầu kỳ (Sổ)"
                      value={Number(detail.totals?.opening_balance || 0)}
                      valueStyle={{ fontSize: 16 }}
                    />
                  </Col>
                  <Col span={6}>
                    <Statistic
                      title="Thu dòng tiền"
                      value={Number(detail.totals?.inflow || 0)}
                      valueStyle={{ fontSize: 16, color: '#389e0d' }}
                    />
                  </Col>
                  <Col span={6}>
                    <Statistic
                      title="Chi dòng tiền"
                      value={Number(detail.totals?.outflow || 0)}
                      valueStyle={{ fontSize: 16, color: '#cf1322' }}
                    />
                  </Col>
                  <Col span={6}>
                    <Statistic
                      title="Cuối kỳ (Sổ)"
                      value={Number(detail.totals?.closing_balance || 0)}
                      valueStyle={{ fontSize: 16, color: '#272F72' }}
                    />
                  </Col>
                </Row>

                <Table
                  size="small"
                  rowKey="cash_account_id"
                  dataSource={detail.accounts || []}
                  columns={reconColumns}
                  pagination={false}
                  scroll={{ x: 1150 }}
                />

                <Card
                  size="small"
                  title={
                    <span>
                      <HistoryOutlined /> Lịch sử đối chiếu / khóa / mở lại kỳ{' '}
                      {selectedPeriodKey}
                    </span>
                  }
                  style={{ marginTop: 16 }}
                >
                  <Table
                    size="small"
                    rowKey="id"
                    dataSource={auditLogs}
                    pagination={{ pageSize: 5 }}
                    columns={[
                      {
                        title: 'Thời điểm',
                        dataIndex: 'timestamp',
                        width: 150,
                        render: (t: string) =>
                          t ? dayjs(t).format('DD/MM/YYYY HH:mm:ss') : '—',
                      },
                      {
                        title: 'Người thực hiện',
                        dataIndex: 'username',
                        width: 130,
                      },
                      {
                        title: 'Hành động',
                        dataIndex: 'action',
                        width: 180,
                        render: (a: string) => {
                          if (a === 'LOCK_ACCOUNTING_PERIOD')
                            return <Tag color="red">Khóa kỳ</Tag>;
                          if (a === 'REOPEN_ACCOUNTING_PERIOD')
                            return <Tag color="orange">Mở lại kỳ</Tag>;
                          return <Tag color="blue">Lưu đối chiếu</Tag>;
                        },
                      },
                      { title: 'Chi tiết', dataIndex: 'description' },
                    ]}
                  />
                </Card>
              </>
            )}
          </Card>
        </Col>
      </Row>

      {/* Lock Modal */}
      <Modal
        title={`Xác nhận khóa kỳ kế toán ${selectedPeriodKey}`}
        open={isLockModalOpen}
        width={lockBlockError ? 720 : 520}
        onCancel={() => setIsLockModalOpen(false)}
        onOk={handleLockPeriod}
        confirmLoading={locking}
        okText="Khóa kỳ"
        okButtonProps={{ danger: true }}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Sau khi khóa kỳ, mọi đường ghi trực tiếp và gián tiếp (phiếu thu/chi, thu SO, chi PO, POS, phân bổ quỹ, cấn trừ Credit) có ngày trong kỳ này sẽ bị chặn."
        />
        {renderLockBlockAlert(true)}
        <div style={{ marginBottom: 6, fontWeight: 500 }}>
          Ghi chú khóa kỳ (tùy chọn):
        </div>
        <Input.TextArea
          rows={3}
          value={lockNote}
          onChange={(e) => setLockNote(e.target.value)}
          placeholder="VD: Đã đối chiếu sao kê ngân hàng và kiểm quỹ tiền mặt cuối tháng..."
        />
      </Modal>

      {/* Reopen Modal */}
      <Modal
        title={`Mở lại kỳ kế toán ${selectedPeriodKey}`}
        open={isReopenModalOpen}
        onCancel={() => setIsReopenModalOpen(false)}
        onOk={handleReopenPeriod}
        confirmLoading={reopening}
        okText="Xác nhận mở lại"
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Thao tác mở lại kỳ chỉ dành cho người có quyền FINANCE:delete và sẽ được ghi nhật ký kiểm toán đầy đủ."
        />
        <div style={{ marginBottom: 6, fontWeight: 500 }}>
          Lý do mở lại kỳ <span style={{ color: '#cf1322' }}>*</span>:
        </div>
        <Input.TextArea
          rows={3}
          value={reopenReason}
          onChange={(e) => setReopenReason(e.target.value)}
          placeholder="Nhập rõ lý do cần mở lại kỳ đã khóa..."
        />
      </Modal>
    </div>
  );
};

export default AccountingPeriodsTab;
