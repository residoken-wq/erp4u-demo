import { vnCalendarDay } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  RollbackOutlined,
  SaveOutlined,
  SendOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import {
  PURCHASE_RETURN_WAREHOUSE_OPTIONS,
  PurchaseReturnSettlementMethod,
  PurchaseReturnType,
  PooledChildPoSummary,
  allocatePooledReturnByChildPo,
  buildPooledChildItemOptions,
  computeDisplayReturnableQty,
  formatPooledChildItemLabel,
  round2,
  validateMaterialReturnDraftSelection,
  validateVendorReturnDraftSelection,
} from '../../utils/purchaseReturnHelper';

const { Text } = Typography;

interface VendorLineState {
  key: string;
  label: string;
  code?: string | null;
  goods_receipt_id: number;
  goods_receipt_code: string;
  receive_date?: string | null;
  goods_receipt_item_id: number;
  child_po_id: number | null;
  child_po_code: string | null;
  po_item_id: number | null;
  has_fixed_po_item: boolean;
  material_id: number | null;
  product_id: number | null;
  received_quantity: number;
  committed_quantity: number;
  receipt_returnable_quantity: number;
  returnable_quantity: number;
  receipt_unit_price: number;
  unit_price: number;
  po_unit_price: number;
  warehouse_code: string;
  packing_data?: any;
  selected: boolean;
  quantity: number;
  note: string;
}

interface MaterialLineState {
  goods_issue_item_id: number;
  material_id: number | null;
  label: string;
  code?: string | null;
  issued_quantity: number;
  committed_quantity: number;
  remaining_by_issue: number;
  supplier_stock_quantity: number;
  returnable_quantity: number;
  unit_price: number;
  warehouse_code: string;
  selected: boolean;
  quantity: number;
  note: string;
}

interface Props {
  open: boolean;
  returnType: PurchaseReturnType;
  poId?: number | null;
  goodsReceiptId?: number | null;
  goodsIssueId?: number | null;
  onClose: () => void;
  onSuccess?: (created?: any) => void;
}

