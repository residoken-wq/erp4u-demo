import { vnCalendarDay } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Input,
  InputNumber,
  Modal,
  Radio,
  Row,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  message,
} from 'antd';
import { DollarOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import {
  PURCHASE_RETURN_SETTLEMENT_META,
  PurchaseReturnSettlementMethod,
  computePurchaseReturnSettlementPreview,
} from '../../utils/purchaseReturnHelper';

interface Props {
  open: boolean;
  returnId: number | null;
  onClose: () => void;
  onSuccess?: () => void;
}

const PurchaseReturnSettleModal: React.FC<Props> = ({
  open,
  returnId,
  onClose,
  onSuccess,
}) => {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [summary, setSummary] = useState<any>(null);

  const [settlementMethod, setSettlementMethod] =
    useState<PurchaseReturnSettlementMethod>('DEBT_OFFSET');
  const [shippingFeeRefund, setShippingFeeRefund] = useState<number>(0);
  const [vatAdjustCode, setVatAdjustCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('BANK_TRANSFER');
  const [settleDate, setSettleDate] = useState<dayjs.Dayjs>(vnCalendarDay());
  const [note, setNote] = useState('');
  const [documentPrices, setDocumentPrices] = useState<Record<number, {
    unit_price?: number; vat_rate?: number; document?: string;
  }>>({});
  const reconciliationItems: { id: number; name?: string; quantity: number; po_id: number }[] = summary?.reconciliation_items || [];
  const updateDocumentPrice = (id: number, update: typeof documentPrices[number]) =>
    setDocumentPrices(current => ({ ...current, [id]: { ...current[id], ...update } }));
  const pricesComplete = reconciliationItems.every(({ id }) =>
    documentPrices[id]?.unit_price !== undefined && documentPrices[id]?.vat_rate !== undefined &&
    Boolean(documentPrices[id]?.document?.trim()));

  useEffect(() => {
    if (!open || !returnId) {
      setSummary(null);
      return;
    }

    let active = true;
    setLoading(true);
    api
      .get(`/inventory/purchase-returns/${returnId}/settlement-summary`)
      .then((res) => {
        if (!active) return;
        const data = res.data;
        setSummary(data);
        setShippingFeeRefund(Number(data?.shipping_fee_refund || 0));
        setVatAdjustCode('');
        setNote('');
        setDocumentPrices({});
        setSettleDate(vnCalendarDay());
        if (data?.return_type === 'OUTSOURCING_MATERIAL_RETURN') {
          setSettlementMethod('NPL_RETURN_ONLY');
        } else if (Number(data?.total_overpaid_amount || 0) > 0) {
          setSettlementMethod('CASH_REFUND');
        } else {
          setSettlementMethod('DEBT_OFFSET');
        }
      })
      .catch((err: any) => {
        if (!active) return;
        message.error(
          err?.response?.data?.message ||
            'Không thể tải thông tin gợi ý tất toán phiếu trả',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, returnId]);

  const preview = useMemo(() => {
    if (!summary?.reconciliation_items?.length) {
      return computePurchaseReturnSettlementPreview(summary, shippingFeeRefund);
    }
    const isPreVat = summary?.vat_basis === 'PRE_VAT';
    const byPoPreVat = new Map<number, number>();
    const byPoWithVat = new Map<number, number>();
    let addedGross = 0;
    for (const item of summary.reconciliation_items) {
      const price = documentPrices[item.id];
      const subtotal = Math.round(item.quantity * (price?.unit_price ?? 0) * 100) / 100;
      const vatAmt = isPreVat ? 0 : Math.round(subtotal * (price?.vat_rate ?? 0)) / 100;
      byPoPreVat.set(item.po_id, (byPoPreVat.get(item.po_id) || 0) + subtotal);
      byPoWithVat.set(item.po_id, (byPoWithVat.get(item.po_id) || 0) + subtotal + vatAmt);
      addedGross += subtotal + vatAmt;
    }
    return computePurchaseReturnSettlementPreview({
      ...summary,
      total_goods_amount: Number(summary.total_goods_amount || 0) + addedGross,
      po_breakdown: summary.po_breakdown.map((row: { po_id: number; pre_vat_goods_amount: number; goods_amount_with_vat?: number }) => ({
        ...row,
        pre_vat_goods_amount: Number(row.pre_vat_goods_amount || 0) + (byPoPreVat.get(row.po_id) || 0),
        goods_amount_with_vat: Number(row.goods_amount_with_vat ?? row.pre_vat_goods_amount ?? 0) + (byPoWithVat.get(row.po_id) || 0),
      })),
    }, shippingFeeRefund);
  }, [summary, shippingFeeRefund, documentPrices]);

  useEffect(() => {
    if (
      summary?.return_type === 'VENDOR_RETURN' &&
      settlementMethod === 'CASH_REFUND' &&
      preview.totalOverpaidAmount <= 1e-6
    ) {
      setSettlementMethod('DEBT_OFFSET');
    }
  }, [preview.totalOverpaidAmount, settlementMethod, summary?.return_type]);

  const handleSettle = async () => {
    if (!summary?.return_id) return;
    setSubmitting(true);
    try {
      const reqKey = `settle_pr_${summary.return_id}_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      await api.post(
        `/inventory/purchase-returns/${summary.return_id}/settle`,
        {
          settlement_method: settlementMethod,
          document_prices: reconciliationItems.map(({ id }) => ({ item_id: id, ...documentPrices[id] })),
          shipping_fee_refund:
            summary.return_type === 'VENDOR_RETURN'
              ? Number(shippingFeeRefund || 0)
              : 0,
          supplier_vat_adjust_code: vatAdjustCode.trim() || undefined,
          payment_method:
            settlementMethod === 'CASH_REFUND' ? paymentMethod : undefined,
          date: settleDate ? settleDate.format('YYYY-MM-DD') : undefined,
          note: note.trim() || undefined,
          request_key: reqKey,
        },
        { headers: { 'x-client-request-id': reqKey } },
      );

      message.success(
        settlementMethod === 'CASH_REFUND'
          ? `Đã chốt tất toán và tạo phiếu thu DRAFT chờ NCC hoàn tiền (${preview.totalOverpaidAmount.toLocaleString()} ₫)`
          : `Đã chốt tất toán phiếu ${summary.return_code}!`,
      );
      onSuccess?.();
      onClose();
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || 'Lỗi tất toán kế toán phiếu trả hàng',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isMaterialReturn =
    summary?.return_type === 'OUTSOURCING_MATERIAL_RETURN';

  return (
    <Modal
      title={
        <Space>
          <DollarOutlined style={{ color: '#272F72' }} />
          <span>
            Chốt Tất Toán Kế Toán — {summary?.return_code || ''}
          </span>
        </Space>
      }
      open={open}
      onCancel={onClose}
      onOk={handleSettle}
      confirmLoading={submitting}
      okText="Xác nhận chốt tất toán"
      cancelText="Hủy"
      okButtonProps={{ disabled: loading || !summary || !pricesComplete }}
      width={920}
      style={{ top: 24 }}
      destroyOnClose
    >
      <Spin spinning={loading}>
        {summary && (
          <>
            {reconciliationItems.length > 0 && (
              <Alert
                type="warning"
                showIcon
                message="Cần đối soát"
                description={reconciliationItems.map(({ id, name }) => (
                  <div key={id} style={{ marginTop: 8 }}>
                    <div>{name || 'Dòng #' + id}</div>
                    <Space wrap>
                      <InputNumber aria-label="Đơn giá trước VAT" placeholder="Đơn giá trước VAT"
                        min={0} precision={2}
                        onChange={value => updateDocumentPrice(id, { unit_price: value ?? undefined })} />
                      <InputNumber aria-label="VAT (%)" placeholder="VAT (%)" min={0} max={100}
                        onChange={value => updateDocumentPrice(id, { vat_rate: value ?? undefined })} />
                      <Input aria-label="Số chứng từ" placeholder="Số chứng từ" maxLength={250}
                        onChange={event => updateDocumentPrice(id, { document: event.target.value })} />
                    </Space>
                  </div>
                ))}
              />
            )}
            <Descriptions
              size="small"
              bordered
              column={{ xs: 1, sm: 2 }}
              style={{ marginBottom: 12 }}
            >
              <Descriptions.Item label="NCC / Nhà gia công">
                <b>{summary.supplier_name || '—'}</b>
              </Descriptions.Item>
              <Descriptions.Item label="Công nợ NCC hiện tại">
                <b style={{ color: '#cf1322' }}>
                  {Number(summary.supplier_debt || 0).toLocaleString()} ₫
                </b>
              </Descriptions.Item>
              <Descriptions.Item label="Chứng từ gốc">
                {summary.po_code && (
                  <Tag color={summary.is_pooled ? 'purple' : 'blue'}>
                    {summary.is_pooled ? 'PO Gộp: ' : 'PO: '}
                    {summary.po_code}
                  </Tag>
                )}
                {summary.goods_issue_code && (
                  <Tag color="orange">PXK: {summary.goods_issue_code}</Tag>
                )}
              </Descriptions.Item>
              <Descriptions.Item label={summary.vat_basis === 'PRE_VAT' ? 'Tiền hàng trả (trước VAT)' : 'Tiền hàng trả (gồm VAT)'}>
                <span>
                  {Number(summary.pre_vat_goods_amount || 0).toLocaleString()} ₫
                  {summary.vat_basis !== 'PRE_VAT' && Number(summary.vat_amount || 0) > 0 && (
                    <span style={{ color: '#888' }}>
                      {' '}
                      + VAT {Number(summary.vat_amount).toLocaleString()} ₫
                    </span>
                  )}
                </span>
              </Descriptions.Item>
            </Descriptions>

            <Row gutter={[12, 12]} style={{ marginBottom: 14 }}>
              <Col xs={24} sm={8}>
                <Card size="small" style={{ background: '#fafafa' }}>
                  <Statistic
                    title="Tổng giá trị trả (gợi ý)"
                    value={preview.totalAmount}
                    suffix="₫"
                    valueStyle={{ fontWeight: 700, fontSize: 18 }}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={8}>
                <Card size="small" style={{ background: '#e6f7ff' }}>
                  <Statistic
                    title="Giảm công nợ NCC (gợi ý)"
                    value={
                      isMaterialReturn
                        ? 0
                        : settlementMethod === 'DEBT_OFFSET'
                        ? preview.totalAmount
                        : preview.totalUnpaidOffsetAmount
                    }
                    suffix="₫"
                    valueStyle={{
                      color: '#096dd9',
                      fontWeight: 700,
                      fontSize: 18,
                    }}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={8}>
                <Card
                  size="small"
                  style={{
                    background:
                      preview.totalOverpaidAmount > 0 ? '#fff7e6' : '#f6ffed',
                  }}
                >
                  <Statistic
                    title="Tiền trả vượt chờ thu hoàn"
                    value={preview.totalOverpaidAmount}
                    suffix="₫"
                    valueStyle={{
                      color:
                        preview.totalOverpaidAmount > 0 ? '#d46b08' : '#389e0d',
                      fontWeight: 700,
                      fontSize: 18,
                    }}
                  />
                </Card>
              </Col>
            </Row>

            {!isMaterialReturn && preview.totalOverpaidAmount > 0 && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message="PO đã thanh toán vượt giá trị còn lại — cần thu hoàn tiền hoặc ghi có"
                description={`Số tiền đã trả vượt là ${preview.totalOverpaidAmount.toLocaleString()} ₫. Chọn "Tạo phiếu thu NCC hoàn tiền" để lập phiếu thu DRAFT chờ tiền về, hoặc "Cấn trừ công nợ / ghi có NCC" để chuyển sang cấn trừ công nợ.`}
              />
            )}

            {!isMaterialReturn ? (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                  gap: 12,
                  marginBottom: 12,
                }}
              >
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    Cước vận chuyển NCC đồng ý bù (₫)
                  </div>
                  <InputNumber
                    style={{ width: '100%' }}
                    min={0}
                    value={shippingFeeRefund}
                    onChange={(v) => setShippingFeeRefund(Number(v || 0))}
                    formatter={(v) =>
                      `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
                    }
                    parser={(v) => Number(v?.replace(/,/g, '') || 0)}
                    addonAfter="₫"
                  />
                </div>

                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    Số hóa đơn VAT điều chỉnh NCC
                  </div>
                  <Input
                    value={vatAdjustCode}
                    onChange={(e) => setVatAdjustCode(e.target.value)}
                    placeholder="VD: HD-DC-00123"
                  />
                </div>

                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    Ngày hạch toán / chứng từ
                  </div>
                  <DatePicker
                    style={{ width: '100%' }}
                    value={settleDate}
                    onChange={(d) => setSettleDate(d || vnCalendarDay())}
                    format="DD/MM/YYYY"
                  />
                </div>
              </div>
            ) : (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message="Hoàn chi phí NPL gia công (GOODS_RETURN_NPL)"
                description={
                  (summary.npl_cost_allocations || []).length > 0 ? (
                    <Space wrap>
                      <span>Phân bổ giảm chi phí về SO:</span>
                      {summary.npl_cost_allocations.map((a: any) => (
                        <Tag key={a.refCode} color="cyan">
                          {a.refCode}: {Number(a.amount || 0).toLocaleString()} ₫
                        </Tag>
                      ))}
                    </Space>
                  ) : (
                    'Nhập hoàn NPL về KHO_NPL không phát sinh thu chi tiền mặt.'
                  )
                }
              />
            )}

            {!isMaterialReturn && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                  Phương thức xử lý tài chính
                </div>
                <Radio.Group
                  value={settlementMethod}
                  onChange={(e) => setSettlementMethod(e.target.value)}
                >
                  <Space direction="vertical">
                    <Radio value="DEBT_OFFSET">
                      <b>
                        {PURCHASE_RETURN_SETTLEMENT_META.DEBT_OFFSET.label}
                      </b>{' '}
                      — Giảm công nợ NCC {preview.totalAmount.toLocaleString()} ₫
                    </Radio>
                    <Radio
                      value="CASH_REFUND"
                      disabled={preview.totalOverpaidAmount <= 1e-6}
                    >
                      <b>
                        {PURCHASE_RETURN_SETTLEMENT_META.CASH_REFUND.label}
                      </b>{' '}
                      — Tạo phiếu thu DRAFT{' '}
                      {preview.totalOverpaidAmount.toLocaleString()} ₫
                      {preview.totalUnpaidOffsetAmount > 0 &&
                        ` + giảm nợ ${preview.totalUnpaidOffsetAmount.toLocaleString()} ₫`}
                    </Radio>
                  </Space>
                </Radio.Group>
                {settlementMethod === 'CASH_REFUND' && (
                  <div style={{ marginTop: 8, maxWidth: 260 }}>
                    <div style={{ fontSize: 12, marginBottom: 4 }}>
                      Hình thức nhận hoàn tiền
                    </div>
                    <Radio.Group
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      size="small"
                    >
                      <Radio.Button value="BANK_TRANSFER">
                        Chuyển khoản
                      </Radio.Button>
                      <Radio.Button value="CASH">Tiền mặt</Radio.Button>
                    </Radio.Group>
                  </div>
                )}
              </div>
            )}

            {!isMaterialReturn && (summary.po_breakdown || []).length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                  Phân bổ đối trừ theo PO
                </div>
                <Table
                  dataSource={summary.po_breakdown}
                  rowKey="po_id"
                  size="small"
                  pagination={false}
                  columns={[
                    {
                      title: 'PO',
                      dataIndex: 'po_code',
                      render: (v: string) => <Tag color="blue">{v}</Tag>,
                    },
                    {
                      title: 'Giá trị PO',
                      dataIndex: 'po_total_amount',
                      align: 'right',
                      render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                    },
                    {
                      title: 'Đã thanh toán',
                      dataIndex: 'po_paid_amount',
                      align: 'right',
                      render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                    },
                    {
                      title: 'Hàng trả (+VAT)',
                      dataIndex: 'goods_amount_with_vat',
                      align: 'right',
                      render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                    },
                    {
                      title: 'Còn lại sau trả',
                      dataIndex: 'net_po_total_after_return',
                      align: 'right',
                      render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                    },
                  ]}
                />
              </div>
            )}

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                Ghi chú kế toán
              </div>
              <Input.TextArea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ghi chú đối soát công nợ / hoàn tiền..."
              />
            </div>
          </>
        )}
      </Spin>
    </Modal>
  );
};

export default PurchaseReturnSettleModal;
