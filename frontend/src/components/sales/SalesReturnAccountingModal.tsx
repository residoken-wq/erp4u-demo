import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Divider,
  Input,
  InputNumber,
  Modal,
  Radio,
  Space,
  Table,
  Tag,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  DollarOutlined,
  ExclamationCircleOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import api from '../../utils/api';
import {
  RETURN_SETTLEMENT_TYPE_META,
  RETURN_STATUS_META,
  RETURN_VAT_STATUS_META,
  SalesReturnSettlementType,
  SalesReturnStatus,
  SalesReturnVatHandlingStatus,
  validateReturnSettlementInput,
} from '../../utils/salesReturnHelper';

interface Props {
  open: boolean;
  returnId: number | null;
  onClose: () => void;
  onSuccess?: () => void;
}

const SalesReturnAccountingModal: React.FC<Props> = ({
  open,
  returnId,
  onClose,
  onSuccess,
}) => {
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<any>(null);

  // Settlement form state
  const [settlementType, setSettlementType] =
    useState<SalesReturnSettlementType>('REFUND');
  const [amount, setAmount] = useState<number>(0);
  const [customerAgreed, setCustomerAgreed] = useState(false);
  const [settleNote, setSettleNote] = useState('');
  const [settling, setSettling] = useState(false);

  // VAT form state per link id
  const [vatActionByLink, setVatActionByLink] = useState<Record<number, string>>({});
  const [vatInvoiceNoByLink, setVatInvoiceNoByLink] = useState<Record<number, string>>({});
  const [vatIkeyByLink, setVatIkeyByLink] = useState<Record<number, string>>({});
  const [vatNoteByLink, setVatNoteByLink] = useState<Record<number, string>>({});
  const [vatSyncByLink, setVatSyncByLink] = useState<Record<number, boolean>>({});
  const [vatLoadingId, setVatLoadingId] = useState<number | null>(null);

  const fetchSummary = async () => {
    if (!returnId) return;
    setLoading(true);
    try {
      const res = await api.get(`/finance/sales-returns/${returnId}/settlement-summary`);
      const data = res.data;
      setSummary(data);

      const maxRef = Number(data?.max_refundable_amount || 0);
      setSettlementType(maxRef > 0 ? 'REFUND' : 'RECEIVABLE_OFFSET');
      setAmount(Number(data?.suggested_refund_amount || 0));
      setCustomerAgreed(false);
      setSettleNote('');

      const actions: Record<number, string> = {};
      const invNos: Record<number, string> = {};
      const ikeys: Record<number, string> = {};
      const notes: Record<number, string> = {};
      (data?.vat_links || []).forEach((v: any) => {
        actions[v.id] =
          v.action_type ||
          (v.link_type === 'DRAFT' ? 'DELETE_DRAFT' : 'ADJUSTMENT');
        invNos[v.id] = v.adjustment_invoice_no || '';
        ikeys[v.id] = v.adjustment_ikey || '';
        notes[v.id] = '';
      });
      setVatActionByLink(actions);
      setVatInvoiceNoByLink(invNos);
      setVatIkeyByLink(ikeys);
      setVatNoteByLink(notes);
    } catch (err: any) {
      message.error(
        err?.response?.data?.message || 'Không thể tải thông tin quyết toán phiếu trả',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && returnId) {
      fetchSummary();
    } else {
      setSummary(null);
    }
  }, [open, returnId]);

  const handleConfirmSettle = async () => {
    if (!summary) return;
    const maxRef = Number(summary.max_refundable_amount || 0);
    const chosenType: SalesReturnSettlementType =
      maxRef <= 1e-6 ? 'RECEIVABLE_OFFSET' : settlementType;

    const errMsg = validateReturnSettlementInput({
      settlementType: chosenType,
      amount: maxRef <= 1e-6 ? 0 : amount,
      maxRefundable: maxRef,
      canCreditCustomer: Boolean(summary.can_credit_customer),
      customerAgreed,
    });
    if (errMsg) {
      message.warning(errMsg);
      return;
    }

    setSettling(true);
    try {
      const res = await api.post(`/finance/sales-returns/${summary.return_id}/settle`, {
        settlement_type: chosenType,
        amount: maxRef <= 1e-6 ? 0 : amount,
        customer_agreed: chosenType === 'CREDIT' ? customerAgreed : undefined,
        note: settleNote.trim() || undefined,
      });
      message.success(
        res.data?.status === 'COMPLETED'
          ? `Đã quyết toán và hoàn tất phiếu trả ${summary.return_code}`
          : `Đã ghi nhận hoàn tiền/ghi có cho phiếu ${summary.return_code} (còn chờ xử lý VAT)`,
      );
      await fetchSummary();
      onSuccess?.();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi xác nhận hoàn tiền / ghi có');
    } finally {
      setSettling(false);
    }
  };

  const handleVatAction = async (link: any, overrideAction?: string) => {
    if (!summary) return;
    const actionType = overrideAction || vatActionByLink[link.id] || 'ADJUSTMENT';
    setVatLoadingId(link.id);
    try {
      const res = await api.post(`/finance/sales-returns/${summary.return_id}/vat`, {
        vat_link_id: link.id,
        original_ikey: link.original_ikey,
        action_type: actionType,
        adjustment_invoice_no: vatInvoiceNoByLink[link.id]?.trim() || undefined,
        adjustment_ikey: vatIkeyByLink[link.id]?.trim() || undefined,
        sync_easyinvoice: Boolean(vatSyncByLink[link.id]),
        note: vatNoteByLink[link.id]?.trim() || undefined,
      });
      message.success(
        res.data?.status === 'COMPLETED'
          ? `Đã xử lý VAT và hoàn tất phiếu trả ${summary.return_code}`
          : `Đã cập nhật trạng thái VAT cho hóa đơn ${link.original_invoice_no || link.original_ikey}`,
      );
      await fetchSummary();
      onSuccess?.();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi xử lý hóa đơn VAT');
    } finally {
      setVatLoadingId(null);
    }
  };

  const statusMeta = summary
    ? RETURN_STATUS_META[summary.status as SalesReturnStatus] || {
        label: summary.status,
        color: 'default',
      }
    : null;

  return (
    <Modal
      title={
        <Space>
          <DollarOutlined style={{ color: '#272F72' }} />
          <span>
            Kế toán xử lý phiếu trả {summary?.return_code || ''}
          </span>
          {statusMeta && <Tag color={statusMeta.color}>{statusMeta.label}</Tag>}
        </Space>
      }
      open={open}
      onCancel={onClose}
      footer={[
        <Button key="close" onClick={onClose}>
          Đóng
        </Button>,
      ]}
      width={860}
      destroyOnClose
    >
      {loading && !summary ? (
        <div style={{ padding: 24, textAlign: 'center', color: '#888' }}>
          Đang tải dữ liệu kế toán...
        </div>
      ) : summary ? (
        <div>
          <Descriptions
            bordered
            size="small"
            column={2}
            style={{ marginBottom: 14 }}
          >
            <Descriptions.Item label="Đơn hàng gốc">
              <Tag color="blue">{summary.order_code}</Tag>{' '}
              <Tag>{summary.order_source}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Khách hàng">
              <b>{summary.customer_name}</b>{' '}
              {!summary.can_credit_customer && (
                <Tag color="orange">Khách lẻ (không ghi có)</Tag>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="Tổng giá trị đơn">
              {Number(summary.order_total_amount || 0).toLocaleString()} ₫
            </Descriptions.Item>
            <Descriptions.Item label="Đã thu ròng (trước phiếu này)">
              <b style={{ color: '#389e0d' }}>
                {Number(summary.order_net_paid_before_this || 0).toLocaleString()} ₫
              </b>
            </Descriptions.Item>
            <Descriptions.Item label="Giá trị hàng thực nhận trả">
              <b style={{ color: '#272F72' }}>
                {Number(summary.total_received_amount || 0).toLocaleString()} ₫
              </b>
            </Descriptions.Item>
            <Descriptions.Item label="Cấn trừ công nợ chưa thu">
              <b style={{ color: '#096dd9' }}>
                {Number(summary.receivable_offset_amount || 0).toLocaleString()} ₫
              </b>
            </Descriptions.Item>
            <Descriptions.Item label="Giá vốn đảo (snapshot)">
              {summary.total_reversed_cost !== undefined
                ? `${Number(summary.total_reversed_cost || 0).toLocaleString()} ₫`
                : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="Số tiền gợi ý hoàn / ghi có">
              <b style={{ color: '#cf1322', fontSize: 15 }}>
                {Number(summary.suggested_refund_amount || 0).toLocaleString()} ₫
              </b>
            </Descriptions.Item>
          </Descriptions>

          {summary.cogs_needs_reconciliation && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="Cảnh báo đối soát giá vốn"
              description="Nguồn xuất gốc của đơn hàng này có mục thiếu chứng từ giá vốn hoặc đơn POS cũ chưa hạch toán giá vốn (NEEDS_RECONCILIATION). Giá vốn đảo đang giữ bằng 0đ, không tự suy đoán."
            />
          )}

          {/* VAT SECTION */}
          {(summary.vat_links || []).length > 0 && (
            <>
              <Divider orientation="left">
                <Space>
                  <FileTextOutlined />
                  <span>Cảnh báo & Xử lý Hóa đơn VAT</span>
                </Space>
              </Divider>
              {summary.has_pending_vat && (
                <Alert
                  type="warning"
                  showIcon
                  icon={<ExclamationCircleOutlined />}
                  style={{ marginBottom: 12 }}
                  message="Đơn hàng có hóa đơn VAT cần xử lý trước khi hoàn tất phiếu trả"
                  description="Đối với hóa đơn đã phát hành, vui lòng lập hóa đơn điều chỉnh hoặc thay thế trên EasyInvoice rồi ghi nhận thông tin tại đây (hệ thống không tự động phát hành hóa đơn)."
                />
              )}
              {(summary.vat_links || []).map((link: any) => {
                const vatMeta =
                  RETURN_VAT_STATUS_META[
                    link.handling_status as SalesReturnVatHandlingStatus
                  ] || { label: link.handling_status, color: 'default' };
                const isPending = [
                  'NEEDS_ACTION',
                  'DRAFT_NEEDS_UPDATE',
                  'WAITING_SYNC',
                ].includes(link.handling_status);

                return (
                  <Card
                    key={link.id}
                    size="small"
                    style={{
                      marginBottom: 10,
                      borderColor: isPending ? '#ffa940' : '#b7eb8f',
                      background: isPending ? '#fffbe6' : '#f6ffed',
                    }}
                    title={
                      <Space>
                        <span>
                          HĐ gốc: <b>{link.original_invoice_no || link.original_ikey}</b>
                        </span>
                        <Tag color={link.link_type === 'DRAFT' ? 'orange' : 'purple'}>
                          {link.link_type === 'DRAFT' ? 'Bản nháp' : 'Đã phát hành'}
                        </Tag>
                        <Tag color={vatMeta.color}>{vatMeta.label}</Tag>
                      </Space>
                    }
                    extra={
                      <span>
                        VAT trả lại: <b>{Number(link.returned_vat_amount || 0).toLocaleString()} ₫</b>
                      </span>
                    }
                  >
                    {link.sync_error && (
                      <Alert
                        type="error"
                        message={link.sync_error}
                        style={{ marginBottom: 8 }}
                      />
                    )}

                    {!isPending ? (
                      <div style={{ fontSize: 13 }}>
                        <div>
                          <b>Hướng xử lý:</b> {link.action_type}{' '}
                          {link.adjustment_invoice_no && (
                            <span>| Số HĐ mới: <b>{link.adjustment_invoice_no}</b></span>
                          )}
                          {link.adjustment_ikey && (
                            <span> | Ikey: <b>{link.adjustment_ikey}</b></span>
                          )}
                        </div>
                        {link.note && (
                          <div style={{ color: '#666' }}>Ghi chú: {link.note}</div>
                        )}
                      </div>
                    ) : link.link_type === 'DRAFT' ? (
                      <Space direction="vertical" style={{ width: '100%' }}>
                        <div style={{ fontSize: 13, color: '#555' }}>
                          {link.note || 'Hóa đơn đang ở bản nháp — có thể xóa nháp hoặc tạo lại nháp theo SL còn lại.'}
                        </div>
                        <Input
                          placeholder="Ghi chú xử lý VAT nháp (tùy chọn)..."
                          value={vatNoteByLink[link.id] || ''}
                          onChange={(e) =>
                            setVatNoteByLink((p) => ({
                              ...p,
                              [link.id]: e.target.value,
                            }))
                          }
                        />
                        <Space wrap>
                          <Button
                            danger
                            loading={vatLoadingId === link.id}
                            onClick={() => handleVatAction(link, 'DELETE_DRAFT')}
                          >
                            Xóa hóa đơn nháp
                          </Button>
                          <Button
                            type="primary"
                            loading={vatLoadingId === link.id}
                            onClick={() => handleVatAction(link, 'RECREATE_DRAFT')}
                          >
                            Lập lại nháp theo SL còn lại
                          </Button>
                          <Button
                            loading={vatLoadingId === link.id}
                            onClick={() => handleVatAction(link, 'NOT_APPLICABLE')}
                          >
                            Không áp dụng
                          </Button>
                        </Space>
                      </Space>
                    ) : (
                      <Space direction="vertical" style={{ width: '100%' }}>
                        <Radio.Group
                          value={vatActionByLink[link.id] || 'ADJUSTMENT'}
                          onChange={(e) =>
                            setVatActionByLink((p) => ({
                              ...p,
                              [link.id]: e.target.value,
                            }))
                          }
                        >
                          <Radio value="ADJUSTMENT">Hóa đơn điều chỉnh</Radio>
                          <Radio value="REPLACEMENT">Hóa đơn thay thế</Radio>
                          <Radio value="NOT_APPLICABLE">Không áp dụng</Radio>
                        </Radio.Group>
                        {vatActionByLink[link.id] !== 'NOT_APPLICABLE' && (
                          <Space wrap style={{ width: '100%' }}>
                            <Input
                              placeholder="Số HĐ điều chỉnh/thay thế..."
                              style={{ width: 210 }}
                              value={vatInvoiceNoByLink[link.id] || ''}
                              onChange={(e) =>
                                setVatInvoiceNoByLink((p) => ({
                                  ...p,
                                  [link.id]: e.target.value,
                                }))
                              }
                            />
                            <Input
                              placeholder="Ikey EasyInvoice (nếu có)..."
                              style={{ width: 210 }}
                              value={vatIkeyByLink[link.id] || ''}
                              onChange={(e) =>
                                setVatIkeyByLink((p) => ({
                                  ...p,
                                  [link.id]: e.target.value,
                                }))
                              }
                            />
                            <Checkbox
                              checked={Boolean(vatSyncByLink[link.id])}
                              onChange={(e) =>
                                setVatSyncByLink((p) => ({
                                  ...p,
                                  [link.id]: e.target.checked,
                                }))
                              }
                            >
                              Tra cứu trạng thái EasyInvoice
                            </Checkbox>
                          </Space>
                        )}
                        <Input
                          placeholder="Ghi chú đối soát VAT..."
                          value={vatNoteByLink[link.id] || ''}
                          onChange={(e) =>
                            setVatNoteByLink((p) => ({
                              ...p,
                              [link.id]: e.target.value,
                            }))
                          }
                        />
                        <Button
                          type="primary"
                          loading={vatLoadingId === link.id}
                          onClick={() => handleVatAction(link)}
                        >
                          Xác nhận xử lý VAT
                        </Button>
                      </Space>
                    )}
                  </Card>
                );
              })}
            </>
          )}

          {/* SETTLEMENT SECTION */}
          <Divider orientation="left">
            <Space>
              <CheckCircleOutlined />
              <span>Quyết toán tiền (Hoàn tiền / Ghi có / Cấn trừ công nợ)</span>
            </Space>
          </Divider>

          {summary.settlement_status === 'SETTLED' ? (
            <Card size="small" style={{ background: '#f6ffed', borderColor: '#b7eb8f' }}>
              <div style={{ marginBottom: 8, fontWeight: 600, color: '#389e0d' }}>
                Đã xác nhận quyết toán ({Number(summary.settled_amount || 0).toLocaleString()} ₫)
              </div>
              <Table
                dataSource={summary.settlements || []}
                rowKey="id"
                size="small"
                pagination={false}
                columns={[
                  {
                    title: 'Hình thức',
                    dataIndex: 'settlement_type',
                    render: (t: SalesReturnSettlementType) => {
                      const m = RETURN_SETTLEMENT_TYPE_META[t] || {
                        label: t,
                        color: 'default',
                      };
                      return <Tag color={m.color}>{m.label}</Tag>;
                    },
                  },
                  { title: 'Phương thức', dataIndex: 'payment_method' },
                  {
                    title: 'Số tiền hoàn/ghi có',
                    dataIndex: 'amount',
                    align: 'right' as const,
                    render: (v: number) => <b>{Number(v || 0).toLocaleString()} ₫</b>,
                  },
                  {
                    title: 'Cấn trừ công nợ',
                    dataIndex: 'receivable_offset_amount',
                    align: 'right' as const,
                    render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                  },
                  { title: 'Ghi chú', dataIndex: 'note' },
                ]}
              />
            </Card>
          ) : (
            <div>
              {(summary.original_receipts || []).length > 0 && (
                <Table
                  dataSource={summary.original_receipts}
                  rowKey="transaction_id"
                  size="small"
                  pagination={false}
                  style={{ marginBottom: 12 }}
                  title={() => (
                    <span style={{ fontWeight: 600 }}>
                      Phiếu thu gốc trên đơn hàng (hoàn ưu tiên theo phương thức gốc)
                    </span>
                  )}
                  columns={[
                    { title: 'Mã GD', dataIndex: 'transaction_id', width: 70 },
                    { title: 'Phương thức', dataIndex: 'detected_method', width: 130 },
                    {
                      title: 'Đã thu',
                      dataIndex: 'amount',
                      align: 'right' as const,
                      render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                    },
                    {
                      title: 'Còn hoàn được',
                      dataIndex: 'remaining_refundable_amount',
                      align: 'right' as const,
                      render: (v: number) => (
                        <b style={{ color: '#096dd9' }}>
                          {Number(v || 0).toLocaleString()} ₫
                        </b>
                      ),
                    },
                    { title: 'Diễn giải', dataIndex: 'description', ellipsis: true },
                  ]}
                />
              )}

              {Number(summary.max_refundable_amount || 0) <= 1e-6 ? (
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="Không phát sinh hoàn tiền mặt"
                  description={`Giá trị hàng trả (${Number(summary.total_received_amount || 0).toLocaleString()} ₫) đã được cấn trừ vào phần công nợ chưa thu của đơn hàng. Số tiền hoàn tối đa: 0 ₫.`}
                />
              ) : (
                <Card size="small" style={{ marginBottom: 12 }}>
                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>
                      Chọn phương án thanh toán:
                    </div>
                    <Radio.Group
                      value={settlementType}
                      onChange={(e) => setSettlementType(e.target.value)}
                    >
                      <Radio value="REFUND">
                        Hoàn tiền theo phương thức gốc (tạo phiếu chi mới)
                      </Radio>
                      <Radio
                        value="CREDIT"
                        disabled={!summary.can_credit_customer}
                      >
                        Ghi có số dư khách hàng (Credit)
                      </Radio>
                    </Radio.Group>
                    {!summary.can_credit_customer && (
                      <div style={{ fontSize: 12, color: '#d46b08', marginTop: 4 }}>
                        Đơn POS khách lẻ chưa định danh — chỉ cho phép hoàn tiền theo phương thức gốc.
                      </div>
                    )}
                  </div>

                  {settlementType === 'CREDIT' && summary.can_credit_customer && (
                    <div style={{ marginBottom: 10 }}>
                      <Checkbox
                        checked={customerAgreed}
                        onChange={(e) => setCustomerAgreed(e.target.checked)}
                      >
                        Khách hàng đã đồng ý nhận ghi có vào số dư công nợ (Credit)
                      </Checkbox>
                    </div>
                  )}

                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>
                      Số tiền hoàn / ghi có (Gợi ý tối đa:{' '}
                      {Number(summary.max_refundable_amount || 0).toLocaleString()} ₫):
                    </div>
                    <InputNumber
                      style={{ width: 260 }}
                      min={0}
                      max={Number(summary.max_refundable_amount || 0)}
                      value={amount}
                      onChange={(val) => setAmount(Number(val || 0))}
                      formatter={(v) =>
                        `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
                      }
                      addonAfter="₫"
                    />
                  </div>
                </Card>
              )}

              <Input.TextArea
                rows={2}
                placeholder="Ghi chú kế toán (tùy chọn)..."
                value={settleNote}
                onChange={(e) => setSettleNote(e.target.value)}
                style={{ marginBottom: 10 }}
              />
              <Button
                type="primary"
                icon={<CheckCircleOutlined />}
                loading={settling}
                onClick={handleConfirmSettle}
              >
                {Number(summary.max_refundable_amount || 0) <= 1e-6
                  ? 'Xác nhận cấn trừ công nợ'
                  : settlementType === 'CREDIT'
                    ? 'Xác nhận ghi có cho khách hàng'
                    : 'Xác nhận hoàn tiền'}
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
};

export default SalesReturnAccountingModal;
