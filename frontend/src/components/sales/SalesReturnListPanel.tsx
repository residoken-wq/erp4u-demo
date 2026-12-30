import { formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Input,
  InputNumber,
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
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  DollarOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import {
  RETURN_QUALITY_OPTIONS,
  RETURN_STATUS_META,
  SalesReturnStatus,
} from '../../utils/salesReturnHelper';
import SalesReturnAccountingModal from './SalesReturnAccountingModal';

interface Props {
  salesOrderId?: number;
  onCreateReturn?: () => void;
  onChanged?: () => void;
  refreshTrigger?: number;
}

const SalesReturnListPanel: React.FC<Props> = ({
  salesOrderId,
  onCreateReturn,
  onChanged,
  refreshTrigger,
}) => {
  const [returns, setReturns] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState('');

  const { canCreate, canUpdate, canDelete } = usePermission('SALES');
  const { canUpdate: canApproveReturn } = usePermission('SALES_RETURN_APPROVE');
  const { canUpdate: canFinanceUpdate } = usePermission('FINANCE');

  // Accounting modal state
  const [accountingReturnId, setAccountingReturnId] = useState<number | null>(null);

  // Approve modal state
  const [approveTarget, setApproveTarget] = useState<any>(null);
  const [approveQuantities, setApproveQuantities] = useState<Record<number, number>>({});
  const [overdueExceptionReason, setOverdueExceptionReason] = useState('');
  const [approveLoading, setApproveLoading] = useState(false);

  // Reject modal state
  const [rejectTarget, setRejectTarget] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectLoading, setRejectLoading] = useState(false);

  // Cancel modal state
  const [cancelTarget, setCancelTarget] = useState<any>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelLoading, setCancelLoading] = useState(false);

  const fetchReturns = async () => {
    setLoading(true);
    try {
      const url = salesOrderId
        ? `/sales/${salesOrderId}/returns`
        : `/sales/returns`;
      const res = await api.get(url);
      setReturns(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      message.error(
        err?.response?.data?.message || 'Lỗi tải danh sách phiếu trả hàng',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReturns();
  }, [salesOrderId, refreshTrigger]);

  const filteredReturns = useMemo(() => {
    return returns.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        const match =
          r.return_code?.toLowerCase().includes(q) ||
          r.order_code?.toLowerCase().includes(q) ||
          r.customer_name?.toLowerCase().includes(q) ||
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
      await api.post(`/sales/${record.sales_order_id}/returns/${record.id}/submit`);
      message.success(`Đã gửi duyệt phiếu ${record.return_code}`);
      handleActionDone();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể gửi duyệt');
    }
  };

  const handleDeleteDraft = async (record: any) => {
    try {
      await api.delete(`/sales/${record.sales_order_id}/returns/${record.id}`);
      message.success(`Đã xóa nháp ${record.return_code}`);
      handleActionDone();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể xóa nháp');
    }
  };

  const openApproveModal = (record: any) => {
    setApproveTarget(record);
    const initQty: Record<number, number> = {};
    (record.items || []).forEach((it: any) => {
      initQty[it.id] = Number(it.requested_quantity || 0);
    });
    setApproveQuantities(initQty);
    setOverdueExceptionReason(record.overdue_exception_reason || '');
  };

  const confirmApprove = async () => {
    if (!approveTarget) return;
    if (approveTarget.is_overdue && overdueExceptionReason.trim().length < 3) {
      message.warning('Phiếu trả đã quá hạn — bắt buộc nhập lý do duyệt ngoại lệ');
      return;
    }

    setApproveLoading(true);
    try {
      const items = (approveTarget.items || []).map((it: any) => ({
        id: it.id,
        issue_group_key: it.issue_group_key,
        approved_quantity: Number(approveQuantities[it.id] ?? it.requested_quantity),
      }));
      await api.post(
        `/sales/${approveTarget.sales_order_id}/returns/${approveTarget.id}/approve`,
        {
          overdue_exception_reason: overdueExceptionReason.trim() || undefined,
          items,
        },
      );
      message.success(`Đã duyệt phiếu trả ${approveTarget.return_code}`);
      setApproveTarget(null);
      handleActionDone();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể duyệt phiếu trả');
    } finally {
      setApproveLoading(false);
    }
  };

  const confirmReject = async () => {
    if (!rejectTarget) return;
    if (!rejectReason.trim()) {
      message.warning('Vui lòng nhập lý do từ chối');
      return;
    }
    setRejectLoading(true);
    try {
      await api.post(
        `/sales/${rejectTarget.sales_order_id}/returns/${rejectTarget.id}/reject`,
        { reject_reason: rejectReason.trim() },
      );
      message.success(`Đã từ chối phiếu ${rejectTarget.return_code} về Nháp`);
      setRejectTarget(null);
      setRejectReason('');
      handleActionDone();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể từ chối phiếu');
    } finally {
      setRejectLoading(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    if (!cancelReason.trim()) {
      message.warning('Vui lòng nhập lý do hủy phiếu');
      return;
    }
    setCancelLoading(true);
    try {
      await api.post(
        `/sales/${cancelTarget.sales_order_id}/returns/${cancelTarget.id}/cancel`,
        { cancel_reason: cancelReason.trim() },
      );
      message.success(`Đã hủy phiếu trả ${cancelTarget.return_code}`);
      setCancelTarget(null);
      setCancelReason('');
      handleActionDone();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể hủy phiếu');
    } finally {
      setCancelLoading(false);
    }
  };

  const columns: any[] = [
    {
      title: 'Mã phiếu trả',
      dataIndex: 'return_code',
      width: 145,
      render: (code: string, r: any) => (
        <div>
          <b style={{ color: '#272F72' }}>{code}</b>
          {r.is_overdue && (
            <div>
              <Tag color="volcano" style={{ fontSize: 10, marginTop: 2 }}>
                Quá hạn ({r.return_window_days} ngày)
              </Tag>
            </div>
          )}
        </div>
      ),
    },
    ...(!salesOrderId
      ? [
          {
            title: 'Đơn hàng / Khách',
            width: 180,
            render: (_: any, r: any) => (
              <div>
                <Tag color="blue">{r.order_code}</Tag>
                <div style={{ fontSize: 12, color: '#555' }}>
                  {r.customer_name || 'Khách lẻ'}
                </div>
              </div>
            ),
          },
        ]
      : []),
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 190,
      render: (status: SalesReturnStatus, r: any) => {
        const meta = RETURN_STATUS_META[status] || {
          label: status,
          color: 'default',
        };
        return (
          <div>
            <Tag color={meta.color}>{meta.label}</Tag>
            {r.has_pending_vat && (
              <div style={{ marginTop: 2 }}>
                <Tag color="red" style={{ fontSize: 10 }}>
                  Cần xử lý VAT
                </Tag>
              </div>
            )}
            {r.settlement_status === 'SETTLED' && (
              <div style={{ marginTop: 2 }}>
                <Tag color="green" style={{ fontSize: 10 }}>
                  Đã quyết toán: {Number(r.settled_amount || 0).toLocaleString()} ₫
                </Tag>
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: 'Lý do trả hàng',
      dataIndex: 'reason',
      render: (text: string, r: any) => (
        <div>
          <div>{text}</div>
          {r.overdue_exception_reason && (
            <div style={{ fontSize: 11, color: '#d4380d' }}>
              Ngoại lệ quá hạn: {r.overdue_exception_reason}
            </div>
          )}
          {r.reject_reason && (
            <div style={{ fontSize: 11, color: '#cf1322' }}>
              Lý do từ chối: {r.reject_reason}
            </div>
          )}
          {r.cancel_reason && (
            <div style={{ fontSize: 11, color: '#888' }}>
              Lý do hủy: {r.cancel_reason}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Giá trị trả',
      width: 130,
      align: 'right' as const,
      render: (_: any, r: any) => {
        const amt =
          r.status === 'RECEIVED' || r.status === 'COMPLETED'
            ? Number(r.total_received_amount || 0)
            : Number(r.total_requested_amount || 0);
        return <b>{amt.toLocaleString()} ₫</b>;
      },
    },
    {
      title: 'Ngày tạo',
      dataIndex: 'created_at',
      width: 130,
      render: (d: string) => formatVnDateTime(d),
    },
    {
      title: 'Thao tác',
      width: 220,
      align: 'center' as const,
      render: (_: any, r: any) => {
        const canCancelThis =
          (r.status === 'DRAFT' || r.status === 'PENDING_APPROVAL')
            ? canUpdate
            : r.status === 'APPROVED'
              ? canUpdate && canApproveReturn
              : false;

        return (
          <Space size={4} wrap>
            {r.status === 'DRAFT' && canUpdate && (
              <Tooltip title="Gửi quản lý duyệt">
                <Button
                  size="small"
                  type="primary"
                  icon={<SendOutlined />}
                  onClick={() => handleSubmitDraft(r)}
                >
                  Gửi duyệt
                </Button>
              </Tooltip>
            )}

            {r.status === 'PENDING_APPROVAL' && canUpdate && canApproveReturn && (
              <>
                <Button
                  size="small"
                  type="primary"
                  icon={<CheckOutlined />}
                  onClick={() => openApproveModal(r)}
                >
                  Duyệt
                </Button>
                <Button
                  size="small"
                  danger
                  icon={<CloseOutlined />}
                  onClick={() => {
                    setRejectTarget(r);
                    setRejectReason('');
                  }}
                >
                  Từ chối
                </Button>
              </>
            )}

            {r.status === 'RECEIVED' && canFinanceUpdate && (
              <Button
                size="small"
                type="primary"
                icon={<DollarOutlined />}
                onClick={() => setAccountingReturnId(r.id)}
              >
                Xử lý Kế toán
              </Button>
            )}

            {canCancelThis && (
              <Button
                size="small"
                icon={<StopOutlined />}
                onClick={() => {
                  setCancelTarget(r);
                  setCancelReason('');
                }}
              >
                Hủy
              </Button>
            )}

            {r.status === 'DRAFT' && canDelete && (
              <Popconfirm
                title="Xóa nháp phiếu trả hàng này?"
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
            placeholder="Tìm mã phiếu trả, mã SO, khách hàng..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ width: 250 }}
            allowClear
          />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            style={{ width: 200 }}
            options={[
              { label: 'Tất cả trạng thái', value: 'ALL' },
              { label: 'Nháp', value: 'DRAFT' },
              { label: 'Chờ duyệt', value: 'PENDING_APPROVAL' },
              { label: 'Đã duyệt (Chờ nhập kho)', value: 'APPROVED' },
              { label: 'Đã nhập kho (Chờ kế toán)', value: 'RECEIVED' },
              { label: 'Hoàn tất', value: 'COMPLETED' },
              { label: 'Đã hủy', value: 'CANCELLED' },
            ]}
          />
        </Space>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={fetchReturns} loading={loading}>
            Làm mới
          </Button>
          {onCreateReturn && canCreate && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={onCreateReturn}
            >
              Khách trả hàng
            </Button>
          )}
        </Space>
      </div>

      <Table
        dataSource={filteredReturns}
        columns={columns}
        rowKey="id"
        loading={loading}
        size="small"
        pagination={{ pageSize: 10 }}
        expandable={{
          expandedRowRender: (record: any) => (
            <Table
              dataSource={record.items || []}
              rowKey="id"
              size="small"
              pagination={false}
              columns={[
                {
                  title: 'SKU',
                  dataIndex: 'sku',
                  width: 140,
                  render: (sku: string, it: any) => (
                    <span>
                      <b>{sku}</b> {it.is_combo && <Tag color="purple">Combo</Tag>}
                    </span>
                  ),
                },
                { title: 'Tên sản phẩm', dataIndex: 'product_name' },
                {
                  title: 'SL yêu cầu',
                  dataIndex: 'requested_quantity',
                  width: 90,
                  align: 'center' as const,
                },
                {
                  title: 'SL duyệt',
                  dataIndex: 'approved_quantity',
                  width: 90,
                  align: 'center' as const,
                },
                {
                  title: 'SL thực nhận',
                  dataIndex: 'received_quantity',
                  width: 100,
                  align: 'center' as const,
                  render: (v: number) => <b style={{ color: '#096dd9' }}>{v}</b>,
                },
                {
                  title: 'Tình trạng',
                  dataIndex: 'quality_status',
                  width: 160,
                  render: (q: string) =>
                    RETURN_QUALITY_OPTIONS.find((o) => o.value === q)?.label || q,
                },
                {
                  title: 'Kho nhận',
                  dataIndex: 'target_warehouse_code',
                  width: 100,
                },
                {
                  title: 'Thành tiền',
                  dataIndex: 'line_total',
                  width: 120,
                  align: 'right' as const,
                  render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                },
              ]}
            />
          ),
        }}
      />

      {/* APPROVE MODAL */}
      <Modal
        title={`Duyệt phiếu trả hàng ${approveTarget?.return_code || ''}`}
        open={Boolean(approveTarget)}
        onCancel={() => setApproveTarget(null)}
        onOk={confirmApprove}
        confirmLoading={approveLoading}
        okText="Xác nhận duyệt"
        cancelText="Đóng"
        width={680}
      >
        {approveTarget?.is_overdue && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message={`Phiếu trả đã quá hạn ${approveTarget.return_window_days} ngày`}
            description="Cần nhập lý do duyệt ngoại lệ để phê duyệt."
          />
        )}
        <Table
          dataSource={approveTarget?.items || []}
          rowKey="id"
          size="small"
          pagination={false}
          style={{ marginBottom: 14 }}
          columns={[
            { title: 'SKU', dataIndex: 'sku' },
            { title: 'SL yêu cầu', dataIndex: 'requested_quantity', align: 'center' as const },
            {
              title: 'SL duyệt',
              width: 120,
              align: 'center' as const,
              render: (_: any, it: any) => (
                <InputNumber
                  min={it.is_combo ? 1 : 0.01}
                  max={Number(it.requested_quantity)}
                  precision={it.is_combo ? 0 : 2}
                  value={approveQuantities[it.id]}
                  onChange={(val) =>
                    setApproveQuantities((prev) => ({
                      ...prev,
                      [it.id]: Number(val || 0),
                    }))
                  }
                  style={{ width: '100%' }}
                />
              ),
            },
          ]}
        />
        {approveTarget?.is_overdue && (
          <div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              Lý do duyệt ngoại lệ quá hạn <span style={{ color: '#ff4d4f' }}>*</span>
            </div>
            <Input.TextArea
              rows={2}
              value={overdueExceptionReason}
              onChange={(e) => setOverdueExceptionReason(e.target.value)}
              placeholder="VD: Khách hàng thân thiết, được GĐ bán hàng đồng ý bảo hành..."
            />
          </div>
        )}
      </Modal>

      {/* REJECT MODAL */}
      <Modal
        title={`Từ chối phiếu trả ${rejectTarget?.return_code || ''}`}
        open={Boolean(rejectTarget)}
        onCancel={() => setRejectTarget(null)}
        onOk={confirmReject}
        confirmLoading={rejectLoading}
        okText="Từ chối (trả về Nháp)"
        okButtonProps={{ danger: true }}
        cancelText="Đóng"
      >
        <div style={{ marginBottom: 6, fontWeight: 600 }}>
          Lý do từ chối <span style={{ color: '#ff4d4f' }}>*</span>
        </div>
        <Input.TextArea
          rows={3}
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          placeholder="Nhập lý do từ chối để nhân viên chỉnh sửa lại..."
        />
      </Modal>

      {/* CANCEL MODAL */}
      <Modal
        title={`Hủy phiếu trả ${cancelTarget?.return_code || ''}`}
        open={Boolean(cancelTarget)}
        onCancel={() => setCancelTarget(null)}
        onOk={confirmCancel}
        confirmLoading={cancelLoading}
        okText="Xác nhận hủy"
        okButtonProps={{ danger: true }}
        cancelText="Đóng"
      >
        <div style={{ marginBottom: 6, fontWeight: 600 }}>
          Lý do hủy phiếu <span style={{ color: '#ff4d4f' }}>*</span>
        </div>
        <Input.TextArea
          rows={3}
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder="Nhập lý do hủy phiếu trả hàng..."
        />
      </Modal>

      <SalesReturnAccountingModal
        open={Boolean(accountingReturnId)}
        returnId={accountingReturnId}
        onClose={() => setAccountingReturnId(null)}
        onSuccess={handleActionDone}
      />
    </div>
  );
};

export default SalesReturnListPanel;
