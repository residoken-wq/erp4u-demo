import { formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Descriptions,
  Divider,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tag,
  Timeline,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  DeleteOutlined,
  DollarOutlined,
  SendOutlined,
  StopOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import PurchaseReturnDebtOffsetButton from './PurchaseReturnDebtOffsetButton';
import usePermission from '../../hooks/usePermission';
import {
  PURCHASE_RETURN_SETTLEMENT_META,
  PURCHASE_RETURN_STATUS_META,
  PURCHASE_RETURN_TYPE_META,
  PurchaseReturnSettlementMethod,
  PurchaseReturnStatus,
  PurchaseReturnType,
  getPurchaseReturnAvailableActions,
} from '../../utils/purchaseReturnHelper';

interface Props {
  open: boolean;
  returnId: number | null;
  onClose: () => void;
  onChanged?: () => void;
  onOpenConfirmStock?: (record: any) => void;
  onOpenSettle?: (returnId: number) => void;
  onOpenCancel?: (record: any) => void;
}

const PurchaseReturnDetailModal: React.FC<Props> = ({
  open,
  returnId,
  onClose,
  onChanged,
  onOpenConfirmStock,
  onOpenSettle,
  onOpenCancel,
}) => {
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<any>(null);

  const {
    canUpdate: canUpdatePurchase,
    canDelete: canDeletePurchase,
    canViewCost: canViewCostPurchase,
  } = usePermission('PURCHASE');
  const {
    canCreate: canCreateInventory,
    canUpdate: canUpdateInventory,
    canDelete: canDeleteInventory,
    canViewCost: canViewCostInventory,
  } = usePermission('INVENTORY');
  const {
    canUpdate: canUpdateProduction,
    canDelete: canDeleteProduction,
  } = usePermission('PRODUCTION');
  const {
    canCreate: canCreateFinance,
    canUpdate: canUpdateFinance,
    canViewCost: canViewCostFinance,
  } = usePermission('FINANCE');

  const canViewCost =
    canViewCostPurchase || canViewCostInventory || canViewCostFinance;

  const fetchDetail = async () => {
    if (!returnId) return;
    setLoading(true);
    try {
      const res = await api.get(`/inventory/purchase-returns/${returnId}`);
      setDetail(res.data);
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || 'Không thể tải chi tiết phiếu trả hàng',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && returnId) {
      fetchDetail();
    } else {
      setDetail(null);
    }
  }, [open, returnId]);

  const actions = getPurchaseReturnAvailableActions(detail?.status, {
    canUpdatePurchase,
    canDeletePurchase,
    canCreateInventory,
    canUpdateInventory,
    canDeleteInventory,
    canUpdateProduction,
    canDeleteProduction,
    canCreateFinance,
    canUpdateFinance,
  }, detail);

  const handleSubmitDraft = async () => {
    if (!detail?.id) return;
    try {
      await api.post(`/inventory/purchase-returns/${detail.id}/submit`);
      message.success(`Đã gửi Kho xác nhận phiếu ${detail.code}`);
      await fetchDetail();
      onChanged?.();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Không thể gửi Kho');
    }
  };

  const handleDeleteDraft = async () => {
    if (!detail?.id) return;
    try {
      await api.delete(`/inventory/purchase-returns/${detail.id}`);
      message.success(`Đã xóa nháp ${detail.code}`);
      onChanged?.();
      onClose();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Không thể xóa nháp');
    }
  };

  const statusMeta = detail?.status
    ? PURCHASE_RETURN_STATUS_META[detail.status as PurchaseReturnStatus] || {
        label: detail.status,
        color: 'default',
      }
    : null;
  const typeMeta = detail?.return_type
    ? PURCHASE_RETURN_TYPE_META[detail.return_type as PurchaseReturnType] || {
        label: detail.return_type,
        color: 'default',
      }
    : null;
  const settleMeta = detail?.settlement_method
    ? PURCHASE_RETURN_SETTLEMENT_META[
        detail.settlement_method as PurchaseReturnSettlementMethod
      ]
    : null;

  const timelineItems: Array<{ color: string; children: React.ReactNode }> = [];
  if (detail?.created_at) {
    timelineItems.push({
      color: 'gray',
      children: (
        <div>
          <b>Tạo phiếu nháp</b> — {detail.created_by || 'Hệ thống'}{' '}
          <span style={{ color: '#888' }}>
            ({formatVnDateTime(detail.created_at)})
          </span>
        </div>
      ),
    });
  }
  if (detail?.submitted_at) {
    timelineItems.push({
      color: 'orange',
      children: (
        <div>
          <b>Gửi Kho xác nhận</b> — {detail.submitted_by || 'Hệ thống'}{' '}
          <span style={{ color: '#888' }}>
            ({formatVnDateTime(detail.submitted_at)})
          </span>
        </div>
      ),
    });
  }
  if (detail?.confirmed_at) {
    timelineItems.push({
      color: 'blue',
      children: (
        <div>
          <b>
            {detail.return_type === 'OUTSOURCING_MATERIAL_RETURN'
              ? 'Kho xác nhận nhập hoàn NPL'
              : 'Kho xác nhận xuất trả NCC'}
          </b>{' '}
          — {detail.confirmed_by || 'Kho'}{' '}
          <span style={{ color: '#888' }}>
            ({formatVnDateTime(detail.confirmed_at)})
          </span>
        </div>
      ),
    });
  }
  if (detail?.completed_at) {
    timelineItems.push({
      color: 'green',
      children: (
        <div>
          <b>Kế toán chốt tất toán</b> — {detail.completed_by || 'Kế toán'}{' '}
          <span style={{ color: '#888' }}>
            ({formatVnDateTime(detail.completed_at)})
          </span>
        </div>
      ),
    });
  }
  if (detail?.cancelled_at) {
    timelineItems.push({
      color: 'red',
      children: (
        <div>
          <b>Đã hủy phiếu</b> — {detail.cancelled_by || 'Hệ thống'}{' '}
          <span style={{ color: '#888' }}>
            ({formatVnDateTime(detail.cancelled_at)})
          </span>
          {detail.cancel_reason && (
            <div style={{ color: '#cf1322', fontSize: 12 }}>
              Lý do hủy: {detail.cancel_reason}
            </div>
          )}
        </div>
      ),
    });
  }

  return (
    <Modal
      title={
        <Space>
          <span>Chi tiết phiếu: {detail?.code || ''}</span>
          {statusMeta && <Tag color={statusMeta.color}>{statusMeta.label}</Tag>}
          {typeMeta && <Tag color={typeMeta.color}>{typeMeta.label}</Tag>}
        </Space>
      }
      open={open}
      onCancel={onClose}
      width={980}
      style={{ top: 24 }}
      footer={
        <Space wrap>
          {actions.canSubmit && (
            <Button
              type="primary"
              icon={<SendOutlined />}
              onClick={handleSubmitDraft}
            >
              Gửi Kho xác nhận
            </Button>
          )}
          {actions.canConfirmStock && onOpenConfirmStock && (
            <Button
              type="primary"
              icon={<CheckCircleOutlined />}
              onClick={() => {
                onClose();
                onOpenConfirmStock(detail);
              }}
            >
              Kho xác nhận xuất/nhập
            </Button>
          )}
          {actions.canSettle && onOpenSettle && (
            <Button
              type="primary"
              icon={<DollarOutlined />}
              onClick={() => {
                onClose();
                onOpenSettle(detail.id);
              }}
            >
              Chốt tất toán Kế toán
            </Button>
          )}
          {actions.canConvertToDebtOffset && (
            <PurchaseReturnDebtOffsetButton
              record={detail}
              canViewCost={canViewCost}
              onSuccess={() => {
                onClose();
                onChanged?.();
              }}
            />
          )}
          {actions.canCancel && onOpenCancel && (
            <Button
              danger
              icon={<StopOutlined />}
              onClick={() => {
                onClose();
                onOpenCancel(detail);
              }}
            >
              Hủy phiếu
            </Button>
          )}
          {actions.canDeleteDraft && (
            <Popconfirm
              title="Xóa nháp phiếu trả hàng này?"
              okText="Xóa"
              cancelText="Không"
              okButtonProps={{ danger: true }}
              onConfirm={handleDeleteDraft}
            >
              <Button danger icon={<DeleteOutlined />}>
                Xóa nháp
              </Button>
            </Popconfirm>
          )}
          <Button onClick={onClose}>Đóng</Button>
        </Space>
      }
    >
      <Spin spinning={loading}>
        {detail && (
          <>
            {detail.is_overdue && (
              <Alert
                type="warning"
                showIcon
                icon={<WarningOutlined />}
                message={
                  detail.overdue_warning ||
                  `Cảnh báo mềm: Quá thời hạn ${detail.return_window_days} ngày`
                }
                style={{ marginBottom: 12 }}
              />
            )}

            <Descriptions size="small" bordered column={{ xs: 1, sm: 2 }}>
              <Descriptions.Item label="NCC / Nhà gia công">
                <b>{detail.supplier?.name || '—'}</b>
              </Descriptions.Item>
              <Descriptions.Item label="Kho tác động">
                <Tag>{detail.warehouse_code}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Chứng từ gốc">
                <Space wrap>
                  {detail.purchase_order?.po_code && (
                    <Tag color="blue">PO: {detail.purchase_order.po_code}</Tag>
                  )}
                  {detail.goods_receipt?.code && (
                    <Tag color="green">PNK: {detail.goods_receipt.code}</Tag>
                  )}
                  {detail.goods_issue?.code && (
                    <Tag color="orange">PXK: {detail.goods_issue.code}</Tag>
                  )}
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="Ngày trả / hoàn">
                {detail.return_date
                  ? dayjs(detail.return_date).format('DD/MM/YYYY')
                  : '—'}
              </Descriptions.Item>
              <Descriptions.Item label="Phương thức tất toán">
                {settleMeta ? (
                  <Tag color={settleMeta.color}>{settleMeta.label}</Tag>
                ) : (
                  detail.settlement_method
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Số HĐ VAT điều chỉnh">
                {detail.supplier_vat_adjust_code || '—'}
              </Descriptions.Item>
              {canViewCost && (
                <>
                  <Descriptions.Item label="Tiền hàng trả (+VAT)">
                    <b>
                      {Number(detail.total_goods_amount || 0).toLocaleString()} ₫
                    </b>
                  </Descriptions.Item>
                  <Descriptions.Item label="Cước NCC bù / Tổng trả">
                    <span>
                      {Number(detail.shipping_fee_refund || 0).toLocaleString()} ₫
                      {' / '}
                      <b style={{ color: '#cf1322' }}>
                        {Number(detail.total_amount || 0).toLocaleString()} ₫
                      </b>
                    </span>
                  </Descriptions.Item>
                  <Descriptions.Item label="Đã giảm trừ công nợ">
                    <span style={{ color: '#096dd9', fontWeight: 600 }}>
                      {Number(detail.debt_reduced_amount || 0).toLocaleString()} ₫
                    </span>
                  </Descriptions.Item>
                  <Descriptions.Item label="Phiếu thu chờ NCC hoàn">
                    <span style={{ color: '#d46b08', fontWeight: 600 }}>
                      {Number(detail.refund_amount || 0).toLocaleString()} ₫
                    </span>
                  </Descriptions.Item>
                </>
              )}
              <Descriptions.Item label="Lý do" span={2}>
                {detail.reason || '—'}
              </Descriptions.Item>
              {detail.note && (
                <Descriptions.Item label="Ghi chú" span={2}>
                  {detail.note}
                </Descriptions.Item>
              )}
            </Descriptions>

            <Divider orientation="left" style={{ margin: '14px 0 8px', fontSize: 13 }}>
              Chi tiết dòng hàng ({detail.items?.length || 0})
            </Divider>
            <Table
              dataSource={detail.items || []}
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
                ...(detail.items?.some((it: any) => it.child_po?.po_code)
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
                  title: 'Kho',
                  dataIndex: 'warehouse_code',
                  width: 110,
                  render: (w: string) => <Tag>{w || detail.warehouse_code}</Tag>,
                },
                {
                  title: 'Số lượng',
                  dataIndex: 'quantity',
                  width: 100,
                  align: 'right' as const,
                  render: (v: number) => <b>{Number(v || 0).toLocaleString()}</b>,
                },
                ...(canViewCost
                  ? [
                      {
                        title: 'Đơn giá',
                        dataIndex: 'unit_price',
                        width: 120,
                        align: 'right' as const,
                        render: (v: any) =>
                          v !== undefined && v !== null
                            ? `${Number(v).toLocaleString()} ₫`
                            : '—',
                      },
                      {
                        title: 'Thành tiền',
                        dataIndex: 'subtotal',
                        width: 135,
                        align: 'right' as const,
                        render: (v: any) =>
                          v !== undefined && v !== null ? (
                            <b>{Number(v).toLocaleString()} ₫</b>
                          ) : (
                            '—'
                          ),
                      },
                    ]
                  : []),
                {
                  title: 'Ghi chú',
                  dataIndex: 'note',
                  render: (v: string) => v || '—',
                },
              ]}
            />

            <Divider orientation="left" style={{ margin: '14px 0 8px', fontSize: 13 }}>
              Lịch sử trạng thái
            </Divider>
            <Timeline items={timelineItems} />
          </>
        )}
      </Spin>
    </Modal>
  );
};

export default PurchaseReturnDetailModal;
