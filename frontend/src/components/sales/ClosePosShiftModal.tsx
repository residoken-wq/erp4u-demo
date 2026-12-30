import { formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Col,
  Descriptions,
  Divider,
  Input,
  InputNumber,
  Modal,
  Row,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { CalculatorOutlined, LockOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import { formatCurrencyVND } from '../../utils/alertsHelper';
import {
  POS_SHIFT_DENOMINATIONS,
  PosShiftDenomination,
  PosShiftSummary,
  calculateDenominationsTotal,
  calculateShiftDifference,
  generatePosShiftRequestKey,
} from '../../utils/posShiftHelpers';

const { Text } = Typography;

interface Props {
  open: boolean;
  shiftId: number | null;
  canClose?: boolean;
  onClose: () => void;
  onClosed?: (result: PosShiftSummary) => void;
}

const buildEmptyDenominationCounts = (): Record<number, number> =>
  POS_SHIFT_DENOMINATIONS.reduce<Record<number, number>>((acc, denom) => {
    acc[denom] = 0;
    return acc;
  }, {});

const ClosePosShiftModal: React.FC<Props> = ({
  open,
  shiftId,
  canClose = true,
  onClose,
  onClosed,
}) => {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [summary, setSummary] = useState<PosShiftSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [useDenominations, setUseDenominations] = useState(true);
  const [denominationCounts, setDenominationCounts] = useState<Record<number, number>>(
    buildEmptyDenominationCounts,
  );
  const [directActualCash, setDirectActualCash] = useState<number>(0);
  const [closingNote, setClosingNote] = useState<string>('');
  const [closeRequestKey, setCloseRequestKey] = useState<string>('');
  const [justClosedResult, setJustClosedResult] = useState<PosShiftSummary | null>(null);

  useEffect(() => {
    if (!open || !shiftId) {
      setSummary(null);
      setErrorMsg(null);
      setJustClosedResult(null);
      setCloseRequestKey('');
      return;
    }

    let active = true;
    setLoading(true);
    setErrorMsg(null);
    setJustClosedResult(null);
    setCloseRequestKey(generatePosShiftRequestKey('close-shift'));
    setDenominationCounts(buildEmptyDenominationCounts());
    setClosingNote('');

    api
      .get(`/sales/pos/shifts/${shiftId}/summary`)
      .then((res) => {
        if (!active) return;
        const data: PosShiftSummary = res.data;
        setSummary(data);
        setDirectActualCash(Number(data?.expected_cash ?? 0));
      })
      .catch((err: any) => {
        if (!active) return;
        const msg = err?.response?.data?.message || err?.message || 'Không tải được báo cáo ca';
        setErrorMsg(Array.isArray(msg) ? msg.join(', ') : String(msg));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, shiftId]);

  const denominationsList: PosShiftDenomination[] = useMemo(
    () =>
      POS_SHIFT_DENOMINATIONS.map((denom) => ({
        denomination: denom,
        count: Math.max(0, Math.floor(Number(denominationCounts[denom] || 0))),
      })),
    [denominationCounts],
  );

  const denominationsTotal = useMemo(
    () => calculateDenominationsTotal(denominationsList),
    [denominationsList],
  );

  const isClosed = summary?.shift?.status === 'CLOSED';

  const effectiveActualCash = isClosed
    ? Number(summary?.actual_cash ?? 0)
    : useDenominations
      ? denominationsTotal
      : Number(directActualCash ?? 0);

  const expectedCash = Number(summary?.expected_cash ?? 0);
  const differenceAmount = isClosed
    ? summary?.difference_amount ?? calculateShiftDifference(effectiveActualCash, expectedCash)
    : calculateShiftDifference(effectiveActualCash, expectedCash);

  const handleConfirmClose = async () => {
    if (!summary || isClosed) return;
    if (!canClose) {
      message.error('Bạn không có quyền đóng ca thu ngân');
      return;
    }
    const key = closeRequestKey || generatePosShiftRequestKey('close-shift');
    if (!closeRequestKey) setCloseRequestKey(key);

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const payload: Record<string, any> = {
        actual_cash: effectiveActualCash,
        closing_note: closingNote.trim() || undefined,
        close_request_key: key,
      };
      if (useDenominations) {
        payload.denominations = denominationsList.filter((d) => d.count > 0);
      }

      const res = await api.post(`/sales/pos/shifts/${summary.shift.id}/close`, payload);
      const closedData: PosShiftSummary = res.data;
      setSummary(closedData);
      setJustClosedResult(closedData);
      message.success('Đóng ca thu ngân thành công');
      onClosed?.(closedData);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Không thể đóng ca thu ngân';
      setErrorMsg(Array.isArray(msg) ? msg.join(', ') : String(msg));
    } finally {
      setSubmitting(false);
    }
  };

  const renderDifferenceTag = (diff: number | null | undefined) => {
    const val = Number(diff ?? 0);
    if (val === 0) return <Tag color="green">Khớp quỹ (0 ₫)</Tag>;
    if (val > 0) return <Tag color="blue">Thừa +{formatCurrencyVND(val)}</Tag>;
    return <Tag color="red">Thiếu -{formatCurrencyVND(Math.abs(val))}</Tag>;
  };

  const activeDiffTx = (justClosedResult || summary)?.difference_transaction;
  const activeDiffAmount = Number((justClosedResult || summary)?.difference_amount ?? 0);

  return (
    <Modal
      title={
        <span>
          <LockOutlined style={{ marginRight: 8 }} />
          {isClosed ? 'Báo cáo ca thu ngân' : 'Báo cáo & Đóng ca thu ngân'}
          {summary?.shift?.shift_code ? ` — ${summary.shift.shift_code}` : ''}
        </span>
      }
      open={open}
      onCancel={() => !submitting && onClose()}
      width={860}
      footer={
        isClosed
          ? [
              <Button key="close" type="primary" onClick={onClose}>
                Đóng cửa sổ
              </Button>,
            ]
          : [
              <Button key="cancel" disabled={submitting} onClick={onClose}>
                Hủy
              </Button>,
              <Button
                key="submit"
                type="primary"
                danger
                loading={submitting}
                disabled={loading || !summary || !canClose}
                onClick={handleConfirmClose}
              >
                Xác nhận đóng ca
              </Button>,
            ]
      }
      destroyOnClose
    >
      {loading && (
        <div style={{ textAlign: 'center', padding: 40 }}>
          <Spin tip="Đang tải báo cáo ca..." />
        </div>
      )}

      {errorMsg && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={errorMsg}
        />
      )}

      {justClosedResult && (
        <Alert
          type={activeDiffAmount !== 0 ? 'warning' : 'success'}
          showIcon
          style={{ marginBottom: 12 }}
          message={
            activeDiffAmount !== 0
              ? 'Đã đóng ca thành công — Phiếu chênh lệch đang ở trạng thái NHÁP (DRAFT) chờ duyệt'
              : 'Đã đóng ca thành công — Tiền mặt khớp quỹ'
          }
          description={
            activeDiffAmount !== 0 ? (
              <div>
                Chênh lệch {activeDiffAmount > 0 ? 'thừa' : 'thiếu'}{' '}
                <Text strong>{formatCurrencyVND(Math.abs(activeDiffAmount))}</Text>. Hệ thống đã
                tạo chứng từ điều chỉnh ở trạng thái <Tag color="orange">Nháp (DRAFT)</Tag>
                {activeDiffTx?.id ? ` (#${activeDiffTx.id})` : ''} chờ kế toán/quản lý xác minh và
                duyệt trước khi ghi nhận vào sổ quỹ chính thức.
              </div>
            ) : undefined
          }
        />
      )}

      {!loading && summary && (
        <>
          {!isClosed && !canClose && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="Bạn chưa có quyền đóng ca thu ngân"
            />
          )}

          <Descriptions bordered size="small" column={2} style={{ marginBottom: 16 }}>
            <Descriptions.Item label="Mã ca">
              <Text strong>{summary.shift.shift_code}</Text>
            </Descriptions.Item>
            <Descriptions.Item label="Trạng thái">
              <Tag color={summary.shift.status === 'OPEN' ? 'green' : 'default'}>
                {summary.shift.status === 'OPEN' ? 'Đang mở' : 'Đã đóng'}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Quầy / Quỹ">
              {summary.shift.register_code}
              {summary.shift.cash_account?.name ? ` • ${summary.shift.cash_account.name}` : ''}
            </Descriptions.Item>
            <Descriptions.Item label="Thu ngân">
              {summary.shift.cashier?.full_name || summary.shift.cashier?.username || `#${summary.shift.cashier_id}`}
            </Descriptions.Item>
            <Descriptions.Item label="Giờ mở ca">
              {formatVnDateTime(summary.shift.opened_at)}
            </Descriptions.Item>
            <Descriptions.Item label="Giờ đóng ca">
              {summary.shift.closed_at ? formatVnDateTime(summary.shift.closed_at) : 'Chưa đóng'}
            </Descriptions.Item>
          </Descriptions>

          <Row gutter={16} style={{ marginBottom: 16 }}>
            <Col xs={24} md={12}>
              <Descriptions
                title="Doanh thu & Trả hàng"
                bordered
                size="small"
                column={1}
              >
                <Descriptions.Item label={`Số đơn bán (${summary.orders_count} đơn)`}>
                  <Text strong>{formatCurrencyVND(summary.sales_total)}</Text>
                </Descriptions.Item>
                <Descriptions.Item label="Thu Tiền mặt">
                  {formatCurrencyVND(summary.revenue_by_method?.cash)}
                </Descriptions.Item>
                <Descriptions.Item label="Chuyển khoản đã xác nhận">
                  {formatCurrencyVND(summary.revenue_by_method?.transfer)}
                </Descriptions.Item>
                <Descriptions.Item label="Chuyển khoản chờ xác nhận">
                  {formatCurrencyVND(summary.revenue_by_method?.pending_transfer ?? 0)}
                </Descriptions.Item>
                <Descriptions.Item label="Thu Phương thức khác">
                  {formatCurrencyVND(summary.revenue_by_method?.other)}
                </Descriptions.Item>
                <Descriptions.Item label={`Trả hàng tại ca (${summary.returns_count} phiếu)`}>
                  {formatCurrencyVND(summary.returns_total)}
                </Descriptions.Item>
                <Descriptions.Item label="Hoàn tiền mặt trả hàng">
                  <Text type="danger">-{formatCurrencyVND(summary.cash_refunds_total)}</Text>
                </Descriptions.Item>
              </Descriptions>
            </Col>

            <Col xs={24} md={12}>
              <Descriptions
                title="Tổng hợp tiền mặt tại quầy"
                bordered
                size="small"
                column={1}
              >
                <Descriptions.Item label="Tiền mặt đầu ca">
                  {formatCurrencyVND(summary.opening_cash)}
                </Descriptions.Item>
                <Descriptions.Item label="Doanh thu tiền mặt">
                  +{formatCurrencyVND(summary.cash_sales_total)}
                </Descriptions.Item>
                <Descriptions.Item label="Hoàn tiền mặt">
                  -{formatCurrencyVND(summary.cash_refunds_total)}
                </Descriptions.Item>
                <Descriptions.Item label="Nộp tiền giữa ca">
                  +{formatCurrencyVND(summary.cash_in_total)}
                </Descriptions.Item>
                <Descriptions.Item label="Rút tiền giữa ca">
                  -{formatCurrencyVND(summary.cash_out_total)}
                </Descriptions.Item>
                <Descriptions.Item label="Tiền mặt dự kiến">
                  <Text strong style={{ color: '#272F72', fontSize: 15 }}>
                    {formatCurrencyVND(expectedCash)}
                  </Text>
                </Descriptions.Item>
              </Descriptions>
            </Col>
          </Row>

          {summary.cash_movements?.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <Text strong style={{ display: 'block', marginBottom: 6 }}>
                Chi tiết nộp / rút giữa ca ({summary.cash_movements.length} lần)
              </Text>
              <Table
                size="small"
                pagination={false}
                rowKey="id"
                dataSource={summary.cash_movements}
                columns={[
                  {
                    title: 'Thời gian',
                    dataIndex: 'created_at',
                    width: 140,
                    render: (v: string) => dayjs(v).format('DD/MM HH:mm'),
                  },
                  {
                    title: 'Loại',
                    dataIndex: 'type',
                    width: 100,
                    render: (t: string) =>
                      t === 'CASH_IN' ? <Tag color="green">Nộp quỹ</Tag> : <Tag color="orange">Rút quỹ</Tag>,
                  },
                  {
                    title: 'Số tiền',
                    dataIndex: 'amount',
                    align: 'right' as const,
                    width: 130,
                    render: (v: number) => formatCurrencyVND(v),
                  },
                  {
                    title: 'Lý do',
                    dataIndex: 'reason',
                  },
                ]}
              />
            </div>
          )}

          <Divider style={{ margin: '12px 0' }} />

          {!isClosed ? (
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 12,
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <Text strong>
                  <CalculatorOutlined style={{ marginRight: 6 }} />
                  Kiểm đếm tiền mặt thực tế
                </Text>
                <div>
                  <Text style={{ marginRight: 8 }}>Đếm theo mệnh giá:</Text>
                  <Switch
                    checked={useDenominations}
                    onChange={(checked) => {
                      setUseDenominations(checked);
                      if (!checked) {
                        setDirectActualCash(denominationsTotal > 0 ? denominationsTotal : expectedCash);
                      }
                    }}
                    disabled={submitting || !canClose}
                  />
                </div>
              </div>

              {useDenominations ? (
                <Row gutter={[12, 8]} style={{ marginBottom: 12 }}>
                  {POS_SHIFT_DENOMINATIONS.map((denom) => {
                    const count = denominationCounts[denom] || 0;
                    const lineTotal = denom * count;
                    return (
                      <Col xs={12} sm={8} key={denom}>
                        <div
                          style={{
                            border: '1px solid #f0f0f0',
                            borderRadius: 6,
                            padding: '6px 10px',
                            background: '#fafafa',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <Text strong style={{ minWidth: 74 }}>{denom.toLocaleString('vi-VN')} ₫</Text>
                            <InputNumber
                              size="small"
                              min={0}
                              precision={0}
                              value={count}
                              disabled={submitting || !canClose}
                              onChange={(val) =>
                                setDenominationCounts((prev) => ({
                                  ...prev,
                                  [denom]: Math.max(0, Math.floor(Number(val || 0))),
                                }))
                              }
                              style={{ width: 72 }}
                            />
                          </div>
                          <div style={{ textAlign: 'right', fontSize: 12, color: '#666', marginTop: 2 }}>
                            = {formatCurrencyVND(lineTotal)}
                          </div>
                        </div>
                      </Col>
                    );
                  })}
                </Row>
              ) : (
                <div style={{ marginBottom: 12 }}>
                  <Text style={{ display: 'block', marginBottom: 4 }}>Tiền mặt thực tế (VNĐ):</Text>
                  <InputNumber
                    style={{ width: 260 }}
                    min={0}
                    precision={0}
                    value={directActualCash}
                    disabled={submitting || !canClose}
                    onChange={(val) => setDirectActualCash(val === null ? 0 : Math.max(0, Number(val)))}
                    formatter={(value) => `${value ?? 0}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                    parser={(value) => Number((value || '0').replace(/[^\d]/g, '')) as any}
                    addonAfter="₫"
                  />
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  background: '#f6f8ff',
                  borderRadius: 6,
                  border: '1px solid #d6e4ff',
                  marginBottom: 12,
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <div>
                  <Text>Thực tế kiểm đếm: </Text>
                  <Text strong style={{ fontSize: 16 }}>
                    {formatCurrencyVND(effectiveActualCash)}
                  </Text>
                </div>
                <div>
                  <Text style={{ marginRight: 8 }}>Chênh lệch so với dự kiến:</Text>
                  {renderDifferenceTag(differenceAmount)}
                </div>
              </div>

              {differenceAmount !== null && differenceAmount !== 0 && (
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="Khi đóng ca có chênh lệch, hệ thống sẽ tự tạo phiếu điều chỉnh ở trạng thái Nháp (DRAFT) chờ kế toán/quản lý duyệt."
                />
              )}

              <div>
                <Text style={{ display: 'block', marginBottom: 4 }}>Ghi chú đóng ca:</Text>
                <Input.TextArea
                  rows={2}
                  maxLength={1000}
                  value={closingNote}
                  disabled={submitting || !canClose}
                  onChange={(e) => setClosingNote(e.target.value)}
                  placeholder="Ghi chú bàn giao cuối ca hoặc giải trình chênh lệch (nếu có)..."
                />
              </div>
            </div>
          ) : (
            <div>
              <Descriptions bordered size="small" column={2}>
                <Descriptions.Item label="Tiền mặt thực tế">
                  <Text strong>{formatCurrencyVND(summary.actual_cash)}</Text>
                </Descriptions.Item>
                <Descriptions.Item label="Chênh lệch">
                  {renderDifferenceTag(differenceAmount)}
                </Descriptions.Item>
                <Descriptions.Item label="Ghi chú đóng ca" span={2}>
                  {summary.shift.closing_note || '-'}
                </Descriptions.Item>
                {activeDiffTx && (
                  <Descriptions.Item label="Phiếu chênh lệch" span={2}>
                    <Tag color={activeDiffTx.status === 'DRAFT' ? 'orange' : 'green'}>
                      {activeDiffTx.status === 'DRAFT' ? 'Nháp chờ duyệt (DRAFT)' : activeDiffTx.status}
                    </Tag>
                    <Text style={{ marginLeft: 8 }}>
                      #{activeDiffTx.id} • {formatCurrencyVND(activeDiffTx.amount)}
                    </Text>
                  </Descriptions.Item>
                )}
              </Descriptions>
            </div>
          )}
        </>
      )}
    </Modal>
  );
};

export default ClosePosShiftModal;
