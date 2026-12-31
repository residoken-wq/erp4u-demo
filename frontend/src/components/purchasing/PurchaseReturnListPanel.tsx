import { formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  DeleteOutlined,
  DollarOutlined,
  EyeOutlined,
  ReloadOutlined,
  SearchOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import {
  PURCHASE_RETURN_STATUS_META,
  PURCHASE_RETURN_TYPE_META,
  PurchaseReturnStatus,
  PurchaseReturnType,
  getPurchaseReturnAvailableActions,
} from '../../utils/purchaseReturnHelper';
import PurchaseReturnConfirmStockModal from './PurchaseReturnConfirmStockModal';
import PurchaseReturnDetailModal from './PurchaseReturnDetailModal';
import PurchaseReturnDebtOffsetButton from './PurchaseReturnDebtOffsetButton';
import PurchaseReturnSettleModal from './PurchaseReturnSettleModal';

interface Props {
  mode?: 'PURCHASING' | 'INVENTORY' | 'FINANCE';
  poId?: number;
  supplierId?: number;
  refreshTrigger?: number;
  onChanged?: () => void;
  onPendingCountChange?: (count: number) => void;
}

const PurchaseReturnListPanel: React.FC<Props> = ({
  mode = 'PURCHASING',
  poId,
  supplierId,
  refreshTrigger,
  onChanged,
  onPendingCountChange,
}) => {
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

  const defaultStatus =
    mode === 'INVENTORY'
      ? 'PENDING_STOCK'
      : mode === 'FINANCE'
      ? 'STOCK_CONFIRMED'
      : 'ALL';

  const [returns, setReturns] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const [statusFilter, setStatusFilter] = useState<string>(defaultStatus);
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [supplierFilter, setSupplierFilter] = useState<number | undefined>(
    supplierId,
  );
  const [searchText, setSearchText] = useState('');

  const [detailId, setDetailId] = useState<number | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<any>(null);
  const [settleId, setSettleId] = useState<number | null>(null);

  const [cancelTarget, setCancelTarget] = useState<any>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelLoading, setCancelLoading] = useState(false);
  const fetchSeqRef = useRef(0);
  const onPendingCountChangeRef = useRef(onPendingCountChange);
  onPendingCountChangeRef.current = onPendingCountChange;

  useEffect(() => {
    setSupplierFilter(supplierId);
  }, [supplierId]);

  useEffect(() => {
    if (supplierId) return;
    api
      .get('/lookups/suppliers')
      .then((res) => setSuppliers(Array.isArray(res.data) ? res.data : []))
      .catch(() => setSuppliers([]));
  }, [supplierId]);

  const fetchReturns = async () => {
    const reqSeq = ++fetchSeqRef.current;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (poId) params.set('po_id', String(poId));
      if (supplierFilter) params.set('supplier_id', String(supplierFilter));
      if (typeFilter !== 'ALL') params.set('return_type', typeFilter);

      const query = params.toString();
      const res = await api.get(
        `/inventory/purchase-returns${query ? `?${query}` : ''}`,
      );
      if (reqSeq !== fetchSeqRef.current) return;
      const list = Array.isArray(res.data) ? res.data : [];
      setReturns(list);

      if (mode === 'INVENTORY' && !poId && !supplierFilter && typeFilter === 'ALL') {
        onPendingCountChangeRef.current?.(
          list.filter((r: any) => r.status === 'PENDING_STOCK').length,
        );
      } else if (mode === 'FINANCE' && !poId && !supplierFilter && typeFilter === 'ALL') {
        onPendingCountChangeRef.current?.(
          list.filter((r: any) => r.status === 'STOCK_CONFIRMED').length,
        );
      }
    } catch (e: any) {
      if (reqSeq !== fetchSeqRef.current) return;
      message.error(
        e?.response?.data?.message || 'Lỗi tải danh sách phiếu trả hàng NCC',
      );
    } finally {
      if (reqSeq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchReturns();
  }, [poId, supplierFilter, typeFilter, refreshTrigger]);

  const filtered = useMemo(() => {
    return returns.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        const match =
          r.code?.toLowerCase().includes(q) ||
          r.purchase_order?.po_code?.toLowerCase().includes(q) ||
          r.supplier?.name?.toLowerCase().includes(q) ||
          r.goods_receipt?.code?.toLowerCase().includes(q) ||
          r.goods_issue?.code?.toLowerCase().includes(q) ||
          r.reason?.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [returns, statusFilter, searchText]);

  const handleActionDone = () => {
    fetchReturns();
    onChanged?.();
  };

  const handleSubmitDraft = async (record: any) => {
    try {
      await api.post(`/inventory/purchase-returns/${record.id}/submit`);
      message.success(`Đã gửi Kho xác nhận phiếu ${record.code}`);
      handleActionDone();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Không thể gửi Kho');
    }
  };

  const handleDeleteDraft = async (record: any) => {
    try {
      await api.delete(`/inventory/purchase-returns/${record.id}`);
      message.success(`Đã xóa nháp ${record.code}`);
      handleActionDone();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Không thể xóa nháp');
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    if (!cancelReason.trim()) {
      message.warning('Vui lòng nhập lý do hủy phiếu');
      return;
    }
    setCancelLoading(true);
    try {
      await api.post(`/inventory/purchase-returns/${cancelTarget.id}/cancel`, {
        cancel_reason: cancelReason.trim(),
      });
      message.success(`Đã hủy phiếu ${cancelTarget.code}`);
      setCancelTarget(null);
      setCancelReason('');
      handleActionDone();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Không thể hủy phiếu');
    } finally {
      setCancelLoading(false);
    }
  };

  const permInput = {
    canUpdatePurchase,
    canDeletePurchase,
    canCreateInventory,
    canUpdateInventory,
    canDeleteInventory,
    canUpdateProduction,
    canDeleteProduction,
    canCreateFinance,
    canUpdateFinance,
  };

  const columns: any[] = [
    {
      title: 'Mã phiếu',
      dataIndex: 'code',
      width: 160,
      render: (code: string, r: any) => (
        <div>
          <a onClick={() => setDetailId(r.id)}>
            <b style={{ color: '#272F72' }}>{code}</b>
          </a>
          {r.is_overdue && (
            <div style={{ marginTop: 2 }}>
              <Tag color="volcano" style={{ fontSize: 10 }}>
                Quá {r.return_window_days || 30} ngày
              </Tag>
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Phân loại',
      dataIndex: 'return_type',
      width: 155,
      render: (t: PurchaseReturnType) => {
        const meta = PURCHASE_RETURN_TYPE_META[t] || {
          label: t,
          color: 'default',
        };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: 'PO / Chứng từ gốc',
      width: 175,
      render: (_: any, r: any) => (
        <Space direction="vertical" size={2}>
          {r.purchase_order?.po_code && (
            <Tag color="blue">PO: {r.purchase_order.po_code}</Tag>
          )}
          {r.goods_receipt?.code && (
            <Tag color="green">PNK: {r.goods_receipt.code}</Tag>
          )}
          {r.goods_issue?.code && (
            <Tag color="orange">PXK: {r.goods_issue.code}</Tag>
          )}
        </Space>
      ),
    },
    ...(!supplierId
      ? [
          {
            title: 'NCC / Nhà gia công',
            width: 185,
            render: (_: any, r: any) => r.supplier?.name || '—',
          },
        ]
      : []),
    {
      title: 'Kho',
      dataIndex: 'warehouse_code',
      width: 100,
      render: (w: string) => <Tag>{w}</Tag>,
    },
    ...(canViewCost
      ? [
          {
            title: 'Giá trị trả',
            dataIndex: 'total_amount',
            width: 130,
            align: 'right' as const,
            render: (v: any) =>
              v !== undefined && v !== null ? (
                <b>{Number(v || 0).toLocaleString()} ₫</b>
              ) : (
                '—'
              ),
          },
        ]
      : []),
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 165,
      render: (s: PurchaseReturnStatus) => {
        const meta = PURCHASE_RETURN_STATUS_META[s] || {
          label: s,
          color: 'default',
        };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: 'Ngày tạo',
      dataIndex: 'created_at',
      width: 120,
      render: (d: string) => (d ? formatVnDateTime(d) : '—'),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 220,
      align: 'right' as const,
      render: (_: any, r: any) => {
        const actions = getPurchaseReturnAvailableActions(r.status, permInput, r);
        return (
          <Space size={4} wrap>
            <Tooltip title="Xem chi tiết & lịch sử">
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => setDetailId(r.id)}
              />
            </Tooltip>
            {actions.canSubmit && (
              <Popconfirm
                title="Gửi phiếu sang Kho xác nhận?"
                onConfirm={() => handleSubmitDraft(r)}
              >
                <Button size="small" type="primary" icon={<SendOutlined />}>
                  Gửi Kho
                </Button>
              </Popconfirm>
            )}
            {actions.canConfirmStock && (
              <Button
                size="small"
                type="primary"
                icon={<CheckCircleOutlined />}
                onClick={() => setConfirmTarget(r)}
              >
                {r.return_type === 'OUTSOURCING_MATERIAL_RETURN'
                  ? 'Xác nhận nhập'
                  : 'Xác nhận xuất'}
              </Button>
            )}
            {actions.canSettle && (
              <Button
                size="small"
                type="primary"
                style={{ background: '#272F72' }}
                icon={<DollarOutlined />}
                onClick={() => setSettleId(r.id)}
              >
                Chốt Kế toán
              </Button>
            )}
            {actions.canConvertToDebtOffset && (
              <PurchaseReturnDebtOffsetButton
                small
                record={r}
                canViewCost={canViewCost}
                onSuccess={handleActionDone}
              />
            )}
            {actions.canCancel && (
              <Tooltip title="Hủy phiếu">
                <Button
                  size="small"
                  danger
                  icon={<StopOutlined />}
                  onClick={() => {
                    setCancelTarget(r);
                    setCancelReason('');
                  }}
                />
              </Tooltip>
            )}
            {actions.canDeleteDraft && (
              <Popconfirm
                title="Xóa phiếu nháp này?"
                okText="Xóa"
                cancelText="Không"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleDeleteDraft(r)}
              >
                <Button size="small" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            )}
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          marginBottom: 12,
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <Space wrap>
          <Input
            prefix={<SearchOutlined style={{ color: '#bfbfbf' }} />}
            placeholder="Tìm mã phiếu, PO, PNK, PXK, NCC..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ width: 250 }}
            allowClear
          />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            style={{ width: 190 }}
            options={[
              { label: 'Tất cả trạng thái', value: 'ALL' },
              { label: 'Nháp', value: 'DRAFT' },
              { label: 'Chờ Kho xác nhận', value: 'PENDING_STOCK' },
              { label: 'Kho đã xuất/nhập', value: 'STOCK_CONFIRMED' },
              { label: 'Hoàn tất', value: 'COMPLETED' },
              { label: 'Đã hủy', value: 'CANCELLED' },
            ]}
          />
          <Select
            value={typeFilter}
            onChange={setTypeFilter}
            style={{ width: 185 }}
            options={[
              { label: 'Tất cả phân loại', value: 'ALL' },
              { label: 'Trả hàng NCC', value: 'VENDOR_RETURN' },
              {
                label: 'Nhập hoàn NPL gia công',
                value: 'OUTSOURCING_MATERIAL_RETURN',
              },
            ]}
          />
          {!supplierId && (
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Lọc theo NCC..."
              value={supplierFilter}
              onChange={(val) => setSupplierFilter(val)}
              style={{ width: 210 }}
              options={suppliers.map((s) => ({
                value: s.id,
                label: s.name || s.supplier_name,
              }))}
            />
          )}
        </Space>
        <Button icon={<ReloadOutlined />} onClick={fetchReturns} loading={loading}>
          Làm mới
        </Button>
      </div>

      <Table
        dataSource={filtered}
        columns={columns}
        rowKey="id"
        loading={loading}
        size="small"
        pagination={{ pageSize: 10 }}
        expandable={{
          expandedRowRender: (r: any) => (
            <Table
              dataSource={r.items || []}
              rowKey="id"
              size="small"
              pagination={false}
              columns={[
                {
                  title: 'Mặt hàng',
                  render: (_: any, it: any) =>
                    it.material?.name ||
                    it.product?.name ||
                    (it.material_id
                      ? `NPL #${it.material_id}`
                      : `SP #${it.product_id}`),
                },
                {
                  title: 'PO con',
                  render: (_: any, it: any) =>
                    it.child_po?.po_code ? (
                      <Tag color="purple">{it.child_po.po_code}</Tag>
                    ) : (
                      '—'
                    ),
                },
                {
                  title: 'Kho',
                  dataIndex: 'warehouse_code',
                  render: (w: string) => <Tag>{w || r.warehouse_code}</Tag>,
                },
                {
                  title: 'Số lượng',
                  dataIndex: 'quantity',
                  align: 'right' as const,
                  render: (v: number) => <b>{Number(v || 0).toLocaleString()}</b>,
                },
                ...(canViewCost
                  ? [
                      {
                        title: 'Thành tiền',
                        dataIndex: 'subtotal',
                        align: 'right' as const,
                        render: (v: any) =>
                          v !== undefined && v !== null
                            ? `${Number(v || 0).toLocaleString()} ₫`
                            : '—',
                      },
                    ]
                  : []),
              ]}
            />
          ),
        }}
      />

      <PurchaseReturnDetailModal
        open={Boolean(detailId)}
        returnId={detailId}
        onClose={() => setDetailId(null)}
        onChanged={handleActionDone}
        onOpenConfirmStock={(rec) => setConfirmTarget(rec)}
        onOpenSettle={(id) => setSettleId(id)}
        onOpenCancel={(rec) => {
          setCancelTarget(rec);
          setCancelReason('');
        }}
      />

      <PurchaseReturnConfirmStockModal
        open={Boolean(confirmTarget)}
        returnRecord={confirmTarget}
        onClose={() => setConfirmTarget(null)}
        onSuccess={handleActionDone}
      />

      <PurchaseReturnSettleModal
        open={Boolean(settleId)}
        returnId={settleId}
        onClose={() => setSettleId(null)}
        onSuccess={handleActionDone}
      />

      <Modal
        title={`Hủy phiếu trả hàng ${cancelTarget?.code || ''}`}
        open={Boolean(cancelTarget)}
        onCancel={() => setCancelTarget(null)}
        onOk={handleConfirmCancel}
        confirmLoading={cancelLoading}
        okText="Xác nhận hủy"
        cancelText="Đóng"
        okButtonProps={{ danger: true }}
      >
        <div style={{ marginBottom: 8 }}>
          Nhập lý do hủy phiếu:
        </div>
        {cancelTarget?.status === 'STOCK_CONFIRMED' && (
          <div style={{ marginBottom: 8, color: '#d46b08' }}>
            Kho đã xuất hàng trả. Khi hủy, hệ thống nhập lại tồn kho đúng số đã xuất và hủy phiếu thu hoàn tiền còn nháp.
            Không hủy được nếu phiếu thu hoàn tiền đã hoàn tất.
          </div>
        )}
        <Input.TextArea
          rows={3}
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder="Lý do hủy phiếu..."
        />
      </Modal>
    </div>
  );
};

export default PurchaseReturnListPanel;
