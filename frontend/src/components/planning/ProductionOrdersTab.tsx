import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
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
  Statistic,
  Steps,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  EyeOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import {
  canStartProductionOrder,
  getProductionOrderCreateValidationError,
  getProductionOrderStatusMeta,
  getWorkOrderStatusMeta,
  summarizeWorkOrderSteps,
} from '../../utils/productionOrderHelpers';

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

  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [internalModalOpen, setInternalModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null);
  const [detailOrder, setDetailOrder] = useState<any>(null);
  const [detailOpen, setDetailOpen] = useState(false);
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
        code: prefillData?.code || `LSX-${dayjs().format('YYMMDD-HHmm')}`,
        product_id: prefillData?.product_id ?? undefined,
        quantity: prefillData?.quantity ?? 1,
        pfo_id: prefillData?.pfo_id ?? undefined,
        so_code: prefillData?.so_code || '',
        assigned_supplier_id: prefillData?.assigned_supplier_id ?? undefined,
        dateRange: [dayjs(), dayjs().add(7, 'day')],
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
    const startDate = values.dateRange?.[0]?.format('YYYY-MM-DD') || dayjs().format('YYYY-MM-DD');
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

  const handleOpenDetail = async (order: any) => {
    setDetailOrder(order);
    setDetailOpen(true);
    try {
      const res = await api.get(`/production/orders/${order.id}`);
      if (res.data) setDetailOrder(res.data);
    } catch {
      // Fallback to list row data
    }
  };

  const handleUpdateStep = async (stepId: number, currentStatus: string) => {
    const nextStatus = currentStatus === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED';
    try {
      await api.put(`/production/steps/${stepId}/status`, { status: nextStatus });
      message.success('Đã cập nhật trạng thái công đoạn');
      if (detailOrder?.id) {
        const res = await api.get(`/production/orders/${detailOrder.id}`);
        setDetailOrder(res.data);
      }
      onRefresh();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Cập nhật công đoạn thất bại');
    }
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
      render: (s: string) => {
        const meta = getProductionOrderStatusMeta(s);
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 190,
      render: (_: any, r: any) => (
        <Space>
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
            <Col span={12}>
              <Form.Item name="code" label="Mã Lệnh SX (để trống để tự sinh)">
                <Input placeholder="VD: LSX-20261203-01" />
              </Form.Item>
            </Col>
            <Col span={12}>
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
            <Col span={12}>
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
            <Col span={12}>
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

      {/* Drawer Chi tiết Lệnh SX & Công đoạn WorkOrder */}
      <Drawer
        title={
          detailOrder
            ? `Chi tiết Lệnh SX: ${detailOrder.code} (ProductionOrder #${detailOrder.id})`
            : 'Chi tiết Lệnh SX'
        }
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        width={isMobile ? '100%' : 720}
      >
        {detailOrder && (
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
              <Descriptions.Item label="Số lượng">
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
                <Tag color={getProductionOrderStatusMeta(detailOrder.status).color}>
                  {getProductionOrderStatusMeta(detailOrder.status).label}
                </Tag>
              </Descriptions.Item>
            </Descriptions>

            <Card size="small" title="Công đoạn sản xuất (WorkOrder)">
              {!detailOrder.work_orders || detailOrder.work_orders.length === 0 ? (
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
        )}
      </Drawer>
    </div>
  );
};

export default ProductionOrdersTab;
