import { vnCalendarDay, formatVnDateTime } from '../../utils/dateUtils';
import React, { useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Steps,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  ExperimentOutlined,
  EyeOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import {
  canCompleteProductionOrder,
  canRecordConsumptionForOrder,
  canStartProductionOrder,
  formatConsumptionVariance,
  generateClientIdempotencyKey,
  getCompletionValidationError,
  getCloseShortValidationError,
  getConsumptionLineValidationError,
  getProductionActualCostSummary,
  getProductionOrderCreateValidationError,
  getProductionOrderStatusMeta,
  getWorkOrderStatusMeta,
  summarizeWorkOrderSteps,
} from '../../utils/productionOrderHelpers';
import {
  buildCancelProductionBody,
  canCancelProductionOrder,
  getCancelProductionValidationError,
  getCancelledOrderReason,
} from '../../utils/productionCancel';

const { RangePicker } = DatePicker;
const { Text } = Typography;

export interface ProductionOrderPrefill {
  code?: string;
  product_id?: number;
  quantity?: number;
  pfo_id?: number | null;
  so_code?: string | null;
  assigned_supplier_id?: number | null;
}

interface ProductionOrdersTabProps {
  orders: any[];
  products: any[];
  pfos: any[];
  suppliers: any[];
  loading: boolean;
  isMobile?: boolean;
  onRefresh: () => void;
  createModalOpen?: boolean;
  onCreateModalOpenChange?: (open: boolean) => void;
  prefillData?: ProductionOrderPrefill | null;
}

const ProductionOrdersTab: React.FC<ProductionOrdersTabProps> = ({
  orders,
  products,
  pfos,
  suppliers,
  loading,
  isMobile,
  onRefresh,
  createModalOpen,
  onCreateModalOpenChange,
  prefillData,
}) => {
  const { canCreate, canUpdate } = usePermission('PRODUCTION');
  // Cùng bộ module với @CostVisible của ProductionController (BE cũng ẩn trường giá khi không có quyền)
  const { canViewCost } = usePermission(['PRODUCTION', 'PURCHASE', 'FINANCE']);

  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [internalModalOpen, setInternalModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null);
  const [detailOrder, setDetailOrder] = useState<any>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<string>('OVERVIEW');
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailLoadError, setDetailLoadError] = useState(false);
  const detailSeqRef = useRef(0);
  const detailOrderIdRef = useRef<number | null>(null);
  const consumptionSeqRef = useRef(0);
  // Lệnh sản xuất mà consumptionData đang thuộc về (null = chưa tải thành công cho lệnh nào).
  const consumptionOrderIdRef = useRef<number | null>(null);
  const [consumptionData, setConsumptionData] = useState<any>(null);
  const [consumptionLoading, setConsumptionLoading] = useState(false);
  const [consumptionSubmitting, setConsumptionSubmitting] = useState(false);
  const [consumptionIdemKey, setConsumptionIdemKey] = useState<string>('');
  const [consumptionForm] = Form.useForm();

  const [completeModalOpen, setCompleteModalOpen] = useState(false);
  const [completeTargetOrder, setCompleteTargetOrder] = useState<any>(null);
  const [completionPreview, setCompletionPreview] = useState<any>(null);
  const [completionPreviewLoading, setCompletionPreviewLoading] = useState(false);
  const [completeSubmitting, setCompleteSubmitting] = useState(false);
  const [completeIdemKey, setCompleteIdemKey] = useState<string>('');
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [completeForm] = Form.useForm();
  const closeShortChecked = Boolean(Form.useWatch('close_short', completeForm));

  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelTargetOrder, setCancelTargetOrder] = useState<any>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelForm] = Form.useForm();

  const [form] = Form.useForm();

  const isModalOpen = createModalOpen !== undefined ? createModalOpen : internalModalOpen;
  const setModalOpen = (val: boolean) => {
    if (onCreateModalOpenChange) {
      onCreateModalOpenChange(val);
    } else {
      setInternalModalOpen(val);
    }
  };

  React.useEffect(() => {
    if (isModalOpen) {
      form.resetFields();
      form.setFieldsValue({
        code: prefillData?.code || `LSX-${formatVnDateTime(new Date(), '-', 'YYMMDD-HHmm')}`,
        product_id: prefillData?.product_id ?? undefined,
        quantity: prefillData?.quantity ?? 1,
        pfo_id: prefillData?.pfo_id ?? undefined,
        so_code: prefillData?.so_code || '',
        assigned_supplier_id: prefillData?.assigned_supplier_id ?? undefined,
        dateRange: [vnCalendarDay(), vnCalendarDay().add(7, 'day')],
      });
    }
  }, [isModalOpen, prefillData, form]);

  const supplierMap = useMemo(() => {
    const m = new Map<number, any>();
    suppliers.forEach((s) => m.set(Number(s.id), s));
    return m;
  }, [suppliers]);

  const eligiblePfos = useMemo(
    () =>
      pfos.filter(
        (p) => p.status !== 'CLOSED' && p.status !== 'CANCELLED',
      ),
    [pfos],
  );

  const filteredOrders = useMemo(() => {
    return (orders || []).filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        const matchCode = (o.code || '').toLowerCase().includes(q);
        const matchSku = (o.product?.sku || '').toLowerCase().includes(q);
        const matchName = (o.product?.name || '').toLowerCase().includes(q);
        const matchSo = (o.sales_order_code || '').toLowerCase().includes(q);
        const matchPfo = (o.pfo?.code || '').toLowerCase().includes(q);
        if (!matchCode && !matchSku && !matchName && !matchSo && !matchPfo) return false;
      }
      return true;
    });
  }, [orders, statusFilter, searchText]);

  const stats = useMemo(() => {
    const list = orders || [];
    return {
      total: list.length,
      planned: list.filter((o) => o.status === 'PLANNED').length,
      inProgress: list.filter((o) => o.status === 'IN_PROGRESS').length,
      completed: list.filter((o) => o.status === 'COMPLETED').length,
    };
  }, [orders]);

  const handleOpenCreate = () => {
    setModalOpen(true);
  };

  const handleSubmitCreate = async (values: any) => {
    const startDate = values.dateRange?.[0]?.format('YYYY-MM-DD') || vnCalendarDay().format('YYYY-MM-DD');
    const dueDate = values.dateRange?.[1]?.format('YYYY-MM-DD') || startDate;

    const validationError = getProductionOrderCreateValidationError({
      product_id: values.product_id,
      quantity: values.quantity,
      start_date: startDate,
      due_date: dueDate,
    });
    if (validationError) {
      message.error(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        code: values.code ? String(values.code).trim() : undefined,
        product_id: Number(values.product_id),
        quantity: Number(values.quantity),
        pfo_id: values.pfo_id ? Number(values.pfo_id) : null,
        so_code: values.so_code ? String(values.so_code).trim() : null,
        assigned_supplier_id: values.assigned_supplier_id
          ? Number(values.assigned_supplier_id)
          : null,
        start_date: startDate,
        due_date: dueDate,
      };
      const res = await api.post('/production/orders', payload);
      const created = res.data;
      const woCount = Array.isArray(created?.work_orders) ? created.work_orders.length : 0;
      message.success(
        `Đã tạo lệnh sản xuất ${created?.code || ''} (ID #${created?.id})` +
          (woCount > 0 ? ` và sinh ${woCount} WorkOrder công đoạn` : ''),
      );
      setModalOpen(false);
      onRefresh();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi tạo lệnh sản xuất');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartOrder = async (orderId: number) => {
    setActionLoadingId(orderId);
    try {
      await api.post(`/production/orders/${orderId}/start`);
      message.success('Đã bắt đầu sản xuất và xuất kho NPL theo định mức BOM');
      onRefresh();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể bắt đầu lệnh sản xuất');
    } finally {
      setActionLoadingId(null);
    }
  };

  const fetchOrderConsumptions = async (orderId: number) => {
    const seq = ++consumptionSeqRef.current;
    setConsumptionLoading(true);
    try {
      const res = await api.get(`/production/orders/${orderId}/consumptions`);
      if (seq !== consumptionSeqRef.current) return;
      consumptionOrderIdRef.current = orderId;
      setConsumptionData(res.data || null);
      setConsumptionIdemKey(generateClientIdempotencyKey('CONS', orderId));
    } catch (err: any) {
      if (seq !== consumptionSeqRef.current) return;
      message.error(err?.response?.data?.message || 'Không tải được dữ liệu tiêu hao NPL');
    } finally {
      if (seq === consumptionSeqRef.current) {
        setConsumptionLoading(false);
      }
    }
  };

  const fetchOrderDetail = async (orderId: number) => {
    const seq = ++detailSeqRef.current;
    detailOrderIdRef.current = orderId;
    setDetailLoadError(false);
    setDetailLoading(true);
    try {
      const res = await api.get(`/production/orders/${orderId}`);
      if (seq !== detailSeqRef.current || detailOrderIdRef.current !== orderId) return;
      if (res.data) setDetailOrder(res.data);
      setDetailLoadError(false);
    } catch {
      if (seq !== detailSeqRef.current || detailOrderIdRef.current !== orderId) return;
      setDetailLoadError(true);
    } finally {
      if (seq === detailSeqRef.current) {
        setDetailLoading(false);
      }
    }
  };

  const handleOpenDetail = async (order: any, initialTab: string = 'OVERVIEW') => {
    setDetailOrder(order);
    setDetailTab(initialTab);
    setDetailOpen(true);
    setDetailLoadError(false);
    // Không giữ dữ liệu/khoá gửi tiêu hao của lệnh mở trước đó.
    consumptionOrderIdRef.current = null;
    setConsumptionData(null);
    setConsumptionIdemKey('');
    consumptionForm.resetFields();
    consumptionForm.setFieldsValue({
      consumption_date: vnCalendarDay(),
    });
    fetchOrderConsumptions(order.id);
    await fetchOrderDetail(order.id);
  };

  const handleRecordConsumption = async (values: any) => {
    if (!detailOrder?.id) return;
    const orderId = Number(detailOrder.id);
    // Phiên drawer lúc gửi: đóng rồi mở lại (kể cả cùng lệnh) sẽ tăng detailSeqRef.
    const openSeq = detailSeqRef.current;
    if (consumptionOrderIdRef.current !== orderId) {
      message.error('Chưa tải được dữ liệu tiêu hao của lệnh này. Vui lòng mở lại lệnh sản xuất.');
      return;
    }
    const sourceItems: any[] = consumptionData?.source_issue_items || [];
    const selectedSource = sourceItems.find(
      (s) => Number(s.goods_issue_item_id) === Number(values.goods_issue_item_id),
    );
    const errMsg = getConsumptionLineValidationError({
      goods_issue_item_id: values.goods_issue_item_id,
      quantity: values.quantity,
      remaining_quantity: selectedSource?.remaining_quantity,
    });
    if (errMsg) {
      message.error(errMsg);
      return;
    }

    setConsumptionSubmitting(true);
    try {
      const idemKey =
        consumptionIdemKey || generateClientIdempotencyKey('CONS', orderId);
      await api.post(`/production/orders/${orderId}/consumptions`, {
        consumption_date: values.consumption_date
          ? dayjs(values.consumption_date).format('YYYY-MM-DD')
          : vnCalendarDay().format('YYYY-MM-DD'),
        idempotency_key: idemKey,
        note: values.note ? String(values.note).trim() : undefined,
        items: [
          {
            goods_issue_item_id: Number(values.goods_issue_item_id),
            quantity: Number(values.quantity),
            note: values.note ? String(values.note).trim() : undefined,
          },
        ],
      });
      message.success('Đã ghi nhận tiêu hao NPL thực tế (không trừ tồn lần hai)');
      // Drawer đã đóng hoặc chuyển sang lệnh khác trong lúc gửi: không đụng form/dữ liệu của lệnh mới.
      if (detailSeqRef.current !== openSeq || detailOrderIdRef.current !== orderId) return;
      consumptionForm.resetFields();
      consumptionForm.setFieldsValue({ consumption_date: vnCalendarDay() });
      await fetchOrderConsumptions(orderId);
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể ghi nhận tiêu hao NPL');
    } finally {
      setConsumptionSubmitting(false);
    }
  };

  const handleOpenCompleteModal = async (order: any) => {
    setCompleteTargetOrder(order);
    setCompleteModalOpen(true);
    setCompletionPreview(null);
    setCompletionPreviewLoading(true);
    setCompleteIdemKey(generateClientIdempotencyKey('COMPLETE', order.id));
    completeForm.resetFields();
    completeForm.setFieldsValue({
      received_quantity: Number(order.quantity || 1),
      warehouse_code: 'KHO_TP',
      receipt_ids: [],
      note: '',
      close_short: false,
      close_short_reason: '',
    });

    try {
      const [previewRes, whRes] = await Promise.all([
        api.get(`/production/orders/${order.id}/completion-preview`),
        api.get('/lookups/warehouses').catch(() => ({ data: [] })),
      ]);
      const preview = previewRes.data;
      setCompletionPreview(preview);

      const activeProductWhs = (Array.isArray(whRes.data) ? whRes.data : []).filter(
        (w: any) =>
          w.is_active !== false &&
          (!Array.isArray(w.allowed_types) || w.allowed_types.includes('PRODUCT')),
      );
      setWarehouses(
        activeProductWhs.length > 0
          ? activeProductWhs
          : [{ code: 'KHO_TP', name: 'Kho Thành Phẩm' }],
      );

      const receipts = Array.isArray(preview?.existing_completed_receipts)
        ? preview.existing_completed_receipts
        : [];
      const autoMatchedIds: number[] = Array.isArray(preview?.auto_matched_receipt_ids)
        ? preview.auto_matched_receipt_ids.map(Number)
        : receipts.length === 1
          ? [Number(receipts[0].id)]
          : [];
      const autoMatchedSet = new Set(autoMatchedIds);
      const autoMatchedQty = receipts
        .filter((r: any) => autoMatchedSet.has(Number(r.id)))
        .reduce((sum: number, r: any) => sum + Number(r.product_quantity || 0), 0);
      completeForm.setFieldsValue({
        received_quantity:
          autoMatchedIds.length > 0
            ? Math.round((autoMatchedQty + Number.EPSILON) * 100) / 100
            : receipts.length > 0
              ? 0
              : Number(preview?.max_direct_receipt_quantity ?? order.quantity),
        warehouse_code: preview?.default_warehouse || 'KHO_TP',
        receipt_ids: autoMatchedIds,
      });
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không tải được điều kiện hoàn tất lệnh');
    } finally {
      setCompletionPreviewLoading(false);
    }
  };

  const handleConfirmComplete = async (values: any) => {
    if (!completeTargetOrder?.id) return;
    const requiresReconcile = Boolean(completionPreview?.requires_reconciliation);
    const selectedReceiptIds = Array.isArray(values.receipt_ids)
      ? values.receipt_ids.map(Number).filter((id: number) => Number.isSafeInteger(id) && id > 0)
      : [];
    const closeShort = Boolean(values.close_short) && !requiresReconcile;
    // Đóng lệnh thiếu: SL trống/0 = chỉ chốt lệnh với số đã nhập; SL > 0 = nhập phần cuối rồi chốt.
    const closeShortQty = Number(values.received_quantity || 0);
    const errMsg = closeShort
      ? getCloseShortValidationError({
          reason: values.close_short_reason,
          received_quantity: closeShortQty,
          can_close_short: Boolean(completionPreview?.can_close_short),
          can_complete: Boolean(completionPreview?.can_complete),
        })
      : getCompletionValidationError({
      received_quantity: values.received_quantity,
      warehouse_code: values.warehouse_code,
      requires_reconciliation: requiresReconcile,
      receipt_id: selectedReceiptIds.length === 1 ? selectedReceiptIds[0] : values.receipt_id,
      receipt_ids: selectedReceiptIds,
      block_reasons: completionPreview?.block_reasons || [],
    });
    if (errMsg) {
      message.error(errMsg);
      return;
    }

    setCompleteSubmitting(true);
    try {
      const idemKey =
        completeIdemKey || generateClientIdempotencyKey('COMPLETE', completeTargetOrder.id);
      const res = await api.post(`/production/orders/${completeTargetOrder.id}/complete`, {
        received_quantity: closeShort && closeShortQty <= 0 ? undefined : Number(values.received_quantity),
        close_short: closeShort || undefined,
        close_short_reason: closeShort ? String(values.close_short_reason).trim() : undefined,
        warehouse_code: values.warehouse_code || 'KHO_TP',
        receipt_id: selectedReceiptIds.length === 1 ? selectedReceiptIds[0] : undefined,
        receipt_ids: selectedReceiptIds.length > 0 ? selectedReceiptIds : undefined,
        reconcile_only: requiresReconcile,
        idempotency_key: idemKey,
        note: values.note ? String(values.note).trim() : undefined,
      });

      const updatedOrder = res.data;
      if (updatedOrder?.status === 'IN_PROGRESS') {
        message.success(`Đã nhập thành phẩm cho lệnh ${completeTargetOrder.code}. Tổng đã nhập ${Number(updatedOrder.actual_received_quantity).toLocaleString()}.`);
      } else if (closeShort) {
        message.success(`Đã đóng lệnh thiếu ${completeTargetOrder.code}. Tổng đã nhập ${Number(updatedOrder?.actual_received_quantity ?? 0).toLocaleString()}.`);
      } else if (updatedOrder?.completion_receipt_id) {
        message.success(`Đã hoàn tất lệnh ${completeTargetOrder.code} và đối chiếu phiếu nhập thành phẩm`);
      } else {
        message.success(`Đã hoàn tất lệnh ${completeTargetOrder.code} và nhập thành phẩm vào ${values.warehouse_code || 'KHO_TP'}`);
      }
      if (Array.isArray(updatedOrder?.warnings) && updatedOrder.warnings.length > 0) {
        updatedOrder.warnings.forEach((w: string) => message.warning(w));
      }
      setCompleteModalOpen(false);
      if (detailOrder?.id === completeTargetOrder.id) {
        setDetailOrder(updatedOrder);
        fetchOrderConsumptions(completeTargetOrder.id);
      }
      onRefresh();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Hoàn tất lệnh sản xuất thất bại');
    } finally {
      setCompleteSubmitting(false);
    }
  };

  const handleUpdateStep = async (stepId: number, currentStatus: string) => {
    const nextStatus = currentStatus === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED';
    const targetOrderId = detailOrder?.id;
    const openSeq = detailSeqRef.current;
    try {
      await api.put(`/production/steps/${stepId}/status`, { status: nextStatus });
      message.success('Đã cập nhật trạng thái công đoạn');
      if (targetOrderId) {
        const res = await api.get(`/production/orders/${targetOrderId}`);
        if (openSeq === detailSeqRef.current && detailOrderIdRef.current === targetOrderId && res.data) {
          setDetailOrder(res.data);
          setDetailLoadError(false);
        }
      }
      onRefresh();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Cập nhật công đoạn thất bại');
    }
  };

  const handleOpenCancelModal = (order: any) => {
    setCancelTargetOrder(order);
    setCancelError(null);
    cancelForm.resetFields();
    cancelForm.setFieldsValue({
      reason: '',
      return_materials: true,
    });
    setCancelModalOpen(true);
  };

  const handleConfirmCancel = async (values: any) => {
    if (!cancelTargetOrder?.id) return;
    const validationErr = getCancelProductionValidationError({ reason: values.reason });
    if (validationErr) {
      setCancelError(validationErr);
      return;
    }

    setCancelSubmitting(true);
    setCancelError(null);
    try {
      const payload = buildCancelProductionBody({
        reason: values.reason,
        return_materials: values.return_materials,
      });
      const res = await api.post(`/production/orders/${cancelTargetOrder.id}/cancel`, payload);
      message.success(`Đã huỷ lệnh sản xuất ${cancelTargetOrder.code}`);
      setCancelModalOpen(false);
      if (detailOrder?.id === cancelTargetOrder.id) {
        setDetailOrder((prev: any) => (prev ? { ...prev, ...res.data } : res.data));
      }
      onRefresh();
    } catch (err: any) {
      const rawMsg = err?.response?.data?.message;
      const errMsg = Array.isArray(rawMsg)
        ? rawMsg.join('; ')
        : rawMsg || 'Huỷ lệnh sản xuất thất bại';
      setCancelError(errMsg);
      message.error(errMsg);
    } finally {
      setCancelSubmitting(false);
    }
  };

  const renderOrderStatusTag = (order: any) => {
    const status = order?.status;
    const meta = getProductionOrderStatusMeta(status);
    const label = (status || '').toUpperCase() === 'CANCELLED' ? 'Đã huỷ' : meta.label;
    const tag = <Tag color={meta.color}>{label}</Tag>;
    const reason = getCancelledOrderReason(order);
    return reason ? <Tooltip title={`Lý do huỷ: ${reason}`}>{tag}</Tooltip> : tag;
  };

  const columns = [
    {
      title: 'Lệnh SX (ProductionOrder)',
      key: 'code',
      render: (_: any, r: any) => (
        <div>
          <b style={{ color: '#1d39c4' }}>{r.code}</b>
          <div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              ProductionOrder ID: #{r.id}
            </Text>
          </div>
        </div>
      ),
    },
    {
      title: 'Sản phẩm (SKU)',
      key: 'product',
      render: (_: any, r: any) => (
        <div>
          <b>{r.product?.sku || `#${r.product_id}`}</b>
          <div style={{ fontSize: 12, color: '#666' }}>{r.product?.name || ''}</div>
        </div>
      ),
    },
    {
      title: 'Số lượng',
      dataIndex: 'quantity',
      align: 'right' as const,
      width: 100,
      render: (q: any, r: any) => (
        <b>
          {Number(q || 0).toLocaleString()} {r.product?.unit || ''}
        </b>
      ),
    },
    {
      title: 'Liên kết PFO / SO',
      key: 'links',
      render: (_: any, r: any) => (
        <Space direction="vertical" size={2}>
          {r.pfo ? (
            <Tag color="purple">
              {r.pfo.code} (PFO #{r.pfo_id})
            </Tag>
          ) : r.pfo_id ? (
            <Tag color="purple">PFO #{r.pfo_id}</Tag>
          ) : (
            <Tag>Độc lập</Tag>
          )}
          {r.sales_order_code && (
            <Tag color="blue">SO: {r.sales_order_code}</Tag>
          )}
        </Space>
      ),
    },
    {
      title: 'Xưởng / NCC',
      dataIndex: 'assigned_supplier_id',
      render: (id: number | null) => {
        if (!id) return <Text type="secondary">Nội bộ</Text>;
        const s = supplierMap.get(Number(id));
        return s ? s.name : `NCC #${id}`;
      },
    },
    {
      title: 'Thời gian',
      key: 'dates',
      width: 170,
      render: (_: any, r: any) => (
        <div style={{ fontSize: 12 }}>
          {r.start_date ? dayjs(r.start_date).format('DD/MM/YYYY') : '—'} →{' '}
          {r.due_date ? dayjs(r.due_date).format('DD/MM/YYYY') : '—'}
        </div>
      ),
    },
    {
      title: 'Công đoạn (WorkOrder)',
      key: 'work_orders',
      render: (_: any, r: any) => {
        const summary = summarizeWorkOrderSteps(r.work_orders);
        if (summary.workOrderCount === 0) {
          return <Tag color="default">Không có routing</Tag>;
        }
        const firstWo = r.work_orders[0];
        const woMeta = getWorkOrderStatusMeta(firstWo?.status);
        return (
          <div>
            <Tag color={woMeta.color}>
              WO #{firstWo.id}: {firstWo.code}
            </Tag>
            <div style={{ fontSize: 11, color: '#666' }}>
              {summary.completedSteps}/{summary.totalSteps} công đoạn xong
            </div>
          </div>
        );
      },
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 140,
      render: (_: string, r: any) => renderOrderStatusTag(r),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 280,
      render: (_: any, r: any) => (
        <Space wrap size={4}>
          <Button
            size="small"
            icon={<EyeOutlined />}
            onClick={() => handleOpenDetail(r)}
          >
            Chi tiết
          </Button>
          {canCreate && canStartProductionOrder(r.status) && (
            <Popconfirm
              title={`Bắt đầu lệnh ${r.code}?`}
              description="Hệ thống sẽ xuất kho nguyên phụ liệu từ KHO_NPL theo định mức BOM và chuyển sang Đang sản xuất."
              okText="Bắt đầu"
              cancelText="Hủy"
              onConfirm={() => handleStartOrder(r.id)}
            >
              <Button
                size="small"
                type="primary"
                icon={<PlayCircleOutlined />}
                loading={actionLoadingId === r.id}
              >
                Bắt đầu
              </Button>
            </Popconfirm>
          )}
          {canCreate && canCompleteProductionOrder(r.status) && (
            <Button
              size="small"
              type="primary"
              style={{ background: '#389e0d', borderColor: '#389e0d' }}
              icon={<CheckCircleOutlined />}
              onClick={() => handleOpenCompleteModal(r)}
            >
              Hoàn tất
            </Button>
          )}
          {canCancelProductionOrder(r.status, canUpdate) && (
            <Button
              size="small"
              danger
              icon={<StopOutlined />}
              onClick={() => handleOpenCancelModal(r)}
            >
              Huỷ lệnh
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="Tổng lệnh SX" value={stats.total} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="Đã lên kế hoạch" value={stats.planned} valueStyle={{ color: '#1d39c4' }} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="Đang sản xuất" value={stats.inProgress} valueStyle={{ color: '#096dd9' }} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="Hoàn thành"
              value={stats.completed}
              prefix={<CheckCircleOutlined />}
              valueStyle={{ color: '#389e0d' }}
            />
          </Card>
        </Col>
      </Row>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 12,
        }}
      >
        <Space wrap>
          <Input.Search
            placeholder="Tìm mã lệnh, SKU, PFO, SO..."
            allowClear
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ width: isMobile ? '100%' : 260 }}
          />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            style={{ width: 180 }}
            options={[
              { value: 'ALL', label: 'Mọi trạng thái' },
              { value: 'PLANNED', label: 'Đã lên kế hoạch' },
              { value: 'IN_PROGRESS', label: 'Đang sản xuất' },
              { value: 'COMPLETED', label: 'Hoàn thành' },
              { value: 'CANCELLED', label: 'Đã hủy' },
            ]}
          />
          <Button icon={<ReloadOutlined />} onClick={onRefresh} loading={loading}>
            Làm mới
          </Button>
        </Space>

        {canCreate && (
          <Button type="primary" icon={<PlusOutlined />} onClick={handleOpenCreate}>
            Tạo Lệnh Sản Xuất
          </Button>
        )}
      </div>

      <Table
        loading={loading}
        dataSource={filteredOrders}
        columns={columns}
        rowKey="id"
        size="small"
        scroll={{ x: isMobile ? 900 : undefined }}
        pagination={{ pageSize: 12 }}
      />

      {/* Modal Tạo Lệnh Sản Xuất */}
      <Modal
        title="Tạo Lệnh Sản Xuất (Production Order)"
        open={isModalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={submitting}
        okText="Tạo Lệnh Sản Xuất"
        cancelText="Hủy"
        width={650}
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="Lệnh sản xuất riêng (PRD-015)"
          description="Nếu sản phẩm đã cấu hình Quy trình sản xuất (Routing), hệ thống sẽ tự động sinh WorkOrder và các công đoạn trong cùng giao dịch nguyên tử."
        />

        <Form form={form} layout="vertical" onFinish={handleSubmitCreate}>
          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item name="code" label="Mã Lệnh SX (để trống để tự sinh)">
                <Input placeholder="VD: LSX-20261203-01" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item
                name="quantity"
                label="Số lượng sản xuất"
                rules={[{ required: true, message: 'Vui lòng nhập số lượng > 0' }]}
              >
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item
            name="product_id"
            label="Sản phẩm / SKU sản xuất"
            rules={[{ required: true, message: 'Vui lòng chọn sản phẩm' }]}
          >
            <Select
              placeholder="Chọn SKU..."
              showSearch
              optionFilterProp="label"
              options={products.map((p) => ({
                label: `${p.sku} — ${p.name}`,
                value: p.id,
              }))}
            />
          </Form.Item>

          <Form.Item
            name="dateRange"
            label="Thời gian dự kiến (Ngày bắt đầu - Hạn hoàn thành)"
            rules={[{ required: true, message: 'Vui lòng chọn thời gian' }]}
          >
            <RangePicker style={{ width: '100%' }} format="DD/MM/YYYY" />
          </Form.Item>

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item name="pfo_id" label="Liên kết Kế hoạch SX (PFO - tùy chọn)">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="Chọn PFO hoặc bỏ trống nếu tạo độc lập"
                  onChange={(pfoId) => {
                    if (pfoId) {
                      const found = pfos.find((p) => Number(p.id) === Number(pfoId));
                      if (found?.sales_order?.order_code && !form.getFieldValue('so_code')) {
                        form.setFieldValue('so_code', found.sales_order.order_code);
                      }
                    }
                  }}
                  options={eligiblePfos.map((p) => ({
                    label: `${p.code}${p.sales_order?.order_code ? ` (SO: ${p.sales_order.order_code})` : ''}`,
                    value: p.id,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item name="so_code" label="Mã Đơn hàng bán (SO - tùy chọn)">
                <Input placeholder="VD: SO-2026-001" />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="assigned_supplier_id" label="Xưởng / Đối tác gia công (tùy chọn)">
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Nội bộ hoặc chọn NCC gia công..."
              options={suppliers.map((s) => ({
                label: s.name,
                value: s.id,
              }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* Drawer Chi tiết Lệnh SX, Công đoạn WorkOrder & Tiêu hao NPL */}
      <Drawer
        title={
          detailOrder
            ? `Chi tiết Lệnh SX: ${detailOrder.code} (ProductionOrder #${detailOrder.id})`
            : 'Chi tiết Lệnh SX'
        }
        open={detailOpen}
        onClose={() => {
          detailSeqRef.current++;
          consumptionSeqRef.current++;
          detailOrderIdRef.current = null;
          setDetailOpen(false);
        }}
        width={isMobile ? '100%' : 860}
        extra={
          detailOrder ? (
            <Space>
              {canCreate && canCompleteProductionOrder(detailOrder.status) && (
                <Button
                  type="primary"
                  style={{ background: '#389e0d', borderColor: '#389e0d' }}
                  icon={<CheckCircleOutlined />}
                  onClick={() => handleOpenCompleteModal(detailOrder)}
                >
                  Hoàn tất & Nhập TP
                </Button>
              )}
              {canCancelProductionOrder(detailOrder.status, canUpdate) && (
                <Button
                  danger
                  icon={<StopOutlined />}
                  onClick={() => handleOpenCancelModal(detailOrder)}
                >
                  Huỷ lệnh
                </Button>
              )}
            </Space>
          ) : null
        }
      >
        {detailOrder && (
          <Tabs
            activeKey={detailTab}
            onChange={setDetailTab}
            items={[
              {
                key: 'OVERVIEW',
                label: 'Thông tin & Công đoạn',
                children: (
                  <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                    <Descriptions bordered size="small" column={2}>
                      <Descriptions.Item label="ProductionOrder ID">
                        #{detailOrder.id}
                      </Descriptions.Item>
                      <Descriptions.Item label="Mã Lệnh SX">
                        <b>{detailOrder.code}</b>
                      </Descriptions.Item>
                      <Descriptions.Item label="Sản phẩm">
                        {detailOrder.product?.sku} — {detailOrder.product?.name}
                      </Descriptions.Item>
                      <Descriptions.Item label="Số lượng kế hoạch">
                        <b>{Number(detailOrder.quantity || 0).toLocaleString()}</b>
                      </Descriptions.Item>
                      <Descriptions.Item label="Kế hoạch (PFO)">
                        {detailOrder.pfo
                          ? `${detailOrder.pfo.code} (PFO #${detailOrder.pfo_id})`
                          : detailOrder.pfo_id
                            ? `PFO #${detailOrder.pfo_id}`
                            : 'Độc lập'}
                      </Descriptions.Item>
                      <Descriptions.Item label="Đơn hàng (SO)">
                        {detailOrder.sales_order_code || '—'}
                      </Descriptions.Item>
                      <Descriptions.Item label="Ngày bắt đầu">
                        {detailOrder.start_date ? dayjs(detailOrder.start_date).format('DD/MM/YYYY') : '—'}
                      </Descriptions.Item>
                      <Descriptions.Item label="Hạn hoàn thành">
                        {detailOrder.due_date ? dayjs(detailOrder.due_date).format('DD/MM/YYYY') : '—'}
                      </Descriptions.Item>
                      <Descriptions.Item label="Trạng thái">
                        {renderOrderStatusTag(detailOrder)}
                      </Descriptions.Item>
                      <Descriptions.Item label="Hình thức">
                        {detailOrder.assigned_supplier_id ? (
                          <Tag color="orange">
                            Gia công ({supplierMap.get(Number(detailOrder.assigned_supplier_id))?.name || `NCC #${detailOrder.assigned_supplier_id}`})
                          </Tag>
                        ) : (
                          <Tag color="blue">Nội bộ</Tag>
                        )}
                      </Descriptions.Item>
                      {detailOrder.status === 'COMPLETED' && (
                        <>
                          <Descriptions.Item label="Lượng thực nhận TP">
                            <b style={{ color: '#389e0d' }}>
                              {Number(detailOrder.actual_received_quantity ?? detailOrder.quantity ?? 0).toLocaleString()}{' '}
                              {detailOrder.product?.unit || ''}
                            </b>
                          </Descriptions.Item>
                          <Descriptions.Item label="Kho nhập TP">
                            <Tag color="green">{detailOrder.completed_warehouse_code || 'KHO_TP'}</Tag>
                            {detailOrder.completion_receipt_id && (
                              <Tag color="purple">Đối chiếu PNK #{detailOrder.completion_receipt_id}</Tag>
                            )}
                          </Descriptions.Item>
                          <Descriptions.Item label="Người hoàn tất">
                            {detailOrder.completed_by || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="Thời điểm hoàn tất">
                            {detailOrder.completed_at
                              ? formatVnDateTime(detailOrder.completed_at)
                              : '—'}
                          </Descriptions.Item>
                          {canViewCost && detailOrder.closed_cost && (
                            <Descriptions.Item label="Giá thành / đơn vị" span={2}>
                              <b>{detailOrder.closed_cost.unit_cost?.toLocaleString('vi-VN') ?? '—'}</b>
                              {' · '}{detailOrder.closed_cost.label}
                            </Descriptions.Item>
                          )}
                          {canViewCost && (() => {
                            const cost = getProductionActualCostSummary(detailOrder);
                            if (!cost) return null;
                            const fmt = (v: number | null) =>
                              v == null ? '—' : `${v.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ₫`;
                            return (
                              <>
                                <Descriptions.Item label="Giá vật tư thực tế / đơn vị">
                                  <b>{fmt(cost.actualUnitCost)}</b>
                                  {detailOrder.cost_snapshot?.materials?.some((m: any) => m.cost_source === 'MATERIAL_CURRENT') ||
                                    detailOrder.cost_snapshot?.returns?.some((m: any) => m.cost_source === 'MATERIAL_CURRENT')
                                    ? ' · ước tính lại' : ' · chỉ vật liệu'}
                                </Descriptions.Item>
                                <Descriptions.Item label="Định mức vật tư / đơn vị">
                                  {fmt(cost.standardMaterialUnitCost)}
                                  {detailOrder.cost_snapshot?.standard_material_source === 'STANDARD_COST_SNAPSHOT'
                                    ? ' · lúc phát lệnh' : ' · tính lại'}
                                </Descriptions.Item>
                                {cost.variance == null ? (
                                  <Descriptions.Item label="Chênh lệch" span={2}>—</Descriptions.Item>
                                ) : (
                                  <Descriptions.Item label="Chênh lệch" span={2}>
                                    <Text type={cost.variance > 0 ? 'danger' : cost.variance < 0 ? 'success' : undefined}>
                                      {cost.variance > 0 ? '+' : ''}
                                      {fmt(cost.variance)}
                                      {cost.variancePercent != null
                                        ? ` (${cost.variancePercent > 0 ? '+' : ''}${cost.variancePercent}%)`
                                        : ''}
                                    </Text>
                                  </Descriptions.Item>
                                )}
                                <Descriptions.Item label="Giá thành định mức (toàn bộ) lúc bắt đầu hoàn tất" span={2}>
                                  <Text type="secondary">
                                    {fmt(cost.standardUnitCost)} (gồm vật tư, gia công, logistics; chỉ để tham khảo, không dùng tính chênh lệch)
                                  </Text>
                                </Descriptions.Item>
                              </>
                            );
                          })()}
                        </>
                      )}
                      {detailOrder.status === 'CANCELLED' && (
                        <>
                          <Descriptions.Item label="Lý do huỷ" span={2}>
                            {detailOrder.cancellation_reason || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="Người huỷ">
                            {detailOrder.cancelled_by || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="Thời điểm huỷ">
                            {detailOrder.cancelled_at
                              ? formatVnDateTime(detailOrder.cancelled_at)
                              : '—'}
                          </Descriptions.Item>
                        </>
                      )}
                    </Descriptions>

                    <Card size="small" title="Công đoạn sản xuất (WorkOrder)">
                      {detailLoadError ? (
                        <Alert
                          type="warning"
                          showIcon
                          message="Không tải được chi tiết lệnh sản xuất"
                          action={
                            <Button
                              size="small"
                              icon={<ReloadOutlined />}
                              loading={detailLoading}
                              onClick={() => fetchOrderDetail(detailOrder.id)}
                            >
                              Tải lại
                            </Button>
                          }
                        />
                      ) : detailLoading && !detailOrder.work_orders?.some((wo: any) => Array.isArray(wo?.steps)) ? (
                        <div style={{ padding: 24, textAlign: 'center' }}>
                          <Spin />
                        </div>
                      ) : !detailOrder.work_orders || detailOrder.work_orders.length === 0 ? (
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description="Lệnh sản xuất này chưa có WorkOrder / công đoạn (SKU chưa cấu hình Routing)"
                        />
                      ) : (
                        detailOrder.work_orders.map((wo: any) => {
                          const sortedSteps = [...(wo.steps || [])].sort(
                            (a: any, b: any) => Number(a.order_index || 0) - Number(b.order_index || 0),
                          );
                          const woMeta = getWorkOrderStatusMeta(wo.status);
                          return (
                            <Card
                              key={wo.id}
                              size="small"
                              style={{ marginBottom: 12 }}
                              title={
                                <Space>
                                  <span>
                                    WorkOrder ID #{wo.id}: <b>{wo.code}</b>
                                  </span>
                                  <Tag color={woMeta.color}>{woMeta.label}</Tag>
                                </Space>
                              }
                            >
                              <Steps
                                direction="vertical"
                                size="small"
                                current={sortedSteps.findIndex((s: any) => s.status !== 'COMPLETED')}
                                items={sortedSteps.map((step: any) => ({
                                  title: `${step.order_index}. ${step.step_name}`,
                                  status:
                                    step.status === 'COMPLETED'
                                      ? 'finish'
                                      : step.status === 'IN_PROGRESS'
                                        ? 'process'
                                        : 'wait',
                                  description: (
                                    <Space style={{ marginTop: 4 }}>
                                      {step.assigned_to ? (
                                        <Tag color="blue">{step.assigned_to}</Tag>
                                      ) : (
                                        <Tag>Nội bộ</Tag>
                                      )}
                                      {canUpdate && step.status !== 'COMPLETED' && (
                                        <Button
                                          size="small"
                                          type={step.status === 'PENDING' ? 'default' : 'primary'}
                                          onClick={() => handleUpdateStep(step.id, step.status)}
                                        >
                                          {step.status === 'PENDING' ? 'Bắt đầu công đoạn' : 'Hoàn thành'}
                                        </Button>
                                      )}
                                    </Space>
                                  ),
                                }))}
                              />
                            </Card>
                          );
                        })
                      )}
                    </Card>
                  </Space>
                ),
              },
              {
                key: 'CONSUMPTION',
                label: (
                  <span>
                    <ExperimentOutlined /> Tiêu hao NPL
                  </span>
                ),
                children: (
                  <Spin spinning={consumptionLoading}>
                    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                      <Alert
                        type="info"
                        showIcon
                        message="Ghi nhận tiêu hao thực tế từ lượng đã xuất (Q6)"
                        description="Tiêu hao chỉ ghi nhận đối chiếu theo dòng phiếu xuất đã xác nhận và không trừ tồn kho lần hai. Chênh lệch dư/thiếu xử lý bằng phiếu xuất bổ sung hoặc nhập hoàn NPL tại Kho."
                      />

                      {detailOrder.assigned_supplier_id != null && (
                        <Alert
                          type="warning"
                          showIcon
                          message="Lệnh gia công ngoài"
                          description="Ghi tiêu hao thực tế theo PRD-019 hiện áp dụng cho lệnh sản xuất nội bộ. Lệnh gia công đối chiếu khấu trừ BOM khi nhập kho từ PO."
                        />
                      )}

                      <Card
                        size="small"
                        title="Đối chiếu Định mức BOM vs Đã xuất vs Tiêu hao thực tế"
                        extra={
                          <Button
                            size="small"
                            icon={<ReloadOutlined />}
                            onClick={() => fetchOrderConsumptions(detailOrder.id)}
                          >
                            Tải lại
                          </Button>
                        }
                      >
                        <Table
                          size="small"
                          rowKey="material_id"
                          pagination={false}
                          dataSource={consumptionData?.bom_summary || []}
                          locale={{ emptyText: 'Chưa có định mức BOM hoặc dữ liệu xuất NPL' }}
                          columns={[
                            {
                              title: 'NPL / Vật tư',
                              key: 'item',
                              render: (_: any, r: any) => (
                                <div>
                                  <b>{r.item_code}</b>
                                  <div style={{ fontSize: 12, color: '#666' }}>{r.item_name}</div>
                                </div>
                              ),
                            },
                            { title: 'ĐVT', dataIndex: 'unit', width: 70 },
                            {
                              title: 'Định mức BOM',
                              dataIndex: 'bom_planned_quantity',
                              align: 'right' as const,
                              render: (v: number) => Number(v || 0).toLocaleString(),
                            },
                            {
                              title: 'Đã xuất',
                              dataIndex: 'issued_quantity',
                              align: 'right' as const,
                              render: (v: number) => (
                                <b style={{ color: '#1d39c4' }}>{Number(v || 0).toLocaleString()}</b>
                              ),
                            },
                            {
                              title: 'Tiêu hao thực tế',
                              dataIndex: 'consumed_quantity',
                              align: 'right' as const,
                              render: (v: number) => (
                                <b style={{ color: '#389e0d' }}>{Number(v || 0).toLocaleString()}</b>
                              ),
                            },
                            {
                              title: 'Chênh lệch vs BOM',
                              dataIndex: 'variance_vs_bom',
                              align: 'right' as const,
                              render: (v: number) => {
                                const meta = formatConsumptionVariance(v);
                                return <Tag color={meta.color}>{meta.label}</Tag>;
                              },
                            },
                            {
                              title: 'Đã xuất chưa dùng',
                              dataIndex: 'remaining_unconsumed_issued',
                              align: 'right' as const,
                              render: (v: number) => Number(v || 0).toLocaleString(),
                            },
                          ]}
                        />
                      </Card>

                      {canCreate && canRecordConsumptionForOrder(detailOrder) && (
                        <Card size="small" title="Ghi nhận phiếu tiêu hao thực tế">
                          {(consumptionData?.source_issue_items || []).filter(
                            (s: any) => Number(s.remaining_quantity || 0) > 0,
                          ).length === 0 ? (
                            <Alert
                              type="warning"
                              showIcon
                              message="Chưa còn dòng xuất kho NPL nào có số dư khả dụng để ghi tiêu hao"
                              description="Vui lòng kiểm tra phiếu xuất NPL đã xác nhận gắn với lệnh/PFO này hoặc lập phiếu xuất bổ sung nếu thực tế dùng vượt lượng đã xuất."
                            />
                          ) : (
                            <Form
                              form={consumptionForm}
                              layout="vertical"
                              onFinish={handleRecordConsumption}
                            >
                              <Form.Item
                                name="goods_issue_item_id"
                                label="Nguồn: Dòng phiếu xuất NPL đã xác nhận"
                                rules={[{ required: true, message: 'Vui lòng chọn dòng xuất nguồn' }]}
                              >
                                <Select
                                  placeholder="Chọn dòng phiếu xuất đã xác nhận..."
                                  showSearch
                                  optionFilterProp="label"
                                  onChange={(giItemId) => {
                                    const found = (consumptionData?.source_issue_items || []).find(
                                      (s: any) => Number(s.goods_issue_item_id) === Number(giItemId),
                                    );
                                    if (found) {
                                      consumptionForm.setFieldValue(
                                        'quantity',
                                        Number(found.remaining_quantity || 0),
                                      );
                                    }
                                  }}
                                  options={(consumptionData?.source_issue_items || [])
                                    .filter((s: any) => Number(s.remaining_quantity || 0) > 0)
                                    .map((s: any) => ({
                                      value: s.goods_issue_item_id,
                                      label: `${s.issue_code} — ${s.item_code} (${s.item_name}) | Đã xuất: ${s.issued_quantity} ${s.unit || ''} | Còn lại: ${s.remaining_quantity} ${s.unit || ''}`,
                                    }))}
                                />
                              </Form.Item>
                              <Row gutter={12}>
                                <Col xs={24} sm={8}>
                                  <Form.Item
                                    name="quantity"
                                    label="Lượng tiêu hao thực tế"
                                    rules={[{ required: true, message: 'Nhập lượng > 0' }]}
                                  >
                                    <InputNumber min={0.01} step={0.1} style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col xs={24} sm={8}>
                                  <Form.Item name="consumption_date" label="Ngày ghi nhận">
                                    <DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" />
                                  </Form.Item>
                                </Col>
                                <Col xs={24} sm={8}>
                                  <Form.Item name="note" label="Ghi chú">
                                    <Input placeholder="VD: Thực dùng tổ may ca 1" />
                                  </Form.Item>
                                </Col>
                              </Row>
                              <Button
                                type="primary"
                                htmlType="submit"
                                loading={consumptionSubmitting}
                              >
                                Ghi nhận tiêu hao
                              </Button>
                            </Form>
                          )}
                        </Card>
                      )}

                      <Card size="small" title="Lịch sử ghi nhận tiêu hao">
                        <Table
                          size="small"
                          rowKey="id"
                          pagination={{ pageSize: 6 }}
                          dataSource={consumptionData?.consumptions || []}
                          locale={{ emptyText: 'Chưa có phiếu tiêu hao nào được ghi nhận' }}
                          columns={[
                            {
                              title: 'Mã phiếu',
                              dataIndex: 'code',
                              render: (c: string) => <b>{c}</b>,
                            },
                            {
                              title: 'Ngày ghi',
                              dataIndex: 'consumption_date',
                              render: (d: string) => (d ? dayjs(d).format('DD/MM/YYYY') : '—'),
                            },
                            {
                              title: 'Người ghi',
                              dataIndex: 'recorded_by',
                              render: (u: string) => u || 'System',
                            },
                            {
                              title: 'Chi tiết tiêu hao',
                              key: 'items',
                              render: (_: any, r: any) => (
                                <Space direction="vertical" size={2}>
                                  {(r.items || []).map((it: any) => (
                                    <div key={it.id} style={{ fontSize: 12 }}>
                                      <b>{it.item_code}</b> ({it.item_name}):{' '}
                                      <Tag color="green">
                                        {Number(it.quantity || 0).toLocaleString()} {it.unit || ''}
                                      </Tag>
                                      <Text type="secondary" style={{ fontSize: 11 }}>
                                        (Nguồn dòng PXK #{it.goods_issue_item_id})
                                      </Text>
                                    </div>
                                  ))}
                                </Space>
                              ),
                            },
                            {
                              title: 'Ghi chú',
                              dataIndex: 'note',
                              render: (n: string) => n || '—',
                            },
                          ]}
                        />
                      </Card>
                    </Space>
                  </Spin>
                ),
              },
            ]}
          />
        )}
      </Drawer>

      {/* Modal Hoàn tất Lệnh Sản Xuất (PRD-028) */}
      <Modal
        title={
          completeTargetOrder
            ? `Hoàn tất Lệnh SX: ${completeTargetOrder.code}`
            : 'Hoàn tất Lệnh SX'
        }
        open={completeModalOpen}
        onCancel={() => {
          if (!completeSubmitting) setCompleteModalOpen(false);
        }}
        onOk={() => completeForm.submit()}
        confirmLoading={completeSubmitting}
        okText={
          completionPreview?.requires_reconciliation
            ? 'Đối chiếu & Hoàn tất lệnh'
            : 'Xác nhận nhập TP'
        }
        okButtonProps={{
          disabled:
            completionPreviewLoading ||
            (closeShortChecked
              ? !(completionPreview?.can_complete || completionPreview?.can_close_short)
              : !completionPreview?.can_complete || (completionPreview?.block_reasons?.length || 0) > 0),
        }}
        cancelText="Hủy"
        width={600}
        destroyOnClose
      >
        <Spin spinning={completionPreviewLoading}>
          {completeTargetOrder && (
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              <Descriptions bordered size="small" column={2}>
                <Descriptions.Item label="Lệnh SX">
                  <b>{completeTargetOrder.code}</b>
                </Descriptions.Item>
                <Descriptions.Item label="Sản phẩm">
                  {completeTargetOrder.product?.sku || `#${completeTargetOrder.product_id}`}
                </Descriptions.Item>
                <Descriptions.Item label="Số lượng kế hoạch">
                  <b>{Number(completeTargetOrder.quantity || 0).toLocaleString()}</b>
                </Descriptions.Item>
                <Descriptions.Item label="Tổng đã nhập">
                  {Number(completionPreview?.order?.actual_received_quantity ?? 0).toLocaleString()}
                </Descriptions.Item>
                <Descriptions.Item label="Trạng thái">
                  <Tag color={getProductionOrderStatusMeta(completeTargetOrder.status).color}>
                    {getProductionOrderStatusMeta(completeTargetOrder.status).label}
                  </Tag>
                </Descriptions.Item>
              </Descriptions>

              {completionPreview?.block_reasons?.length > 0 && (
                <Alert
                  type="error"
                  showIcon
                  message="Chưa đủ điều kiện hoàn tất lệnh sản xuất"
                  description={
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {completionPreview.block_reasons.map((r: string, idx: number) => (
                        <li key={idx}>{r}</li>
                      ))}
                    </ul>
                  }
                />
              )}

              {completionPreview?.existing_completed_receipts?.length > 0 && (
                <Alert
                  type={completionPreview?.is_reconciliation_ambiguous ? 'info' : 'warning'}
                  showIcon
                  message={
                    completionPreview?.is_reconciliation_ambiguous
                      ? 'Có nhiều phiếu nhập thành phẩm — vui lòng chọn phiếu đối chiếu'
                      : 'Đã có phiếu nhập thành phẩm đã xác nhận (Q8)'
                  }
                  description={
                    completionPreview?.is_reconciliation_ambiguous
                      ? `Tổng các phiếu khả dụng (${Number(completionPreview?.existing_completed_receipts_total || 0).toLocaleString()}) chưa khớp tự động với số lượng còn lại của lệnh. Vui lòng chọn một hoặc nhiều phiếu nhập để đối chiếu.`
                      : 'Để tránh nhập tồn kho thành phẩm hai lần, vui lòng chọn một hoặc nhiều phiếu nhập đã có để đối chiếu thay vì nhập kho mới.'
                  }
                />
              )}

              {!completionPreview?.existing_completed_receipts?.length &&
                completionPreview?.requires_reconciliation && (
                  <Alert
                    type="error"
                    showIcon
                    message="Đã có giao dịch nhập kho cho lệnh này"
                    description="Lịch sử kho đã ghi nhận nhập thành phẩm cho mã lệnh này, hệ thống chặn nhập tồn lần hai."
                  />
                )}

              <Form form={completeForm} layout="vertical" onFinish={handleConfirmComplete}>
                {completionPreview?.existing_completed_receipts?.length > 0 && (
                  <Form.Item
                    name="receipt_ids"
                    label="Phiếu nhập thành phẩm đối chiếu"
                    rules={[{ required: true, message: 'Vui lòng chọn ít nhất một phiếu nhập để đối chiếu' }]}
                  >
                    <Select
                      mode="multiple"
                      placeholder="Chọn một hoặc nhiều phiếu nhập thành phẩm..."
                      onChange={(rIds: number[]) => {
                        const selectedSet = new Set((rIds || []).map(Number));
                        const totalQty = (completionPreview?.existing_completed_receipts || [])
                          .filter((r: any) => selectedSet.has(Number(r.id)))
                          .reduce((sum: number, r: any) => sum + Number(r.product_quantity || 0), 0);
                        completeForm.setFieldValue(
                          'received_quantity',
                          Math.round((totalQty + Number.EPSILON) * 100) / 100,
                        );
                      }}
                      options={(completionPreview?.existing_completed_receipts || []).map((r: any) => ({
                        value: r.id,
                        label: `${r.code} — SL: ${Number(r.product_quantity || 0).toLocaleString()} (${r.actual_receive_date || r.delivery_date || 'Đã nhập'})`,
                      }))}
                    />
                  </Form.Item>
                )}

                <Row gutter={12}>
                  <Col xs={24} sm={12}>
                    <Form.Item
                      name="received_quantity"
                      label="Lượng thực nhận thành phẩm"
                      rules={[{ required: !closeShortChecked, message: 'Vui lòng nhập lượng thực nhận > 0' }]}
                      extra={closeShortChecked ? 'Để 0 nếu không nhập thêm, chỉ chốt lệnh với số đã nhập' : undefined}
                    >
                      <InputNumber
                        min={closeShortChecked ? 0 : 0.01}
                        max={completionPreview?.requires_reconciliation ? undefined : completionPreview?.max_direct_receipt_quantity}
                        step={1}
                        style={{ width: '100%' }}
                        disabled={Boolean(completionPreview?.existing_completed_receipts?.length > 0)}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} sm={12}>
                    <Form.Item
                      name="warehouse_code"
                      label="Kho nhập thành phẩm"
                      rules={[{ required: true, message: 'Vui lòng chọn kho nhập' }]}
                    >
                      <Select
                        options={(warehouses.length > 0
                          ? warehouses
                          : [{ code: 'KHO_TP', name: 'Kho Thành Phẩm' }]
                        ).map((w: any) => ({
                          value: w.code,
                          label: `${w.code} — ${w.name}`,
                        }))}
                      />
                    </Form.Item>
                  </Col>
                </Row>

                {!completionPreview?.requires_reconciliation &&
                  (completionPreview?.can_close_short || completionPreview?.can_complete) &&
                  Number(completionPreview?.planned_remaining_quantity ?? 0) > 0 && (
                    <Form.Item name="close_short" valuePropName="checked" style={{ marginBottom: 8 }}>
                      <Checkbox>
                        Đóng lệnh thiếu (hoàn tất với số đã nhập/đạt QC, không chờ đủ kế hoạch)
                      </Checkbox>
                    </Form.Item>
                  )}
                {closeShortChecked && (
                  <Form.Item
                    name="close_short_reason"
                    label="Lý do đóng lệnh thiếu"
                    rules={[
                      { required: true, message: 'Vui lòng nhập lý do đóng lệnh thiếu' },
                      { min: 5, whitespace: true, message: 'Lý do tối thiểu 5 ký tự' },
                    ]}
                  >
                    <Input.TextArea rows={2} maxLength={500} placeholder="VD: Hết NPL, khách đồng ý giao thiếu" />
                  </Form.Item>
                )}

                <Form.Item name="note" label="Ghi chú hoàn tất">
                  <Input placeholder="VD: Nhập kho đủ số lượng đạt chuẩn QC" />
                </Form.Item>
              </Form>
            </Space>
          )}
        </Spin>
      </Modal>

      {/* Modal Huỷ Lệnh Sản Xuất */}
      <Modal
        title={
          cancelTargetOrder
            ? `Huỷ Lệnh Sản Xuất: ${cancelTargetOrder.code}`
            : 'Huỷ Lệnh Sản Xuất'
        }
        open={cancelModalOpen}
        onCancel={() => {
          if (!cancelSubmitting) setCancelModalOpen(false);
        }}
        onOk={() => cancelForm.submit()}
        confirmLoading={cancelSubmitting}
        okText="Xác nhận huỷ lệnh"
        okButtonProps={{ danger: true }}
        cancelText="Đóng"
        width={520}
        destroyOnClose
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="Lưu ý khi huỷ lệnh sản xuất"
            description="Lệnh sẽ chuyển sang trạng thái Đã huỷ. Nếu là lệnh sản xuất nội bộ chưa nhập thành phẩm, lượng NPL đã xuất chưa tiêu hao sẽ được hoàn về KHO_NPL."
          />

          {cancelError && (
            <Alert
              type="error"
              showIcon
              message="Không thể huỷ lệnh sản xuất"
              description={cancelError}
            />
          )}

          <Form
            form={cancelForm}
            layout="vertical"
            onFinish={handleConfirmCancel}
            initialValues={{ reason: '', return_materials: true }}
          >
            <Form.Item
              name="reason"
              label="Lý do huỷ lệnh"
              rules={[
                {
                  required: true,
                  whitespace: true,
                  message: 'Vui lòng nhập lý do huỷ lệnh sản xuất',
                },
              ]}
            >
              <Input.TextArea
                rows={3}
                placeholder="VD: Khách hàng huỷ đơn, thay đổi kế hoạch sản xuất..."
                maxLength={500}
              />
            </Form.Item>

            <Form.Item name="return_materials" valuePropName="checked">
              <Checkbox>Hoàn NPL chưa dùng về kho</Checkbox>
            </Form.Item>
          </Form>
        </Space>
      </Modal>
    </div>
  );
};

export default ProductionOrdersTab;