const CreatePurchaseReturnModal: React.FC<Props> = ({
  open,
  returnType,
  poId,
  goodsReceiptId,
  goodsIssueId,
  onClose,
  onSuccess,
}) => {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [clientRequestId, setClientRequestId] = useState('');
  const [metaInfo, setMetaInfo] = useState<any>(null);
  const [vendorLines, setVendorLines] = useState<VendorLineState[]>([]);
  const [materialLines, setMaterialLines] = useState<MaterialLineState[]>([]);

  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [returnDate, setReturnDate] = useState<dayjs.Dayjs>(vnCalendarDay());
  const [settlementMethod, setSettlementMethod] =
    useState<PurchaseReturnSettlementMethod>(
      returnType === 'OUTSOURCING_MATERIAL_RETURN'
        ? 'NPL_RETURN_ONLY'
        : 'DEBT_OFFSET',
    );
  const [vatAdjustCode, setVatAdjustCode] = useState('');

  useEffect(() => {
    if (!open) {
      setClientRequestId('');
      setMetaInfo(null);
      setVendorLines([]);
      setMaterialLines([]);
      setReason('');
      setNote('');
      setVatAdjustCode('');
      setReturnDate(vnCalendarDay());
      return;
    }

    setClientRequestId(crypto.randomUUID());
    setSettlementMethod(
      returnType === 'OUTSOURCING_MATERIAL_RETURN'
        ? 'NPL_RETURN_ONLY'
        : 'DEBT_OFFSET',
    );

    const targetId =
      returnType === 'OUTSOURCING_MATERIAL_RETURN' ? goodsIssueId : poId;
    if (!targetId) return;

    let active = true;
    setLoading(true);
    const endpoint =
      returnType === 'OUTSOURCING_MATERIAL_RETURN'
        ? `/inventory/purchase-returns/returnable/goods-issue/${targetId}`
        : `/inventory/purchase-returns/returnable/po/${targetId}`;

    api
      .get(endpoint)
      .then((res) => {
        if (!active) return;
        const data = res.data;
        setMetaInfo(data);

        if (returnType === 'OUTSOURCING_MATERIAL_RETURN') {
          const items: any[] = data?.items || [];
          setMaterialLines(
            items.map((it) => {
              const returnableQty = computeDisplayReturnableQty(
                Number(it.issued_quantity || 0),
                Number(it.committed_quantity || 0),
                it.supplier_stock_quantity,
              );
              return {
                goods_issue_item_id: it.goods_issue_item_id,
                material_id: it.material_id || null,
                label: it.material_name || `NPL #${it.material_id}`,
                code: it.material_code || null,
                issued_quantity: Number(it.issued_quantity || 0),
                committed_quantity: Number(it.committed_quantity || 0),
                remaining_by_issue: Number(it.remaining_by_issue || 0),
                supplier_stock_quantity: Number(it.supplier_stock_quantity || 0),
                returnable_quantity:
                  it.returnable_quantity !== undefined
                    ? Number(it.returnable_quantity)
                    : returnableQty,
                unit_price: Number(it.unit_price || 0),
                warehouse_code: it.default_warehouse_code || 'KHO_NPL',
                selected: false,
                quantity: 0,
                note: '',
              };
            }),
          );
        } else {
          const receiptItems: any[] = data?.receipt_items || [];
          const filtered = goodsReceiptId
            ? receiptItems.filter(
                (r) => Number(r.goods_receipt_id) === Number(goodsReceiptId),
              )
            : receiptItems;

          setVendorLines(
            filtered.map((it) => {
              const name =
                it.material_name ||
                it.product_name ||
                (it.material_id
                  ? `NPL #${it.material_id}`
                  : `SP #${it.product_id}`);
              const code = it.material_code || it.product_sku || null;
              const returnableQty =
                it.returnable_quantity !== undefined
                  ? Number(it.returnable_quantity)
                  : computeDisplayReturnableQty(
                      Number(it.received_quantity || 0),
                      Number(it.committed_quantity || 0),
                    );
              const receiptUnitPrice = Number(it.unit_price || 0);
              const poUnitPrice = Number(it.po_unit_price || 0);
              return {
                key: `gri-${it.goods_receipt_item_id}`,
                label: name,
                code,
                goods_receipt_id: it.goods_receipt_id,
                goods_receipt_code: it.goods_receipt_code,
                receive_date: it.receive_date || null,
                goods_receipt_item_id: it.goods_receipt_item_id,
                child_po_id: it.child_po_id || null,
                child_po_code: it.child_po_code || null,
                po_item_id: it.po_item_id || null,
                has_fixed_po_item: Boolean(it.po_item_id),
                material_id: it.material_id || null,
                product_id: it.product_id || null,
                received_quantity: Number(it.received_quantity || 0),
                committed_quantity: Number(it.committed_quantity || 0),
                receipt_returnable_quantity: returnableQty,
                returnable_quantity: returnableQty,
                receipt_unit_price: receiptUnitPrice,
                unit_price: receiptUnitPrice || poUnitPrice,
                po_unit_price: poUnitPrice,
                warehouse_code: it.default_warehouse_code || 'KHO_NPL',
                packing_data: it.packing_data || null,
                selected: Boolean(goodsReceiptId && returnableQty > 0),
                quantity:
                  goodsReceiptId && returnableQty > 0 ? returnableQty : 0,
                note: '',
              };
            }),
          );
        }
      })
      .catch((err: any) => {
        if (!active) return;
        message.error(
          err?.response?.data?.message ||
            'Không thể tải thông tin số lượng còn được trả',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, returnType, poId, goodsReceiptId, goodsIssueId]);

  const poItemReturnableMap = useMemo(() => {
    const map: Record<number, number> = {};
    for (const p of metaInfo?.po_items || []) {
      if (p?.po_item_id) {
        map[Number(p.po_item_id)] = Number(p.returnable_quantity || 0);
      }
    }
    return map;
  }, [metaInfo]);

  const pooledAllocations = useMemo(() => {
    if (returnType !== 'VENDOR_RETURN' || !metaInfo?.is_pooled) {
      return { error: null, allocations: [] };
    }
    const childPos: PooledChildPoSummary[] = metaInfo?.child_pos || [];
    return allocatePooledReturnByChildPo(vendorLines, childPos);
  }, [returnType, metaInfo, vendorLines]);

  const estimatedTotal = useMemo(() => {
    if (returnType === 'OUTSOURCING_MATERIAL_RETURN') {
      return round2(
        materialLines
          .filter((l) => l.selected && Number(l.quantity) > 0)
          .reduce(
            (sum, l) => sum + Number(l.quantity) * Number(l.unit_price || 0),
            0,
          ),
      );
    }
    return round2(
      vendorLines
        .filter((l) => l.selected && Number(l.quantity) > 0)
        .reduce(
          (sum, l) => sum + Number(l.quantity) * Number(l.unit_price || 0),
          0,
        ),
    );
  }, [returnType, vendorLines, materialLines]);

  const handleSubmit = async (submitImmediately: boolean) => {
    if (!metaInfo?.eligible) {
      message.warning(
        metaInfo?.ineligible_reason || 'Chứng từ chưa đủ điều kiện trả hàng',
      );
      return;
    }

    if (returnType === 'OUTSOURCING_MATERIAL_RETURN') {
      const err = validateMaterialReturnDraftSelection({
        lines: materialLines,
        reason,
      });
      if (err) {
        message.warning(err);
        return;
      }
    } else {
      const err = validateVendorReturnDraftSelection({
        lines: vendorLines,
        reason,
        isPooled: Boolean(metaInfo?.is_pooled),
        poItemReturnableMap,
      });
      if (err) {
        message.warning(err);
        return;
      }
      if (metaInfo?.is_pooled && pooledAllocations.error) {
        message.warning(pooledAllocations.error);
        return;
      }
    }

    if (!clientRequestId || submitting) return;
    setSubmitting(true);
    try {
      const selectedItems =
        returnType === 'OUTSOURCING_MATERIAL_RETURN'
          ? materialLines
              .filter((l) => l.selected && Number(l.quantity) > 0)
              .map((l) => ({
                goods_issue_item_id: l.goods_issue_item_id,
                material_id: l.material_id,
                warehouse_code: l.warehouse_code || 'KHO_NPL',
                quantity: Number(l.quantity),
                note: l.note?.trim() || undefined,
              }))
          : vendorLines
              .filter((l) => l.selected && Number(l.quantity) > 0)
              .map((l) => ({
                child_po_id: l.child_po_id,
                po_item_id: l.po_item_id,
                goods_receipt_item_id: l.goods_receipt_item_id,
                material_id: l.material_id,
                product_id: l.product_id,
                warehouse_code: l.warehouse_code,
                quantity: Number(l.quantity),
                packing_data: l.packing_data || undefined,
                note: l.note?.trim() || undefined,
              }));

      const payload: any = {
        return_type: returnType,
        po_id:
          returnType === 'VENDOR_RETURN' ? poId : metaInfo?.po_id || undefined,
        goods_receipt_id:
          returnType === 'VENDOR_RETURN'
            ? goodsReceiptId || undefined
            : undefined,
        goods_issue_id:
          returnType === 'OUTSOURCING_MATERIAL_RETURN'
            ? goodsIssueId
            : undefined,
        supplier_id: metaInfo?.supplier_id || undefined,
        warehouse_code:
          selectedItems[0]?.warehouse_code ||
          (returnType === 'OUTSOURCING_MATERIAL_RETURN' ? 'KHO_NPL' : 'KHO_TP'),
        settlement_method:
          returnType === 'OUTSOURCING_MATERIAL_RETURN'
            ? 'NPL_RETURN_ONLY'
            : settlementMethod,
        supplier_vat_adjust_code:
          returnType === 'VENDOR_RETURN' && vatAdjustCode.trim()
            ? vatAdjustCode.trim()
            : undefined,
        reason: reason.trim(),
        note: note.trim() || undefined,
        return_date: returnDate ? returnDate.format('YYYY-MM-DD') : undefined,
        client_request_id: clientRequestId,
        submit: submitImmediately,
        items: selectedItems,
      };

      const res = await api.post('/inventory/purchase-returns', payload);
      setClientRequestId('');

      if (submitImmediately) {
        message.success(
          returnType === 'OUTSOURCING_MATERIAL_RETURN'
            ? 'Đã tạo phiếu nhập hoàn NPL (Chờ kho xác nhận)'
            : 'Đã tạo phiếu trả hàng NCC (Chờ kho xuất)',
        );
      } else {
        message.success(`Đã lưu nháp phiếu ${res.data?.code || ''}`);
      }
      onSuccess?.(res.data);
      onClose();
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || 'Lỗi tạo phiếu trả hàng / hoàn NPL',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const titleText =
    returnType === 'OUTSOURCING_MATERIAL_RETURN'
      ? `Lập phiếu Nhập Hoàn NPL Gia Công${
          metaInfo?.goods_issue_code ? ` — ${metaInfo.goods_issue_code}` : ''
        }`
      : metaInfo?.is_pooled
      ? `Trả hàng NCC theo PO Gộp — ${metaInfo?.po_code || ''}`
      : `Lập phiếu Trả hàng NCC — ${metaInfo?.po_code || ''}`;

  const childPosList: any[] = metaInfo?.child_pos || [];

  return (
    <Modal
      title={
        <Space>
          <RollbackOutlined style={{ color: '#cf1322' }} />
          <span>{titleText}</span>
        </Space>
      }
      open={open}
      onCancel={onClose}
      width={1080}
      style={{ top: 24 }}
      destroyOnClose
      footer={
        <Space>
          <Button onClick={onClose}>Đóng</Button>
          <Button
            icon={<SaveOutlined />}
            loading={submitting}
            disabled={loading || !metaInfo?.eligible}
            onClick={() => handleSubmit(false)}
          >
            Lưu nháp
          </Button>
          <Button
            type="primary"
            icon={<SendOutlined />}
            loading={submitting}
            disabled={loading || !metaInfo?.eligible}
            onClick={() => handleSubmit(true)}
          >
            Gửi Kho xác nhận
          </Button>
        </Space>
      }
    >
      <Spin spinning={loading}>
        {metaInfo && !metaInfo.eligible && (
          <Alert
            type="error"
            showIcon
            message="Không đủ điều kiện lập phiếu"
            description={metaInfo.ineligible_reason}
            style={{ marginBottom: 12 }}
          />
        )}

        {metaInfo?.policy?.is_overdue && (
          <Alert
            type="warning"
            showIcon
            icon={<WarningOutlined />}
            message="Cảnh báo quá thời hạn trả hàng (> 30 ngày)"
            description={
              metaInfo.policy.warning_message ||
              `Đã quá ${metaInfo.policy.elapsed_days} ngày kể từ ngày nhận/xuất gốc (ngưỡng ${metaInfo.policy.window_days} ngày). Hệ thống vẫn cho phép lập phiếu theo chính sách mở.`
            }
            style={{ marginBottom: 12 }}
          />
        )}

        {metaInfo && (
          <div
            style={{
              background: '#fafafa',
              padding: '8px 12px',
              borderRadius: 6,
              marginBottom: 12,
              display: 'flex',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <Space wrap>
              <Text>
                <b>NCC / Đối tác:</b> {metaInfo.supplier_name || '—'}
              </Text>
              {metaInfo.po_code && (
                <Tag color={metaInfo.is_pooled ? 'purple' : 'blue'}>
                  {metaInfo.is_pooled ? 'PO Gộp: ' : 'PO: '}
                  {metaInfo.po_code}
                </Tag>
              )}
              {metaInfo.goods_issue_code && (
                <Tag color="orange">PXK: {metaInfo.goods_issue_code}</Tag>
              )}
            </Space>
            <Text type="secondary">
              Tổng giá trị hàng tạm tính (chưa VAT):{' '}
              <b style={{ color: '#cf1322' }}>
                {estimatedTotal.toLocaleString()} ₫
              </b>
            </Text>
          </div>
        )}

        {returnType === 'VENDOR_RETURN' && metaInfo?.is_pooled && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="PO Gộp (POOLED): Bắt buộc phân bổ từng dòng trả về đúng PO con"
            description={
              pooledAllocations.allocations.length > 0 ? (
                <Space wrap size={6}>
                  <span>Phân bổ hiện tại:</span>
                  {pooledAllocations.allocations.map((a) => (
                    <Tag key={a.child_po_id} color="purple">
                      {a.child_po_code}: {a.total_quantity}
                    </Tag>
                  ))}
                </Space>
              ) : (
                'Chọn các dòng hàng từ phiếu nhập đã hoàn tất; hệ thống sẽ đối chiếu và ghi nhận đúng từng PO con.'
              )
            }
          />
        )}

        {returnType === 'VENDOR_RETURN' ? (
          <Table
            dataSource={vendorLines}
            rowKey="key"
            size="small"
            pagination={false}
            scroll={{ x: 960, y: 300 }}
            columns={[
              {
                title: 'Chọn',
                width: 55,
                align: 'center',
                render: (_: any, r: VendorLineState) => (
                  <Checkbox
                    checked={r.selected}
                    disabled={r.returnable_quantity <= 0}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setVendorLines((prev) =>
                        prev.map((x) =>
                          x.key === r.key
                            ? {
                                ...x,
                                selected: checked,
                                quantity:
                                  checked && x.quantity <= 0
                                    ? x.returnable_quantity
                                    : checked
                                    ? x.quantity
                                    : 0,
                              }
                            : x,
                        ),
                      );
                    }}
                  />
                ),
              },
              {
                title: 'Phiếu nhập / PO con',
                width: 210,
                render: (_: any, r: VendorLineState) => {
                  const childOptions = metaInfo?.is_pooled
                    ? buildPooledChildItemOptions(r, childPosList)
                    : [];
                  const selectOptions =
                    r.has_fixed_po_item &&
                    r.po_item_id &&
                    !childOptions.some((o) => o.value === r.po_item_id)
                      ? [
                          {
                            value: r.po_item_id,
                            label: formatPooledChildItemLabel(
                              r.child_po_code || `PO #${r.child_po_id}`,
                              r.unit_price,
                            ),
                          },
                          ...childOptions,
                        ]
                      : childOptions;
                  return (
                    <div>
                      <Tag color="blue">{r.goods_receipt_code}</Tag>
                      {metaInfo?.is_pooled && (
                        <div style={{ marginTop: 2 }}>
                          <Select
                            size="small"
                            style={{ width: '100%' }}
                            value={r.po_item_id ?? undefined}
                            placeholder="Chọn PO con & đơn giá..."
                            disabled={r.has_fixed_po_item}
                            onChange={(val) => {
                              const picked = childOptions.find(
                                (o) => o.value === Number(val),
                              );
                              if (!picked) return;
                              setVendorLines((prev) =>
                                prev.map((x) => {
                                  if (x.key !== r.key) return x;
                                  const nextReturnable =
                                    picked.received_quantity > 0
                                      ? Math.min(
                                          x.receipt_returnable_quantity,
                                          picked.returnable_quantity,
                                        )
                                      : x.receipt_returnable_quantity;
                                  const nextQty = x.selected
                                    ? Math.min(
                                        x.quantity > 0 ? x.quantity : nextReturnable,
                                        nextReturnable,
                                      )
                                    : 0;
                                  return {
                                    ...x,
                                    child_po_id: picked.child_po_id,
                                    child_po_code: picked.child_po_code,
                                    po_item_id: picked.po_item_id,
                                    unit_price:
                                      x.receipt_unit_price > 0
                                        ? x.receipt_unit_price
                                        : picked.unit_price,
                                    returnable_quantity: nextReturnable,
                                    quantity: nextQty,
                                  };
                                }),
                              );
                            }}
                            options={selectOptions.map((o) => ({
                              value: o.value,
                              label: o.label,
                            }))}
                          />
                        </div>
                      )}
                    </div>
                  );
                },
              },
              {
                title: 'Mặt hàng',
                render: (_: any, r: VendorLineState) => (
                  <div>
                    <b>{r.label}</b>
                    {r.code && (
                      <div style={{ fontSize: 11, color: '#888' }}>
                        {r.code}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                title: 'Đơn giá',
                dataIndex: 'unit_price',
                width: 105,
                align: 'right',
                render: (v: number) => `${Number(v || 0).toLocaleString('vi-VN')} ₫`,
              },
              {
                title: 'Đã nhập',
                dataIndex: 'received_quantity',
                width: 85,
                align: 'right',
                render: (v: number) => Number(v).toLocaleString(),
              },
              {
                title: 'Còn được trả',
                dataIndex: 'returnable_quantity',
                width: 105,
                align: 'right',
                render: (v: number) => (
                  <b style={{ color: v > 0 ? '#389e0d' : '#999' }}>
                    {Number(v).toLocaleString()}
                  </b>
                ),
              },
              {
                title: 'SL trả',
                width: 145,
                render: (_: any, r: VendorLineState) => (
                  <Space size={4}>
                    <InputNumber
                      size="small"
                      min={0}
                      max={r.returnable_quantity}
                      step={1}
                      value={r.quantity}
                      disabled={r.returnable_quantity <= 0}
                      style={{ width: 82 }}
                      onChange={(val) => {
                        const num = Number(val || 0);
                        setVendorLines((prev) =>
                          prev.map((x) =>
                            x.key === r.key
                              ? {
                                  ...x,
                                  quantity: num,
                                  selected: num > 0,
                                }
                              : x,
                          ),
                        );
                      }}
                    />
                    {r.returnable_quantity > 0 && (
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, fontSize: 11 }}
                        onClick={() =>
                          setVendorLines((prev) =>
                            prev.map((x) =>
                              x.key === r.key
                                ? {
                                    ...x,
                                    selected: true,
                                    quantity: r.returnable_quantity,
                                  }
                                : x,
                            ),
                          )
                        }
                      >
                        Max
                      </Button>
                    )}
                  </Space>
                ),
              },
              {
                title: 'Kho xuất trả',
                width: 175,
                render: (_: any, r: VendorLineState) => (
                  <Select
                    size="small"
                    style={{ width: '100%' }}
                    value={r.warehouse_code}
                    options={PURCHASE_RETURN_WAREHOUSE_OPTIONS}
                    onChange={(val) =>
                      setVendorLines((prev) =>
                        prev.map((x) =>
                          x.key === r.key ? { ...x, warehouse_code: val } : x,
                        ),
                      )
                    }
                  />
                ),
              },
            ]}
          />
        ) : (
          <Table
            dataSource={materialLines}
            rowKey="goods_issue_item_id"
            size="small"
            pagination={false}
            scroll={{ x: 880, y: 300 }}
            columns={[
              {
                title: 'Chọn',
                width: 55,
                align: 'center',
                render: (_: any, r: MaterialLineState) => (
                  <Checkbox
                    checked={r.selected}
                    disabled={r.returnable_quantity <= 0}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setMaterialLines((prev) =>
                        prev.map((x) =>
                          x.goods_issue_item_id === r.goods_issue_item_id
                            ? {
                                ...x,
                                selected: checked,
                                quantity:
                                  checked && x.quantity <= 0
                                    ? x.returnable_quantity
                                    : checked
                                    ? x.quantity
                                    : 0,
                              }
                            : x,
                        ),
                      );
                    }}
                  />
                ),
              },
              {
                title: 'Nguyên phụ liệu',
                render: (_: any, r: MaterialLineState) => (
                  <div>
                    <b>{r.label}</b>
                    {r.code && (
                      <div style={{ fontSize: 11, color: '#888' }}>
                        {r.code}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                title: 'Đã xuất',
                dataIndex: 'issued_quantity',
                width: 90,
                align: 'right',
                render: (v: number) => Number(v).toLocaleString(),
              },
              {
                title: 'Tồn tại xưởng',
                dataIndex: 'supplier_stock_quantity',
                width: 110,
                align: 'right',
                render: (v: number) => Number(v).toLocaleString(),
              },
              {
                title: 'Còn được hoàn',
                dataIndex: 'returnable_quantity',
                width: 115,
                align: 'right',
                render: (v: number) => (
                  <b style={{ color: v > 0 ? '#389e0d' : '#999' }}>
                    {Number(v).toLocaleString()}
                  </b>
                ),
              },
              {
                title: 'SL nhập hoàn',
                width: 150,
                render: (_: any, r: MaterialLineState) => (
                  <Space size={4}>
                    <InputNumber
                      size="small"
                      min={0}
                      max={r.returnable_quantity}
                      step={1}
                      value={r.quantity}
                      disabled={r.returnable_quantity <= 0}
                      style={{ width: 85 }}
                      onChange={(val) => {
                        const num = Number(val || 0);
                        setMaterialLines((prev) =>
                          prev.map((x) =>
                            x.goods_issue_item_id === r.goods_issue_item_id
                              ? { ...x, quantity: num, selected: num > 0 }
                              : x,
                          ),
                        );
                      }}
                    />
                    {r.returnable_quantity > 0 && (
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, fontSize: 11 }}
                        onClick={() =>
                          setMaterialLines((prev) =>
                            prev.map((x) =>
                              x.goods_issue_item_id === r.goods_issue_item_id
                                ? {
                                    ...x,
                                    selected: true,
                                    quantity: r.returnable_quantity,
                                  }
                                : x,
                            ),
                          )
                        }
                      >
                        Max
                      </Button>
                    )}
                  </Space>
                ),
              },
              {
                title: 'Kho nhập hoàn',
                width: 175,
                render: (_: any, r: MaterialLineState) => (
                  <Select
                    size="small"
                    style={{ width: '100%' }}
                    value={r.warehouse_code}
                    options={PURCHASE_RETURN_WAREHOUSE_OPTIONS}
                    onChange={(val) =>
                      setMaterialLines((prev) =>
                        prev.map((x) =>
                          x.goods_issue_item_id === r.goods_issue_item_id
                            ? { ...x, warehouse_code: val }
                            : x,
                        ),
                      )
                    }
                  />
                ),
              },
            ]}
          />
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: 12,
            marginTop: 14,
          }}
        >
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
              Lý do trả hàng / hoàn NPL <span style={{ color: 'red' }}>*</span>
            </div>
            <Input
              placeholder="VD: Vải lỗi dệt / NPL dư sau sản xuất..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
              Ngày trả / hoàn dự kiến
            </div>
            <DatePicker
              style={{ width: '100%' }}
              value={returnDate}
              onChange={(d) => setReturnDate(d || vnCalendarDay())}
              format="DD/MM/YYYY"
            />
          </div>
          {returnType === 'VENDOR_RETURN' && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                Phương thức tất toán dự kiến
              </div>
              <Radio.Group
                value={settlementMethod}
                onChange={(e) => setSettlementMethod(e.target.value)}
              >
                <Radio value="DEBT_OFFSET">Cấn trừ công nợ</Radio>
                <Radio value="CASH_REFUND">NCC hoàn tiền</Radio>
              </Radio.Group>
            </div>
          )}
          {returnType === 'VENDOR_RETURN' && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                Số HĐ VAT điều chỉnh NCC (nếu có)
              </div>
              <Input
                placeholder="VD: HD-DC-00123"
                value={vatAdjustCode}
                onChange={(e) => setVatAdjustCode(e.target.value)}
              />
            </div>
          )}
        </div>

        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
            Ghi chú nội bộ
          </div>
          <Input.TextArea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ghi chú thêm cho Kho / Kế toán..."
          />
        </div>
      </Spin>
    </Modal>
  );
};

export default CreatePurchaseReturnModal;
