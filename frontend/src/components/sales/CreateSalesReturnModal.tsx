import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  message,
} from 'antd';
import { RollbackOutlined, WarningOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import { createPortalRequestId } from '../../utils/portalRequestId';
import {
  RETURN_QUALITY_OPTIONS,
  RETURN_WAREHOUSE_OPTIONS,
  SalesReturnQualityStatus,
  getDefaultWarehouseForQuality,
  validateReturnDraftSelection,
} from '../../utils/salesReturnHelper';

interface IssueGroupRow {
  issue_group_key: string;
  sales_order_item_id: number | null;
  sales_delivery_id: number | null;
  sales_delivery_item_id: number | null;
  source_type: string;
  sold_sku: string;
  is_combo: boolean;
  issued_sold_quantity: number;
  returned_sold_quantity: number;
  reserved_sold_quantity: number;
  returnable_sold_quantity: number;
  needs_reconciliation?: boolean;
  reconciliation_notes?: string[];
  components?: Array<{
    component_sku: string;
    combo_ratio: number;
    warehouse_code: string;
    lot_code: string | null;
  }>;
  selected: boolean;
  requested_quantity: number;
  quality_status: SalesReturnQualityStatus;
  target_warehouse_code: string;
  lot_code: string;
  line_reason: string;
}

interface Props {
  open: boolean;
  salesOrderId: number | null;
  orderCode?: string;
  filterDeliveryId?: number | null;
  onClose: () => void;
  onSuccess: () => void;
}

const CreateSalesReturnModal: React.FC<Props> = ({
  open,
  salesOrderId,
  orderCode,
  filterDeliveryId,
  onClose,
  onSuccess,
}) => {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [returnableInfo, setReturnableInfo] = useState<any>(null);
  const [rows, setRows] = useState<IssueGroupRow[]>([]);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const submittingRef = useRef(false);
  const requestKeyRef = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    requestKeyRef.current = null;
    if (!open || !salesOrderId) {
      setReturnableInfo(null);
      setRows([]);
      setReason('');
      setNote('');
      return;
    }

    let active = true;
    setLoading(true);
    api
      .get(`/sales/${salesOrderId}/returnable`)
      .then((res) => {
        if (!active) return;
        const data = res.data;
        setReturnableInfo(data);
        const groups: any[] = data?.issue_groups || [];
        const mapped: IssueGroupRow[] = groups
          .filter((g) => Number(g.returnable_sold_quantity) > 0)
          .map((g) => {
            const matchesFilter = filterDeliveryId
              ? Number(g.sales_delivery_id) === Number(filterDeliveryId)
              : false;
            const firstLot =
              (g.components || [])
                .map((c: any) => c.lot_code)
                .find((l: any) => Boolean(l)) || '';
            return {
              ...g,
              selected: matchesFilter,
              requested_quantity: matchesFilter
                ? Number(g.returnable_sold_quantity || 0)
                : Number(g.returnable_sold_quantity || 0),
              quality_status: 'GOOD',
              target_warehouse_code: 'KHO_TP',
              lot_code: firstLot,
              line_reason: '',
            };
          });
        setRows(mapped);
      })
      .catch((err: any) => {
        if (!active) return;
        message.error(
          err?.response?.data?.message ||
            'Không thể tải thông tin nguồn xuất để trả hàng',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, salesOrderId, filterDeliveryId]);

  const updateRow = (groupKey: string, patch: Partial<IssueGroupRow>) => {
    setRows((prev) =>
      prev.map((r) =>
        r.issue_group_key === groupKey ? { ...r, ...patch } : r,
      ),
    );
  };

  const handleSubmit = async (submitImmediately: boolean) => {
    if (!salesOrderId || submittingRef.current) return;
    const validationErr = validateReturnDraftSelection(rows, reason);
    if (validationErr) {
      message.warning(validationErr);
      return;
    }

    const selectedItems = rows
      .filter((r) => r.selected && Number(r.requested_quantity) > 0)
      .map((r) => ({
        issue_group_key: r.issue_group_key,
        requested_quantity: Number(r.requested_quantity),
        quality_status: r.quality_status,
        target_warehouse_code: r.target_warehouse_code,
        lot_code: r.lot_code?.trim() || undefined,
        reason: r.line_reason?.trim() || undefined,
      }));

    const payloadSignature = JSON.stringify({
      salesOrderId,
      reason: reason.trim(),
      note: note.trim(),
      submitImmediately,
      selectedItems,
    });
    if (!requestKeyRef.current || requestKeyRef.current.signature !== payloadSignature) {
      requestKeyRef.current = {
        signature: payloadSignature,
        key: createPortalRequestId(),
      };
    }
    const requestKey = requestKeyRef.current.key;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      await api.post(
        `/sales/${salesOrderId}/returns`,
        {
          reason: reason.trim(),
          note: note.trim() || undefined,
          request_key: requestKey,
          submit: submitImmediately,
          items: selectedItems,
        },
        { headers: { 'x-client-request-id': requestKey } },
      );
      requestKeyRef.current = null;
      message.success(
        submitImmediately
          ? 'Đã lập và gửi duyệt phiếu trả hàng!'
          : 'Đã lưu nháp phiếu trả hàng!',
      );
      onSuccess();
      onClose();
    } catch (err: any) {
      message.error(
        err?.response?.data?.message || 'Lỗi khi tạo phiếu trả hàng',
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={
        <Space>
          <RollbackOutlined style={{ color: '#cf1322' }} />
          <span>
            Khách Trả Hàng — Đơn {returnableInfo?.order_code || orderCode || `#${salesOrderId}`}
          </span>
        </Space>
      }
      open={open}
      onCancel={onClose}
      width={1020}
      destroyOnClose
      footer={[
        <Button key="close" onClick={onClose}>
          Đóng
        </Button>,
        <Button
          key="draft"
          disabled={!returnableInfo?.eligible || rows.length === 0}
          loading={submitting}
          onClick={() => handleSubmit(false)}
        >
          Lưu nháp
        </Button>,
        <Button
          key="submit"
          type="primary"
          disabled={!returnableInfo?.eligible || rows.length === 0}
          loading={submitting}
          onClick={() => handleSubmit(true)}
        >
          Gửi duyệt
        </Button>,
      ]}
    >
      {loading ? (
        <div style={{ textAlign: 'center', padding: 40 }}>
          <Spin tip="Đang tải nguồn xuất kho..." />
        </div>
      ) : (
        <>
          {returnableInfo && !returnableInfo.eligible && (
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 14 }}
              message="Đơn hàng chưa đủ điều kiện trả hàng"
              description={returnableInfo.ineligible_reason}
            />
          )}

          {returnableInfo?.eligible && returnableInfo?.policy?.is_overdue && (
            <Alert
              type="warning"
              showIcon
              icon={<WarningOutlined />}
              style={{ marginBottom: 14 }}
              message={`Đơn hàng đã quá thời hạn trả hàng (${returnableInfo.policy.window_days} ngày)`}
              description={
                <span>
                  Thời gian đã qua: <b>{returnableInfo.policy.elapsed_days} ngày</b>
                  {returnableInfo.policy.reference_date
                    ? ` (từ ${dayjs(returnableInfo.policy.reference_date).format('DD/MM/YYYY')})`
                    : ''}
                  . Bạn vẫn có thể gửi phiếu trả, nhưng quản lý sẽ cần nhập{' '}
                  <b>lý do duyệt ngoại lệ</b> khi duyệt.
                </span>
              }
            />
          )}

          {returnableInfo?.needs_reconciliation && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 14 }}
              message="Đơn hàng cũ có dữ liệu giá vốn cần Kế toán đối soát"
              description="Bạn vẫn có thể lập phiếu trả số lượng và nhập lại kho; phần giá vốn/tài chính sẽ được đối soát ở bước Kế toán."
            />
          )}

          <div style={{ marginBottom: 12 }}>
            <div style={{ marginBottom: 4, fontWeight: 600 }}>
              Lý do trả hàng <span style={{ color: '#ff4d4f' }}>*</span>
            </div>
            <Input.TextArea
              rows={2}
              placeholder="VD: Khách đổi size, sản phẩm lỗi đường may, giao dư..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div style={{ marginBottom: 14 }}>
            <div style={{ marginBottom: 4, fontWeight: 500 }}>Ghi chú thêm</div>
            <Input
              placeholder="Thông tin liên hệ / ghi chú cho quản lý và kho..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <Table
            dataSource={rows}
            rowKey="issue_group_key"
            size="small"
            pagination={false}
            scroll={{ x: 880 }}
            locale={{ emptyText: 'Không còn dòng hàng nào có thể trả' }}
            columns={[
              {
                title: 'Chọn',
                width: 55,
                align: 'center',
                render: (_: any, r: IssueGroupRow) => (
                  <Checkbox
                    checked={r.selected}
                    onChange={(e) =>
                      updateRow(r.issue_group_key, { selected: e.target.checked })
                    }
                  />
                ),
              },
              {
                title: 'Sản phẩm & Nguồn xuất',
                width: 220,
                render: (_: any, r: IssueGroupRow) => (
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {r.sold_sku}{' '}
                      {r.is_combo && <Tag color="purple">Combo đủ bộ</Tag>}
                    </div>
                    <div style={{ fontSize: 11, color: '#666' }}>
                      Nguồn:{' '}
                      <Tag
                        color={r.source_type === 'POS' ? 'green' : 'blue'}
                        style={{ fontSize: 10 }}
                      >
                        {r.source_type === 'POS'
                          ? 'POS'
                          : r.sales_delivery_id
                            ? `Phiếu giao #${r.sales_delivery_id}`
                            : r.source_type}
                      </Tag>
                    </div>
                    {r.is_combo && r.components && r.components.length > 0 && (
                      <div style={{ fontSize: 11, color: '#888' }}>
                        {r.components
                          .map((c) => `${c.component_sku} x${c.combo_ratio}`)
                          .join(', ')}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                title: 'Đã xuất',
                dataIndex: 'issued_sold_quantity',
                width: 75,
                align: 'center',
              },
              {
                title: 'Đã trả / Giữ',
                width: 95,
                align: 'center',
                render: (_: any, r: IssueGroupRow) => (
                  <span style={{ fontSize: 12 }}>
                    {r.returned_sold_quantity} /{' '}
                    <span style={{ color: '#fa8c16' }}>
                      {r.reserved_sold_quantity}
                    </span>
                  </span>
                ),
              },
              {
                title: 'Còn trả',
                dataIndex: 'returnable_sold_quantity',
                width: 75,
                align: 'center',
                render: (v: number) => <b style={{ color: '#389e0d' }}>{v}</b>,
              },
              {
                title: 'SL trả',
                width: 100,
                align: 'center',
                render: (_: any, r: IssueGroupRow) => (
                  <InputNumber
                    size="small"
                    min={0}
                    max={Number(r.returnable_sold_quantity)}
                    step={r.is_combo ? 1 : 1}
                    precision={r.is_combo ? 0 : 2}
                    disabled={!r.selected}
                    value={r.requested_quantity}
                    onChange={(val) =>
                      updateRow(r.issue_group_key, {
                        requested_quantity: Number(val || 0),
                      })
                    }
                    style={{ width: '100%' }}
                  />
                ),
              },
              {
                title: 'Tình trạng dự kiến',
                width: 170,
                render: (_: any, r: IssueGroupRow) => (
                  <Select
                    size="small"
                    disabled={!r.selected}
                    value={r.quality_status}
                    style={{ width: '100%' }}
                    options={RETURN_QUALITY_OPTIONS.map((o) => ({
                      label: o.label,
                      value: o.value,
                    }))}
                    onChange={(val) =>
                      updateRow(r.issue_group_key, {
                        quality_status: val,
                        target_warehouse_code: getDefaultWarehouseForQuality(val),
                      })
                    }
                  />
                ),
              },
              {
                title: 'Kho dự kiến',
                width: 150,
                render: (_: any, r: IssueGroupRow) => (
                  <Select
                    size="small"
                    disabled={!r.selected}
                    value={r.target_warehouse_code}
                    style={{ width: '100%' }}
                    options={RETURN_WAREHOUSE_OPTIONS}
                    onChange={(val) =>
                      updateRow(r.issue_group_key, {
                        target_warehouse_code: val,
                      })
                    }
                  />
                ),
              },
            ]}
          />
        </>
      )}
    </Modal>
  );
};

export default CreateSalesReturnModal;
