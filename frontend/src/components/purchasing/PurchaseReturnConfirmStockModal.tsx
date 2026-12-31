import { vnCalendarDay } from '../../utils/dateUtils';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  DatePicker,
  Descriptions,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  message,
} from 'antd';
import { CheckCircleOutlined, WarningOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import useMobile from '../../hooks/useMobile';
import {
  PURCHASE_RETURN_TYPE_META,
  PURCHASE_RETURN_WAREHOUSE_OPTIONS,
  PurchaseReturnType,
} from '../../utils/purchaseReturnHelper';

interface Props {
  open: boolean;
  returnRecord: any;
  onClose: () => void;
  onSuccess?: () => void;
}

const PurchaseReturnConfirmStockModal: React.FC<Props> = ({
  open,
  returnRecord,
  onClose,
  onSuccess,
}) => {
  const isMobile = useMobile();
  const [headerWarehouse, setHeaderWarehouse] = useState('KHO_NPL');
  const [itemWarehouses, setItemWarehouses] = useState<Record<number, string>>({});
  const [returnDate, setReturnDate] = useState<dayjs.Dayjs>(vnCalendarDay());
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !returnRecord) return;
    setHeaderWarehouse(returnRecord.warehouse_code || 'KHO_NPL');
    const map: Record<number, string> = {};
    (returnRecord.items || []).forEach((it: any) => {
      map[it.id] = it.warehouse_code || returnRecord.warehouse_code || 'KHO_NPL';
    });
    setItemWarehouses(map);
    setReturnDate(
      returnRecord.return_date ? dayjs(returnRecord.return_date) : vnCalendarDay(),
    );
    setNote(returnRecord.note || '');
  }, [open, returnRecord]);

  const handleConfirm = async () => {
    if (!returnRecord?.id) return;
    setSubmitting(true);
    try {
      const confirmKey = `confirm_pr_${returnRecord.id}_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      await api.post(
        `/inventory/purchase-returns/${returnRecord.id}/confirm-stock`,
        {
          confirm_request_key: confirmKey,
          warehouse_code: headerWarehouse,
          return_date: returnDate ? returnDate.format('YYYY-MM-DD') : undefined,
          note: note.trim() || undefined,
          items: (returnRecord.items || []).map((it: any) => ({
            id: it.id,
            warehouse_code: itemWarehouses[it.id] || headerWarehouse,
          })),
        },
        { headers: { 'x-client-request-id': confirmKey } },
      );
      message.success(
        'Đã xác nhận xuất trả / nhập hoàn NPL — Tồn kho đã cập nhật',
      );
      onSuccess?.();
      onClose();
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || 'Lỗi xác nhận xuất trả / nhập hoàn kho',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isMaterialReturn =
    returnRecord?.return_type === 'OUTSOURCING_MATERIAL_RETURN';
  const typeMeta =
    PURCHASE_RETURN_TYPE_META[returnRecord?.return_type as PurchaseReturnType] || {
      label: returnRecord?.return_type,
      color: 'default',
    };

  return (
    <Modal
      title={
        <Space>
          <CheckCircleOutlined style={{ color: '#52c41a' }} />
          <span>
            {isMaterialReturn
              ? `Xác nhận Nhập Hoàn NPL — ${returnRecord?.code || ''}`
              : `Xác nhận Xuất Trả NCC — ${returnRecord?.code || ''}`}
          </span>
        </Space>
      }
      open={open}
      onCancel={onClose}
      onOk={handleConfirm}
      confirmLoading={submitting}
      okText={isMaterialReturn ? 'Xác nhận nhập hoàn kho' : 'Xác nhận xuất trả NCC'}
      cancelText="Hủy"
      width={860}
      destroyOnClose
    >
      {returnRecord?.is_overdue && (
        <Alert
          type="warning"
          showIcon
          icon={<WarningOutlined />}
          message={
            returnRecord.overdue_warning ||
            'Phiếu trả hàng quá thời hạn cảnh báo mềm (> 30 ngày)'
          }
          style={{ marginBottom: 12 }}
        />
      )}

      <Descriptions size="small" bordered column={{ xs: 1, sm: 2 }} style={{ marginBottom: 12 }}>
        <Descriptions.Item label="Loại phiếu">
          <Tag color={typeMeta.color}>{typeMeta.label}</Tag>
        </Descriptions.Item>
        <Descriptions.Item label="NCC / Nhà gia công">
          <b>{returnRecord?.supplier?.name || '—'}</b>
        </Descriptions.Item>
        <Descriptions.Item label="Chứng từ gốc">
          {returnRecord?.purchase_order?.po_code && (
            <Tag color="blue">PO: {returnRecord.purchase_order.po_code}</Tag>
          )}
          {returnRecord?.goods_receipt?.code && (
            <Tag color="green">PNK: {returnRecord.goods_receipt.code}</Tag>
          )}
          {returnRecord?.goods_issue?.code && (
            <Tag color="orange">PXK: {returnRecord.goods_issue.code}</Tag>
          )}
        </Descriptions.Item>
        <Descriptions.Item label="Lý do">
          {returnRecord?.reason || '—'}
        </Descriptions.Item>
      </Descriptions>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr',
          gap: 12,
          marginBottom: 12,
        }}
      >
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
            Kho mặc định {isMaterialReturn ? '(Nhập hoàn)' : '(Xuất trả)'}
          </div>
          <Select
            style={{ width: '100%' }}
            value={headerWarehouse}
            options={PURCHASE_RETURN_WAREHOUSE_OPTIONS}
            onChange={(val) => {
              setHeaderWarehouse(val);
              setItemWarehouses((prev) => {
                const next = { ...prev };
                Object.keys(next).forEach((k) => {
                  next[Number(k)] = val;
                });
                return next;
              });
            }}
          />
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
            Ngày thực {isMaterialReturn ? 'nhập hoàn' : 'xuất trả'}
          </div>
          <DatePicker
            style={{ width: '100%' }}
            value={returnDate}
            onChange={(d) => setReturnDate(d || vnCalendarDay())}
            format="DD/MM/YYYY"
          />
        </div>
      </div>

      <Table
        dataSource={returnRecord?.items || []}
        rowKey="id"
        size="small"
        pagination={false}
        columns={[
          {
            title: 'Mặt hàng',
            render: (_: any, it: any) => (
              <div>
                <b>
                  {it.material?.name ||
                    it.product?.name ||
                    (it.material_id
                      ? `NPL #${it.material_id}`
                      : `SP #${it.product_id}`)}
                </b>
                {(it.material?.code || it.product?.sku) && (
                  <div style={{ fontSize: 11, color: '#888' }}>
                    {it.material?.code || it.product?.sku}
                  </div>
                )}
              </div>
            ),
          },
          ...(returnRecord?.items?.some((x: any) => x.child_po?.po_code)
            ? [
                {
                  title: 'PO con',
                  width: 130,
                  render: (_: any, it: any) =>
                    it.child_po?.po_code ? (
                      <Tag color="purple">{it.child_po.po_code}</Tag>
                    ) : (
                      '—'
                    ),
                },
              ]
            : []),
          {
            title: 'Số lượng',
            dataIndex: 'quantity',
            width: 100,
            align: 'right' as const,
            render: (v: number) => <b>{Number(v || 0).toLocaleString()}</b>,
          },
          {
            title: isMaterialReturn ? 'Kho nhập hoàn' : 'Kho xuất trả',
            width: 210,
            render: (_: any, it: any) => (
              <Select
                size="small"
                style={{ width: '100%' }}
                value={itemWarehouses[it.id] || headerWarehouse}
                options={PURCHASE_RETURN_WAREHOUSE_OPTIONS}
                onChange={(val) =>
                  setItemWarehouses((prev) => ({ ...prev, [it.id]: val }))
                }
              />
            ),
          },
        ]}
      />

      <div style={{ marginTop: 12 }}>
        <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
          Ghi chú kiểm đếm thực tế
        </div>
        <Input.TextArea
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Ghi chú biên bản kiểm đếm kho..."
        />
      </div>
    </Modal>
  );
};

export default PurchaseReturnConfirmStockModal;
