import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  LockOutlined,
  PlusOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import {
  WAREHOUSE_TYPE_OPTIONS,
  getWarehouseTypeMeta,
} from '../../utils/openingStockHelpers';

const { Title, Text } = Typography;

interface WarehouseRecord {
  id: number;
  code: string;
  name: string;
  type: string;
  allowed_types: ('PRODUCT' | 'MATERIAL')[];
  color: string | null;
  is_system: boolean;
  is_active: boolean;
  sort_order: number;
  note: string | null;
  updated_at?: string;
}

const COLOR_OPTIONS = [
  { value: 'green', label: 'Xanh lá' },
  { value: 'blue', label: 'Xanh dương' },
  { value: 'orange', label: 'Cam' },
  { value: 'red', label: 'Đỏ' },
  { value: 'purple', label: 'Tím' },
  { value: 'cyan', label: 'Xanh ngọc' },
  { value: 'geekblue', label: 'Chàm' },
  { value: 'gray', label: 'Xám' },
];

const WarehousesPage: React.FC = () => {
  const { canCreate, canUpdate, canDelete } = usePermission('INVENTORY');
  const [loading, setLoading] = useState(false);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<WarehouseRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const fetchWarehouses = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/inventory/warehouses');
      setWarehouses(Array.isArray(data) ? data : []);
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể tải danh mục kho');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWarehouses();
  }, []);

  const filteredWarehouses = useMemo(() => {
    return warehouses.filter((w) => {
      if (statusFilter === 'ACTIVE' && !w.is_active) return false;
      if (statusFilter === 'INACTIVE' && w.is_active) return false;
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        return (
          w.code.toLowerCase().includes(q) ||
          w.name.toLowerCase().includes(q) ||
          (w.note || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [warehouses, searchText, statusFilter]);

  const openCreateModal = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({
      type: 'GENERAL',
      allowed_types: ['PRODUCT', 'MATERIAL'],
      color: 'geekblue',
      is_active: true,
      sort_order: 100,
    });
    setIsModalOpen(true);
  };

  const openEditModal = (wh: WarehouseRecord) => {
    setEditing(wh);
    form.setFieldsValue({
      code: wh.code,
      name: wh.name,
      type: wh.type,
      allowed_types: wh.allowed_types || ['PRODUCT', 'MATERIAL'],
      color: wh.color || 'geekblue',
      is_active: wh.is_active,
      sort_order: wh.sort_order ?? 100,
      note: wh.note || '',
    });
    setIsModalOpen(true);
  };

  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      if (editing) {
        const payload: any = {
          name: values.name,
          color: values.color,
          sort_order: values.sort_order,
          note: values.note,
        };
        if (!editing.is_system) {
          payload.type = values.type;
          payload.allowed_types = values.allowed_types;
          payload.is_active = values.is_active;
        }
        await api.patch(`/inventory/warehouses/${editing.id}`, payload);
        message.success(`Đã cập nhật kho ${editing.code}`);
      } else {
        await api.post('/inventory/warehouses', values);
        message.success('Đã tạo kho mới');
      }
      setIsModalOpen(false);
      fetchWarehouses();
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error(err?.response?.data?.message || 'Lỗi lưu thông tin kho');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (wh: WarehouseRecord) => {
    try {
      await api.patch(`/inventory/warehouses/${wh.id}`, {
        is_active: !wh.is_active,
      });
      message.success(
        !wh.is_active
          ? `Đã kích hoạt lại kho ${wh.code}`
          : `Đã ngừng sử dụng kho ${wh.code}`,
      );
      fetchWarehouses();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể đổi trạng thái kho');
    }
  };

  const handleDelete = async (wh: WarehouseRecord) => {
    try {
      await api.delete(`/inventory/warehouses/${wh.id}`);
      message.success(`Đã xóa kho ${wh.code}`);
      fetchWarehouses();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể xóa kho');
    }
  };

  return (
    <div>
      <Card
        title={
          <Space>
            <Title level={4} style={{ margin: 0 }}>
              Danh mục kho
            </Title>
            <Tag color="blue">{warehouses.length} kho</Tag>
          </Space>
        }
        extra={
          <Space wrap>
            <Link to="/inventory">
              <Button icon={<ArrowLeftOutlined />}>Nhập xuất kho</Button>
            </Link>
            <Link to="/inventory/opening-stock">
              <Button>Phiếu tồn đầu kỳ</Button>
            </Link>
            <Input.Search
              placeholder="Tìm mã hoặc tên kho..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              style={{ width: 220 }}
              allowClear
            />
            <Select
              value={statusFilter}
              onChange={(val) => setStatusFilter(val)}
              style={{ width: 150 }}
              options={[
                { value: 'ALL', label: 'Tất cả trạng thái' },
                { value: 'ACTIVE', label: 'Đang hoạt động' },
                { value: 'INACTIVE', label: 'Ngừng sử dụng' },
              ]}
            />
            <Button icon={<ReloadOutlined />} onClick={fetchWarehouses}>
              Làm mới
            </Button>
            {canCreate && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreateModal}>
                Thêm kho
              </Button>
            )}
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="Kho hệ thống được bảo vệ (không đổi mã, không xóa, không vô hiệu hóa) để đảm bảo tự động hóa nhập/xuất ổn định. Các kho tùy chỉnh dùng cho thao tác thủ công và phiếu tồn đầu kỳ."
        />

        <Table
          loading={loading}
          dataSource={filteredWarehouses}
          rowKey="id"
          size="small"
          scroll={{ x: 1390 }}
          pagination={{ pageSize: 15 }}
          columns={[
            {
              title: 'Mã kho',
              dataIndex: 'code',
              width: 160,
              render: (code: string, r: WarehouseRecord) => (
                <Space size={4}>
                  <Tag color={r.color || 'geekblue'} style={{ fontWeight: 600 }}>
                    {code}
                  </Tag>
                  {r.is_system && (
                    <Tooltip title="Kho hệ thống được bảo vệ">
                      <LockOutlined style={{ color: '#faad14' }} />
                    </Tooltip>
                  )}
                </Space>
              ),
            },
            {
              title: 'Tên kho',
              dataIndex: 'name',
              width: 200,
              render: (name: string) => <b>{name}</b>,
            },
            {
              title: 'Loại kho',
              dataIndex: 'type',
              width: 170,
              render: (type: string) => {
                const meta = getWarehouseTypeMeta(type);
                return <Tag color={meta.color}>{meta.label}</Tag>;
              },
            },
            {
              title: 'Loại hàng cho phép',
              dataIndex: 'allowed_types',
              width: 170,
              render: (types: string[]) => (
                <Space size={4}>
                  {(types || []).includes('PRODUCT') && <Tag color="blue">Sản phẩm</Tag>}
                  {(types || []).includes('MATERIAL') && <Tag color="cyan">Nguyên liệu</Tag>}
                </Space>
              ),
            },
            {
              title: 'Phân loại',
              dataIndex: 'is_system',
              width: 110,
              render: (isSystem: boolean) =>
                isSystem ? <Tag color="gold">Hệ thống</Tag> : <Tag>Tùy chỉnh</Tag>,
            },
            {
              title: 'Trạng thái',
              dataIndex: 'is_active',
              width: 130,
              render: (active: boolean) =>
                active ? (
                  <Tag icon={<CheckCircleOutlined />} color="success">
                    Hoạt động
                  </Tag>
                ) : (
                  <Tag icon={<StopOutlined />} color="default">
                    Ngừng dùng
                  </Tag>
                ),
            },
            {
              title: 'Ghi chú',
              dataIndex: 'note',
              width: 240,
              render: (note: string | null) =>
                note ? <Text type="secondary">{note}</Text> : '-',
            },
            {
              title: 'Thao tác',
              key: 'actions',
              width: 210,
              render: (_: any, r: WarehouseRecord) => (
                <Space>
                  {canUpdate && (
                    <Button
                      size="small"
                      icon={<EditOutlined />}
                      onClick={() => openEditModal(r)}
                    >
                      Sửa
                    </Button>
                  )}
                  {canUpdate && (
                    <Tooltip
                      title={
                        r.is_system
                          ? 'Kho hệ thống không thể ngừng sử dụng'
                          : r.is_active
                          ? 'Ngừng sử dụng kho này'
                          : 'Kích hoạt lại kho này'
                      }
                    >
                      <Popconfirm
                        title={
                          r.is_active
                            ? `Ngừng sử dụng kho ${r.code}? (Dữ liệu lịch sử vẫn được giữ)`
                            : `Kích hoạt lại kho ${r.code}?`
                        }
                        onConfirm={() => handleToggleActive(r)}
                        disabled={r.is_system}
                      >
                        <Button
                          size="small"
                          disabled={r.is_system}
                          danger={r.is_active && !r.is_system}
                        >
                          {r.is_active ? 'Ngừng' : 'Mở lại'}
                        </Button>
                      </Popconfirm>
                    </Tooltip>
                  )}
                  {canDelete && (
                    <Tooltip
                      title={
                        r.is_system
                          ? 'Kho hệ thống được bảo vệ, không thể xóa'
                          : 'Xóa kho chưa phát sinh giao dịch'
                      }
                    >
                      <Popconfirm
                        title={`Xóa kho ${r.code}?`}
                        onConfirm={() => handleDelete(r)}
                        disabled={r.is_system}
                      >
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          disabled={r.is_system}
                        />
                      </Popconfirm>
                    </Tooltip>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={editing ? `Cập nhật kho: ${editing.code}` : 'Thêm kho mới'}
        open={isModalOpen}
        onCancel={() => setIsModalOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText={editing ? 'Lưu thay đổi' : 'Tạo kho'}
      >
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col xs={24} sm={12}>
              <Form.Item
                name="code"
                label="Mã kho"
                rules={[
                  { required: true, message: 'Nhập mã kho' },
                  {
                    pattern: /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/,
                    message: '2-64 ký tự chữ/số, _, -',
                  },
                ]}
              >
                <Input
                  placeholder="VD: KHO_PHU_01"
                  disabled={Boolean(editing)}
                  style={{ textTransform: 'uppercase' }}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item
                name="type"
                label="Loại kho"
                rules={[{ required: true }]}
              >
                <Select
                  disabled={Boolean(editing?.is_system)}
                  options={WAREHOUSE_TYPE_OPTIONS.map((o) => ({
                    value: o.value,
                    label: o.label,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item
            name="name"
            label="Tên kho"
            rules={[{ required: true, message: 'Nhập tên kho' }]}
          >
            <Input placeholder="VD: Kho phụ kiện tầng 2" />
          </Form.Item>

          <Row gutter={16}>
            <Col xs={24} sm={14}>
              <Form.Item
                name="allowed_types"
                label="Loại hàng cho phép"
                rules={[{ required: true, message: 'Chọn ít nhất 1 loại hàng' }]}
              >
                <Checkbox.Group
                  disabled={Boolean(editing?.is_system)}
                  options={[
                    { label: 'Sản phẩm (SP)', value: 'PRODUCT' },
                    { label: 'Nguyên phụ liệu (NPL)', value: 'MATERIAL' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={10}>
              <Form.Item name="color" label="Màu hiển thị">
                <Select options={COLOR_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col xs={24} sm={12}>
              <Form.Item name="sort_order" label="Thứ tự hiển thị">
                <InputNumber style={{ width: '100%' }} min={1} max={9999} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item
                name="is_active"
                label="Trạng thái hoạt động"
                valuePropName="checked"
              >
                <Switch
                  disabled={Boolean(editing?.is_system)}
                  checkedChildren="Hoạt động"
                  unCheckedChildren="Ngừng dùng"
                />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="note" label="Ghi chú">
            <Input.TextArea rows={2} placeholder="Mô tả vị trí hoặc mục đích sử dụng kho..." />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default WarehousesPage;
