import React, { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  AuditOutlined,
  BankOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  LockOutlined,
  PlusOutlined,
  ReloadOutlined,
  StarFilled,
  StarOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';

const { Text } = Typography;

interface Props {
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onChanged: () => void;
}

const CashAccountsAndAllocationTab: React.FC<Props> = ({
  canCreate,
  canUpdate,
  canDelete,
  onChanged,
}) => {
  const [loading, setLoading] = useState(false);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [defaults, setDefaults] = useState<any>({});
  const [unclassified, setUnclassified] = useState<any>({
    items: [],
    total: 0,
    summary: { total_count: 0, income_total: 0, expense_total: 0 },
  });
  const [allocationLogs, setAllocationLogs] = useState<any[]>([]);

  // Account Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<any>(null);
  const [formAccount] = Form.useForm();
  const accountTypeWatch = Form.useWatch('type', formAccount);

  // Allocation State
  const [selectedTxIds, setSelectedTxIds] = useState<React.Key[]>([]);
  const [targetAccountId, setTargetAccountId] = useState<number | undefined>(
    undefined,
  );
  const [allocationNote, setAllocationNote] = useState('');
  const [allocating, setAllocating] = useState(false);
  const [filterType, setFilterType] = useState<string>('ALL');
  const [filterSearch, setFilterSearch] = useState<string>('');

  // Defaults form
  const [formDefaults] = Form.useForm();

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [resAcc, resDef, resUnclass, resLogs] = await Promise.all([
        api.get('/finance/cash-accounts?includeInactive=true&includeSystem=true'),
        api.get('/finance/cash-accounts/defaults'),
        api.get(
          `/finance/cash-accounts/unclassified?type=${filterType}&search=${encodeURIComponent(filterSearch)}`,
        ),
        api.get('/finance/cash-accounts/allocation-logs?limit=30').catch(() => ({
          data: [],
        })),
      ]);
      const accList = Array.isArray(resAcc.data) ? resAcc.data : [];
      setAccounts(accList);
      const defData = resDef.data || {};
      setDefaults(defData);
      formDefaults.setFieldsValue(defData);
      setUnclassified(
        resUnclass.data || {
          items: [],
          total: 0,
          summary: { total_count: 0, income_total: 0, expense_total: 0 },
        },
      );
      setAllocationLogs(Array.isArray(resLogs.data) ? resLogs.data : []);
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Lỗi tải dữ liệu quỹ / tài khoản');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, [filterType, filterSearch]);

  const selectableActiveAccounts = accounts.filter(
    (a) => a.is_active && !a.is_system && a.type !== 'UNCLASSIFIED',
  );

  const openCreateModal = () => {
    setEditingAccount(null);
    formAccount.resetFields();
    formAccount.setFieldsValue({
      type: 'CASH',
      initial_balance: 0,
      is_active: true,
      is_default: false,
      sort_order: 100,
    });
    setModalOpen(true);
  };

  const openEditModal = (record: any) => {
    setEditingAccount(record);
    formAccount.resetFields();
    formAccount.setFieldsValue({
      code: record.code,
      name: record.name,
      type: record.type,
      bank_name: record.bank_name,
      account_number: '',
      account_holder: record.account_holder,
      initial_balance: Number(record.initial_balance || 0),
      is_active: record.is_active !== false,
      is_default: Boolean(record.is_default),
      sort_order: record.sort_order ?? 100,
      note: record.note,
    });
    setModalOpen(true);
  };

  const handleSaveAccount = async (values: any) => {
    try {
      const payload: any = { ...values };
      if (editingAccount) {
        delete payload.code;
        if (!payload.account_number || !String(payload.account_number).trim()) {
          delete payload.account_number;
        }
        await api.put(`/finance/cash-accounts/${editingAccount.id}`, payload);
        message.success('Đã cập nhật quỹ / tài khoản');
      } else {
        await api.post('/finance/cash-accounts', payload);
        message.success('Đã thêm quỹ / tài khoản mới');
      }
      setModalOpen(false);
      setEditingAccount(null);
      await fetchAll();
      onChanged();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Lỗi lưu quỹ / tài khoản');
    }
  };

  const handleSetDefault = async (id: number) => {
    try {
      await api.post(`/finance/cash-accounts/${id}/set-default`);
      message.success('Đã đặt tài khoản mặc định');
      await fetchAll();
      onChanged();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Không thể đặt mặc định');
    }
  };

  const handleDeleteAccount = async (id: number) => {
    try {
      await api.delete(`/finance/cash-accounts/${id}`);
      message.success('Đã xóa quỹ / tài khoản');
      await fetchAll();
      onChanged();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Không thể xóa tài khoản');
    }
  };

  const handleSaveDefaults = async (values: any) => {
    try {
      await api.put('/finance/cash-accounts/defaults', values);
      message.success('Đã lưu cấu hình tài khoản mặc định cho luồng tự động');
      await fetchAll();
      onChanged();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Lỗi lưu cấu hình mặc định');
    }
  };

  const handleAllocate = async () => {
    if (selectedTxIds.length === 0) {
      return message.warning('Vui lòng chọn ít nhất 1 giao dịch chưa phân loại');
    }
    if (!targetAccountId) {
      return message.warning('Vui lòng chọn tài khoản quỹ/ngân hàng đích');
    }
    setAllocating(true);
    try {
      const res = await api.post('/finance/cash-accounts/allocate', {
        transactionIds: selectedTxIds.map(Number),
        targetAccountId,
        note: allocationNote,
      });
      message.success(
        `Đã phân bổ ${res.data?.allocated_count || selectedTxIds.length} giao dịch và ghi nhật ký kiểm toán`,
      );
      setSelectedTxIds([]);
      setAllocationNote('');
      await fetchAll();
      onChanged();
    } catch (e: any) {
      message.error(e?.response?.data?.message || 'Lỗi phân bổ giao dịch');
    } finally {
      setAllocating(false);
    }
  };

  const accountColumns = [
    {
      title: 'Mã',
      dataIndex: 'code',
      width: 130,
      render: (code: string, r: any) => (
        <Space size={4}>
          <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{code}</span>
          {r.is_system && (
            <Tooltip title="Tài khoản hệ thống được bảo vệ">
              <LockOutlined style={{ color: '#fa8c16' }} />
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: 'Tên quỹ / tài khoản',
      dataIndex: 'name',
      render: (name: string, r: any) => (
        <Space size={6}>
          <b>{name}</b>
          {r.is_default && (
            <Tag color="gold" icon={<StarFilled />}>
              Mặc định
            </Tag>
          )}
        </Space>
      ),
    },
    {
      title: 'Loại',
      dataIndex: 'type',
      width: 120,
      render: (t: string) =>
        t === 'BANK' ? (
          <Tag color="blue">Ngân hàng</Tag>
        ) : t === 'UNCLASSIFIED' ? (
          <Tag color="orange">Chưa phân loại</Tag>
        ) : (
          <Tag color="green">Tiền mặt</Tag>
        ),
    },
    {
      title: 'Ngân hàng & Số TK (che bớt)',
      width: 240,
      render: (_: any, r: any) =>
        r.type === 'BANK' ? (
          <div>
            <div>{r.bank_name || '—'}</div>
            <div style={{ fontFamily: 'monospace', color: '#555', fontSize: 12 }}>
              {r.account_number_masked || 'Chưa nhập số TK'}
            </div>
          </div>
        ) : (
          <span style={{ color: '#bbb' }}>—</span>
        ),
    },
    {
      title: 'Số dư ban đầu',
      dataIndex: 'initial_balance',
      align: 'right' as const,
      width: 135,
      render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
    },
    {
      title: 'Trạng thái',
      dataIndex: 'is_active',
      align: 'center' as const,
      width: 120,
      render: (active: boolean) =>
        active ? (
          <Tag color="success">Hoạt động</Tag>
        ) : (
          <Tag color="default">Ngừng sử dụng</Tag>
        ),
    },
    {
      title: 'Thao tác',
      key: 'act',
      width: 150,
      align: 'center' as const,
      render: (_: any, r: any) => (
        <Space size={4}>
          {canUpdate && !r.is_system && r.is_active && !r.is_default && (
            <Tooltip title="Đặt làm mặc định">
              <Button
                size="small"
                icon={<StarOutlined style={{ color: '#faad14' }} />}
                onClick={() => handleSetDefault(r.id)}
              />
            </Tooltip>
          )}
          {canUpdate && (
            <Tooltip title="Chỉnh sửa">
              <Button
                size="small"
                icon={<EditOutlined />}
                onClick={() => openEditModal(r)}
              />
            </Tooltip>
          )}
          {canDelete && !r.is_system && (
            <Popconfirm
              title="Xóa tài khoản này?"
              onConfirm={() => handleDeleteAccount(r.id)}
            >
              <Button size="small" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const unclassifiedColumns = [
    {
      title: 'Mã phiếu',
      width: 100,
      render: (_: any, r: any) => (
        <span
          style={{
            fontFamily: 'monospace',
            fontWeight: 600,
            color: r.type === 'INCOME' ? '#389e0d' : '#cf1322',
          }}
        >
          #{r.type === 'INCOME' ? 'PT' : 'PC'}-{String(r.id).padStart(4, '0')}
        </span>
      ),
    },
    {
      title: 'Ngày',
      dataIndex: 'date',
      width: 105,
      render: (d: string) => dayjs(d).format('DD/MM/YYYY'),
    },
    {
      title: 'Loại',
      dataIndex: 'type',
      width: 85,
      render: (t: string) =>
        t === 'INCOME' ? <Tag color="green">Thu</Tag> : <Tag color="red">Chi</Tag>,
    },
    {
      title: 'Số tiền',
      dataIndex: 'amount',
      align: 'right' as const,
      width: 130,
      render: (v: number, r: any) => (
        <b style={{ color: r.type === 'INCOME' ? '#389e0d' : '#cf1322' }}>
          {Number(v || 0).toLocaleString()} ₫
        </b>
      ),
    },
    {
      title: 'Đối tác',
      dataIndex: 'partner_name',
      width: 150,
      ellipsis: true,
      render: (v: string) => v || '—',
    },
    {
      title: 'Tham chiếu',
      dataIndex: 'reference_code',
      width: 130,
      ellipsis: true,
      render: (v: string) => (v ? <Tag color="blue">{v}</Tag> : '—'),
    },
    {
      title: 'Diễn giải',
      dataIndex: 'description',
      ellipsis: true,
      render: (v: string) => v || '—',
    },
    {
      title: 'Hạch toán (S2)',
      dataIndex: 'is_accounting',
      width: 110,
      align: 'center' as const,
      render: (v: boolean) =>
        v ? <Tag color="purple">Đã HT</Tag> : <Tag>Chưa HT</Tag>,
    },
  ];

  const unclassifiedCount = unclassified.summary?.total_count || 0;

  return (
    <div style={{ padding: 8 }}>
      <Tabs
        defaultActiveKey="CATALOG"
        items={[
          {
            key: 'CATALOG',
            label: (
              <span>
                <BankOutlined /> Danh mục Quỹ / Tài khoản
              </span>
            ),
            children: (
              <>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 12,
                  }}
                >
                  <Text type="secondary">
                    Số tài khoản ngân hàng được che bớt khi hiển thị. Nhóm "Chưa
                    phân loại" do hệ thống quản lý cho dữ liệu lịch sử.
                  </Text>
                  <Space>
                    <Button
                      icon={<ReloadOutlined />}
                      onClick={fetchAll}
                      loading={loading}
                    >
                      Tải lại
                    </Button>
                    {canCreate && (
                      <Button
                        type="primary"
                        icon={<PlusOutlined />}
                        onClick={openCreateModal}
                      >
                        Thêm Quỹ / Tài khoản
                      </Button>
                    )}
                  </Space>
                </div>

                <Table
                  dataSource={accounts}
                  columns={accountColumns}
                  rowKey="id"
                  loading={loading}
                  size="small"
                  pagination={false}
                  style={{ marginBottom: 20 }}
                />

                <Card
                  size="small"
                  title="Cấu hình Tài khoản mặc định cho luồng tự động & POS"
                  style={{ background: '#fafafa' }}
                >
                  <Form
                    form={formDefaults}
                    layout="vertical"
                    onFinish={handleSaveDefaults}
                  >
                    <Row gutter={16}>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name="default_account_id"
                          label="Mặc định tự động (Vận chuyển, COGS, NPL...)"
                        >
                          <Select
                            disabled={!canUpdate}
                            placeholder="Chọn tài khoản mặc định..."
                            options={selectableActiveAccounts.map((a) => ({
                              value: a.id,
                              label: `${a.name}${a.account_number_masked ? ` (${a.account_number_masked})` : ''}`,
                            }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name="default_cash_account_id"
                          label="Mặc định Tiền mặt (POS)"
                        >
                          <Select
                            disabled={!canUpdate}
                            placeholder="Chọn quỹ tiền mặt..."
                            options={selectableActiveAccounts.map((a) => ({
                              value: a.id,
                              label: `${a.name}${a.account_number_masked ? ` (${a.account_number_masked})` : ''}`,
                            }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item
                          name="default_bank_account_id"
                          label="Mặc định Chuyển khoản (POS)"
                        >
                          <Select
                            disabled={!canUpdate}
                            placeholder="Chọn tài khoản ngân hàng..."
                            options={selectableActiveAccounts.map((a) => ({
                              value: a.id,
                              label: `${a.name}${a.account_number_masked ? ` (${a.account_number_masked})` : ''}`,
                            }))}
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                    {canUpdate && (
                      <Button type="primary" htmlType="submit" icon={<CheckCircleOutlined />}>
                        Lưu cấu hình mặc định
                      </Button>
                    )}
                  </Form>
                </Card>
              </>
            ),
          },
          {
            key: 'ALLOCATION',
            label: (
              <Space size={6}>
                <SwapOutlined />
                <span>Phân bổ giao dịch "Chưa phân loại"</span>
                {unclassifiedCount > 0 && (
                  <Badge count={unclassifiedCount} style={{ backgroundColor: '#fa8c16' }} />
                )}
              </Space>
            ),
            children: (
              <>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="Quy tắc bất biến S2 khi phân bổ giao dịch lịch sử"
                  description="Thao tác phân bổ chỉ cập nhật trường Quỹ / Tài khoản đích và ghi nhật ký kiểm toán (audit), không thay đổi số tiền, ngày hay trạng thái hạch toán của chứng từ."
                />

                <Card size="small" style={{ marginBottom: 12, background: '#fafafa' }}>
                  <Row gutter={[12, 12]} align="middle">
                    <Col xs={24} md={8}>
                      <Space wrap>
                        <Select
                          value={filterType}
                          onChange={setFilterType}
                          style={{ width: 130 }}
                          options={[
                            { value: 'ALL', label: 'Tất cả loại' },
                            { value: 'INCOME', label: 'Phiếu Thu' },
                            { value: 'EXPENSE', label: 'Phiếu Chi' },
                          ]}
                        />
                        <Input.Search
                          allowClear
                          placeholder="Tìm diễn giải, đối tác, mã..."
                          value={filterSearch}
                          onChange={(e) => setFilterSearch(e.target.value)}
                          style={{ width: 210 }}
                        />
                      </Space>
                    </Col>

                    <Col xs={24} md={16}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'flex-end',
                          gap: 8,
                          flexWrap: 'wrap',
                        }}
                      >
                        <Select
                          placeholder="Chọn tài khoản đích..."
                          style={{ minWidth: 240 }}
                          value={targetAccountId}
                          onChange={setTargetAccountId}
                          disabled={!canUpdate}
                          options={selectableActiveAccounts.map((a) => ({
                            value: a.id,
                            label: `${a.name}${a.account_number_masked ? ` (${a.account_number_masked})` : ''}`,
                          }))}
                        />
                        <Input
                          placeholder="Ghi chú kiểm toán (tùy chọn)..."
                          style={{ width: 220 }}
                          value={allocationNote}
                          onChange={(e) => setAllocationNote(e.target.value)}
                          disabled={!canUpdate}
                        />
                        {canUpdate && (
                          <Button
                            type="primary"
                            icon={<SwapOutlined />}
                            loading={allocating}
                            disabled={selectedTxIds.length === 0 || !targetAccountId}
                            onClick={handleAllocate}
                          >
                            Phân bổ ({selectedTxIds.length})
                          </Button>
                        )}
                      </div>
                    </Col>
                  </Row>
                </Card>

                <Table
                  dataSource={unclassified.items || []}
                  columns={unclassifiedColumns}
                  rowKey="id"
                  loading={loading}
                  size="small"
                  rowSelection={
                    canUpdate
                      ? {
                          selectedRowKeys: selectedTxIds,
                          onChange: (keys) => setSelectedTxIds(keys),
                        }
                      : undefined
                  }
                  pagination={{ pageSize: 15, showSizeChanger: true }}
                  locale={{
                    emptyText: 'Không có giao dịch nào đang ở nhóm "Chưa phân loại"',
                  }}
                />

                <Divider orientation="left">
                  <Space>
                    <AuditOutlined />
                    <span>Nhật ký phân bổ tài khoản (Audit)</span>
                  </Space>
                </Divider>
                <Table
                  dataSource={allocationLogs}
                  rowKey="id"
                  size="small"
                  pagination={{ pageSize: 8 }}
                  columns={[
                    {
                      title: 'Thời gian',
                      dataIndex: 'timestamp',
                      width: 155,
                      render: (t: string) => dayjs(t).format('DD/MM/YYYY HH:mm:ss'),
                    },
                    {
                      title: 'Người thực hiện',
                      width: 150,
                      render: (_: any, r: any) => r.full_name || r.username || 'System',
                    },
                    {
                      title: 'Số GD',
                      width: 80,
                      align: 'center' as const,
                      render: (_: any, r: any) => (
                        <Tag color="blue">{r.details?.count ?? '—'}</Tag>
                      ),
                    },
                    {
                      title: 'Chi tiết kiểm toán',
                      dataIndex: 'description',
                    },
                  ]}
                  locale={{ emptyText: 'Chưa có lịch sử phân bổ' }}
                />
              </>
            ),
          },
        ]}
      />

      <Modal
        title={editingAccount ? `Cập nhật Quỹ / Tài khoản (${editingAccount.code})` : 'Thêm Quỹ / Tài khoản mới'}
        open={modalOpen}
        onCancel={() => {
          setModalOpen(false);
          setEditingAccount(null);
        }}
        footer={null}
      >
        <Form form={formAccount} layout="vertical" onFinish={handleSaveAccount}>
          <Row gutter={12}>
            <Col span={10}>
              <Form.Item
                name="code"
                label="Mã tài khoản"
                rules={[{ required: true, message: 'Nhập mã tài khoản' }]}
              >
                <Input
                  placeholder="VD: BANK_VCB_01"
                  disabled={Boolean(editingAccount)}
                  style={{ textTransform: 'uppercase' }}
                />
              </Form.Item>
            </Col>
            <Col span={14}>
              <Form.Item
                name="type"
                label="Loại"
                rules={[{ required: true }]}
              >
                <Radio.Group
                  buttonStyle="solid"
                  disabled={Boolean(editingAccount?.is_system)}
                >
                  <Radio.Button value="CASH">Tiền mặt</Radio.Button>
                  <Radio.Button value="BANK">Ngân hàng</Radio.Button>
                </Radio.Group>
              </Form.Item>
            </Col>
          </Row>

          <Form.Item
            name="name"
            label="Tên hiển thị"
            rules={[{ required: true, message: 'Nhập tên quỹ/tài khoản' }]}
          >
            <Input placeholder="VD: Vietcombank Chi nhánh HCM" />
          </Form.Item>

          {accountTypeWatch === 'BANK' && (
            <>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="bank_name" label="Ngân hàng">
                    <Input placeholder="VD: Vietcombank, ACB..." />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="account_number"
                    label={
                      editingAccount?.account_number_masked
                        ? `Số TK (đang lưu: ${editingAccount.account_number_masked})`
                        : 'Số tài khoản'
                    }
                  >
                    <Input
                      placeholder={
                        editingAccount?.account_number_masked
                          ? 'Để trống nếu giữ nguyên số cũ'
                          : 'Nhập số tài khoản...'
                      }
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="account_holder" label="Chủ tài khoản">
                <Input placeholder="Tên chủ tài khoản" />
              </Form.Item>
            </>
          )}

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="initial_balance" label="Số dư ban đầu (₫)">
                <InputNumber
                  style={{ width: '100%' }}
                  formatter={(v: any) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="is_active" label="Hoạt động" valuePropName="checked">
                <Switch disabled={Boolean(editingAccount?.is_system)} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="is_default" label="Mặc định" valuePropName="checked">
                <Switch disabled={Boolean(editingAccount?.is_system)} />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="note" label="Ghi chú">
            <Input.TextArea rows={2} />
          </Form.Item>

          <Button type="primary" htmlType="submit" block size="large">
            {editingAccount ? 'Lưu thay đổi' : 'Tạo Quỹ / Tài khoản'}
          </Button>
        </Form>
      </Modal>
    </div>
  );
};

export default CashAccountsAndAllocationTab;
