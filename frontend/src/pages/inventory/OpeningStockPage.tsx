import { vnCalendarDay, formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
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
  DownloadOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  UploadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import { INVENTORY_CSV_MAX_BYTES, INVENTORY_CSV_SIZE_ERROR } from '../../utils/inventoryCsvLimits';
import {
  buildOpeningStockCsvTemplate,
  computeClientVoucherTotals,
  parseOpeningStockCsv,
  resolveOpeningStockCsvItems,
} from '../../utils/openingStockHelpers';

const { Title, Text } = Typography;

interface GridLine {
  key: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id?: number;
  quantity: number;
  unit_cost: number;
  note?: string;
}

const OpeningStockPage: React.FC = () => {
  const { canCreate, canUpdate, canDelete, canViewCost } = usePermission('INVENTORY');
  const [loading, setLoading] = useState(false);
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [vouchersTruncated, setVouchersTruncated] = useState(false);
  const [vouchersLimit, setVouchersLimit] = useState(500);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [warehouseFilter, setWarehouseFilter] = useState<string>('ALL');

  // Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [gridLines, setGridLines] = useState<GridLine[]>([]);
  const [draftPreview, setDraftPreview] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [editorForm] = Form.useForm();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reconciliation & Post modal state
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [reconcileData, setReconcileData] = useState<any>(null);
  const [reconcileLoading, setReconcileLoading] = useState(false);
  const [posting, setPosting] = useState(false);

  // Lọc kho/trạng thái ở máy chủ TRƯỚC khi giới hạn 500 phiếu (không lọc sau trên trình duyệt).
  const voucherFetchSeq = useRef(0);
  const fetchVouchers = async (status = statusFilter, warehouse = warehouseFilter) => {
    const seq = ++voucherFetchSeq.current;
    const params: Record<string, string> = { type: 'OPENING', limit_mode: '1' };
    if (status !== 'ALL') params.status = status;
    if (warehouse !== 'ALL') params.warehouse_code = warehouse;
    try {
      const vRes = await api.get('/inventory/vouchers', { params });
      if (seq !== voucherFetchSeq.current) return;
      const vBody = vRes.data;
      setVouchers(Array.isArray(vBody) ? vBody : Array.isArray(vBody?.items) ? vBody.items : []);
      setVouchersTruncated(!Array.isArray(vBody) && vBody?.truncated === true);
      setVouchersLimit(Number(vBody?.limit) || 500);
    } catch (err: any) {
      if (seq !== voucherFetchSeq.current) return;
      setVouchers([]);
      setVouchersTruncated(false);
      throw err;
    }
  };

  const fetchAll = async () => {
    setLoading(true);
    try {
      await fetchVouchers();
      const [wRes, pRes, mRes] = await Promise.all([
        api.get('/lookups/warehouses?includeInactive=true').catch(() => ({ data: [] })),
        api.get('/lookups/products').catch(() => ({ data: [] })),
        api.get('/lookups/materials').catch(() => ({ data: [] })),
      ]);
      setWarehouses(Array.isArray(wRes.data) ? wRes.data : []);
      setProducts(Array.isArray(pRes.data) ? pRes.data : []);
      setMaterials(Array.isArray(mRes.data) ? mRes.data : []);
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi tải dữ liệu tồn đầu kỳ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  const filtersMounted = useRef(false);
  useEffect(() => {
    if (!filtersMounted.current) {
      filtersMounted.current = true;
      return;
    }
    setLoading(true);
    fetchVouchers(statusFilter, warehouseFilter)
      .catch((err: any) => message.error(err?.response?.data?.message || 'Lỗi tải danh sách phiếu'))
      .finally(() => setLoading(false));
  }, [statusFilter, warehouseFilter]);

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.is_active !== false),
    [warehouses],
  );

  const filteredVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
      if (warehouseFilter !== 'ALL' && v.warehouse_code !== warehouseFilter) return false;
      return true;
    });
  }, [vouchers, statusFilter, warehouseFilter]);

  const clientTotals = useMemo(() => computeClientVoucherTotals(gridLines), [gridLines]);

  const openCreateModal = () => {
    setEditingVoucher(null);
    setDraftPreview(null);
    setCsvErrors([]);
    editorForm.resetFields();
    editorForm.setFieldsValue({
      warehouse_code: activeWarehouses[0]?.code || 'KHO_TP',
      effective_date: vnCalendarDay(),
      code: '',
      import_batch_key: '',
      note: '',
    });
    setGridLines([
      {
        key: `line_${Date.now()}`,
        item_type: 'PRODUCT',
        item_id: undefined,
        quantity: 1,
        unit_cost: 0,
        note: '',
      },
    ]);
    setEditorOpen(true);
  };

  const openEditModal = (voucher: any) => {
    setEditingVoucher(voucher);
    setDraftPreview(null);
    setCsvErrors([]);
    editorForm.setFieldsValue({
      code: voucher.code,
      warehouse_code: voucher.warehouse_code,
      effective_date: voucher.effective_date ? dayjs(voucher.effective_date) : vnCalendarDay(),
      import_batch_key: voucher.import_batch_key || '',
      note: voucher.note || '',
    });
    setGridLines(
      (voucher.items || []).map((item: any, idx: number) => ({
        key: `line_${item.id || idx}_${Date.now()}`,
        item_type: item.item_type,
        item_id: item.item_id,
        quantity: Number(item.quantity || 0),
        unit_cost: Number(item.unit_cost || 0),
        note: item.note || '',
      })),
    );
    setEditorOpen(true);
  };

  const addGridRow = () => {
    setGridLines((prev) => [
      ...prev,
      {
        key: `line_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        item_type: 'PRODUCT',
        item_id: undefined,
        quantity: 1,
        unit_cost: 0,
        note: '',
      },
    ]);
  };

  const updateGridRow = (key: string, patch: Partial<GridLine>) => {
    setDraftPreview(null);
    setGridLines((prev) =>
      prev.map((row) => {
        if (row.key !== key) return row;
        const next = { ...row, ...patch };
        if (patch.item_type && patch.item_type !== row.item_type) {
          next.item_id = undefined;
        }
        return next;
      }),
    );
  };

  const removeGridRow = (key: string) => {
    setDraftPreview(null);
    setGridLines((prev) => prev.filter((row) => row.key !== key));
  };

  const handleDownloadCsvTemplate = () => {
    const csv = buildOpeningStockCsvTemplate(products[0]?.sku, materials[0]?.code);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mau-ton-dau-ky.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > INVENTORY_CSV_MAX_BYTES) {
      message.error(INVENTORY_CSV_SIZE_ERROR);
      return;
    }

    setCsvImporting(true);
    try {
      const text = await file.text();
      let parsed: ReturnType<typeof parseOpeningStockCsv>;
      try {
        parsed = parseOpeningStockCsv(text);
      } catch (error) {
        message.error(error instanceof Error ? error.message : 'Không thể phân tích tệp CSV.');
        return;
      }
      if (parsed.length === 0) {
        message.warning('File CSV trống hoặc không có dòng dữ liệu');
        return;
      }

      const resolved = await resolveOpeningStockCsvItems({
        rows: parsed,
        products,
        materials,
        lookupByQuery: async (itemType, query) => {
          const res =
            itemType === 'PRODUCT'
              ? await api.get('/lookups/products', { params: { q: query, limit: 50 } })
              : await api.get('/lookups/materials', { params: { q: query, limit: 50 } });
          return Array.isArray(res.data) ? res.data : [];
        },
      });

      if (resolved.discoveredProducts.length > 0) {
        setProducts((prev) => {
          const existingIds = new Set(prev.map((p) => Number(p.id)));
          const additions = resolved.discoveredProducts.filter(
            (p) => !existingIds.has(Number(p.id)),
          );
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
      if (resolved.discoveredMaterials.length > 0) {
        setMaterials((prev) => {
          const existingIds = new Set(prev.map((m) => Number(m.id)));
          const additions = resolved.discoveredMaterials.filter(
            (m) => !existingIds.has(Number(m.id)),
          );
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }

      const imported: GridLine[] = resolved.imported.map((line) => ({
        key: `csv_${line.lineNumber}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        item_type: line.item_type,
        item_id: line.item_id,
        quantity: line.quantity,
        unit_cost: line.unit_cost,
        note: line.note,
      }));

      setCsvErrors(resolved.errors);
      if (imported.length > 0) {
        setGridLines(imported);
        setDraftPreview(null);
        message.success(`Đã nạp ${imported.length} dòng từ CSV`);
      } else {
        message.error('Không có dòng hợp lệ nào được nạp từ CSV');
      }
    } finally {
      setCsvImporting(false);
    }
  };

  const handlePreviewDraftInModal = async () => {
    try {
      const values = await editorForm.validateFields(['warehouse_code']);
      const validRows = gridLines.filter((l) => l.item_id);
      if (validRows.length === 0) {
        message.warning('Vui lòng chọn ít nhất 1 mã hàng trước khi xem trước đối chiếu');
        return;
      }
      setPreviewLoading(true);
      const { data } = await api.post('/inventory/vouchers/preview', {
        warehouse_code: values.warehouse_code,
        items: validRows.map((l) => ({
          item_type: l.item_type,
          item_id: l.item_id,
          quantity: l.quantity,
          ...(canViewCost ? { unit_cost: l.unit_cost } : {}),
          note: l.note,
        })),
      });
      setDraftPreview(data);
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error(err?.response?.data?.message || 'Không thể xem trước đối chiếu');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSaveDraft = async () => {
    try {
      const values = await editorForm.validateFields();
      const validRows = gridLines.filter((l) => l.item_id);
      if (validRows.length === 0) {
        message.warning('Vui lòng chọn ít nhất 1 dòng hàng hóa');
        return;
      }

      setSaving(true);
      const payload = {
        code: values.code ? values.code.trim() : undefined,
        voucher_type: 'OPENING',
        warehouse_code: values.warehouse_code,
        effective_date: values.effective_date
          ? values.effective_date.format('YYYY-MM-DD')
          : vnCalendarDay().format('YYYY-MM-DD'),
        import_batch_key: values.import_batch_key ? values.import_batch_key.trim() : null,
        note: values.note ? values.note.trim() : null,
        items: validRows.map((l) => ({
          item_type: l.item_type,
          item_id: l.item_id,
          quantity: Number(l.quantity || 0),
          ...(canViewCost ? { unit_cost: Number(l.unit_cost || 0) } : {}),
          note: l.note || null,
        })),
      };

      if (editingVoucher) {
        await api.patch(`/inventory/vouchers/${editingVoucher.id}`, payload);
        message.success(`Đã cập nhật phiếu nháp ${editingVoucher.code}`);
      } else {
        await api.post('/inventory/vouchers', payload);
        message.success('Đã lưu phiếu nháp tồn đầu kỳ');
      }
      setEditorOpen(false);
      fetchAll();
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error(err?.response?.data?.message || 'Lỗi lưu phiếu tồn đầu kỳ');
    } finally {
      setSaving(false);
    }
  };

  const openReconcileModal = async (voucherId: number) => {
    setReconcileOpen(true);
    setReconcileLoading(true);
    try {
      const { data } = await api.get(`/inventory/vouchers/${voucherId}/preview`);
      setReconcileData(data);
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể tải đối chiếu phiếu');
      setReconcileOpen(false);
    } finally {
      setReconcileLoading(false);
    }
  };

  const handlePostVoucher = async (voucherId: number) => {
    setPosting(true);
    try {
      const { data } = await api.post(`/inventory/vouchers/${voucherId}/post`);
      message.success(data?.message || 'Đã chốt tồn đầu kỳ thành công');
      setReconcileData({
        voucher: data.voucher,
        reconciliation: data.reconciliation,
      });
      fetchAll();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Chốt phiếu thất bại');
    } finally {
      setPosting(false);
    }
  };

  const handleDeleteDraft = async (voucherId: number) => {
    try {
      await api.delete(`/inventory/vouchers/${voucherId}`);
      message.success('Đã xóa phiếu nháp');
      fetchAll();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Không thể xóa phiếu');
    }
  };

  const getWarehouseName = (code: string) =>
    warehouses.find((w) => w.code === code)?.name || code;

  return (
    <div>
      <Card
        title={
          <Space>
            <Title level={4} style={{ margin: 0 }}>
              Phiếu tồn đầu kỳ
            </Title>
            <Tag color="purple">INV-004</Tag>
          </Space>
        }
        extra={
          <Space wrap>
            <Link to="/inventory">
              <Button icon={<ArrowLeftOutlined />}>Nhập xuất kho</Button>
            </Link>
            <Link to="/inventory/warehouses">
              <Button>Danh mục kho</Button>
            </Link>
            <Select
              value={warehouseFilter}
              onChange={setWarehouseFilter}
              style={{ width: 180 }}
              options={[
                { value: 'ALL', label: 'Tất cả kho' },
                ...warehouses.map((w) => ({
                  value: w.code,
                  label: `${w.code} - ${w.name}`,
                })),
              ]}
            />
            <Select
              value={statusFilter}
              onChange={setStatusFilter}
              style={{ width: 150 }}
              options={[
                { value: 'ALL', label: 'Mọi trạng thái' },
                { value: 'DRAFT', label: 'Nháp (DRAFT)' },
                { value: 'POSTED', label: 'Đã chốt (POSTED)' },
              ]}
            />
            <Button icon={<ReloadOutlined />} onClick={fetchAll}>
              Làm mới
            </Button>
            {canCreate && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreateModal}>
                Lập phiếu tồn đầu kỳ
              </Button>
            )}
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="Quy tắc chốt tồn đầu kỳ (Q4): Chặn chốt nếu cặp (Kho, SKU/NPL) đã có StockHistory hoặc số dư tồn hiện hữu. Sau khi chốt, phiếu không thể sửa hoặc chốt lại; nếu sai sót hãy lập phiếu điều chỉnh có kiểm soát."
        />

        {vouchersTruncated && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message={`Danh sách chỉ hiện tối đa ${vouchersLimit} phiếu: phiếu nháp (cần xử lý) được xếp trước, sau đó đến các phiếu gần nhất. Phiếu cũ hơn không hiển thị ở đây.`}
          />
        )}

        <Table
          loading={loading}
          dataSource={filteredVouchers}
          rowKey="id"
          size="small"
          pagination={{ pageSize: 12 }}
          columns={[
            {
              title: 'Mã phiếu',
              dataIndex: 'code',
              width: 170,
              render: (code: string) => <b style={{ color: '#272F72' }}>{code}</b>,
            },
            {
              title: 'Kho',
              dataIndex: 'warehouse_code',
              width: 180,
              render: (code: string) => <Tag color="blue">{getWarehouseName(code)}</Tag>,
            },
            {
              title: 'Ngày hiệu lực',
              dataIndex: 'effective_date',
              width: 120,
              render: (d: string) => dayjs(d).format('DD/MM/YYYY'),
            },
            {
              title: 'Trạng thái',
              dataIndex: 'status',
              width: 130,
              render: (s: string) =>
                s === 'POSTED' ? (
                  <Tag icon={<CheckCircleOutlined />} color="success">
                    Đã chốt
                  </Tag>
                ) : (
                  <Tag color="processing">Nháp</Tag>
                ),
            },
            {
              title: 'Số dòng',
              width: 90,
              align: 'right' as const,
              render: (_: any, r: any) => (r.items || []).length,
            },
            {
              title: 'Tổng SL',
              width: 110,
              align: 'right' as const,
              render: (_: any, r: any) => {
                const total = (r.items || []).reduce(
                  (s: number, i: any) => s + Number(i.quantity || 0),
                  0,
                );
                return <b>{total.toLocaleString()}</b>;
              },
            },
            ...(canViewCost
              ? [
                  {
                    title: 'Tổng giá trị',
                    width: 140,
                    align: 'right' as const,
                    render: (_: any, r: any) => {
                      const total = (r.items || []).reduce(
                        (s: number, i: any) => s + Number(i.total_value || 0),
                        0,
                      );
                      return `${total.toLocaleString()} ₫`;
                    },
                  },
                ]
              : []),
            {
              title: 'Audit',
              width: 190,
              render: (_: any, r: any) =>
                r.status === 'POSTED' ? (
                  <div style={{ fontSize: 12 }}>
                    <div>Chốt: <b>{r.posted_by || '-'}</b></div>
                    <Text type="secondary">
                      {r.posted_at ? formatVnDateTime(r.posted_at, '-', 'DD/MM/YY HH:mm') : ''}
                    </Text>
                  </div>
                ) : (
                  <div style={{ fontSize: 12 }}>
                    <div>Tạo: {r.created_by || '-'}</div>
                    <Text type="secondary">
                      {r.created_at ? formatVnDateTime(r.created_at, '-', 'DD/MM/YY HH:mm') : ''}
                    </Text>
                  </div>
                ),
            },
            {
              title: 'Thao tác',
              key: 'actions',
              width: 240,
              render: (_: any, r: any) => (
                <Space>
                  <Button
                    size="small"
                    icon={<EyeOutlined />}
                    onClick={() => openReconcileModal(r.id)}
                  >
                    {r.status === 'DRAFT' ? 'Đối chiếu / Chốt' : 'Xem đối chiếu'}
                  </Button>
                  {canUpdate && r.status === 'DRAFT' && (
                    <Button
                      size="small"
                      icon={<EditOutlined />}
                      onClick={() => openEditModal(r)}
                    >
                      Sửa
                    </Button>
                  )}
                  {canDelete && r.status === 'DRAFT' && (
                    <Popconfirm
                      title={`Xóa phiếu nháp ${r.code}?`}
                      onConfirm={() => handleDeleteDraft(r.id)}
                    >
                      <Button size="small" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {/* MODAL LẬP / SỬA PHIẾU TỒN ĐẦU KỲ (NHẬP LƯỚI + CSV) */}
      <Modal
        title={
          editingVoucher
            ? `Sửa phiếu tồn đầu kỳ: ${editingVoucher.code}`
            : 'Lập phiếu tồn đầu kỳ (Nháp)'
        }
        open={editorOpen}
        onCancel={() => setEditorOpen(false)}
        width={1140}
        footer={[
          <Button key="cancel" onClick={() => setEditorOpen(false)}>
            Đóng
          </Button>,
          canCreate && (
            <Button
              key="preview"
              loading={previewLoading}
              icon={<EyeOutlined />}
              onClick={handlePreviewDraftInModal}
            >
              Xem trước đối chiếu
            </Button>
          ),
          <Button
            key="save"
            type="primary"
            loading={saving}
            onClick={handleSaveDraft}
          >
            {editingVoucher ? 'Cập nhật phiếu nháp' : 'Lưu phiếu nháp'}
          </Button>,
        ]}
      >
        <Form form={editorForm} layout="vertical">
          <Row gutter={12}>
            <Col xs={24} md={6}>
              <Form.Item
                name="warehouse_code"
                label="Kho áp dụng"
                rules={[{ required: true, message: 'Chọn kho' }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={activeWarehouses.map((w) => ({
                    value: w.code,
                    label: `${w.code} - ${w.name}`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={5}>
              <Form.Item
                name="effective_date"
                label="Ngày hiệu lực"
                rules={[{ required: true, message: 'Chọn ngày hiệu lực' }]}
              >
                <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={6}>
              <Form.Item name="code" label="Mã phiếu (để trống = tự sinh)">
                <Input
                  placeholder="TDK-YYYYMMDD-XXXX"
                  disabled={Boolean(editingVoucher)}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={7}>
              <Form.Item name="import_batch_key" label="Khóa lần nhập (tùy chọn)">
                <Input placeholder="VD: IMPORT-2026-12-KHO_TP" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="note" label="Ghi chú phiếu">
            <Input placeholder="Ghi chú đợt chuyển đổi tồn đầu kỳ..." />
          </Form.Item>
        </Form>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 8,
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <Space wrap>
            <Button icon={<PlusOutlined />} onClick={addGridRow}>
              Thêm dòng
            </Button>
            <Button
              icon={<UploadOutlined />}
              loading={csvImporting}
              onClick={() => fileInputRef.current?.click()}
            >
              Import CSV
            </Button>
            <Button icon={<DownloadOutlined />} onClick={handleDownloadCsvTemplate}>
              Tải CSV mẫu
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              style={{ display: 'none' }}
              onChange={handleImportCsvFile}
            />
          </Space>
          <Space size={16}>
            <Text>
              Số dòng: <b>{clientTotals.totalLines}</b>
            </Text>
            <Text>
              Tổng SL: <b>{clientTotals.totalQuantity.toLocaleString()}</b>
            </Text>
            {canViewCost && (
              <Text>
                Tổng giá trị: <b>{clientTotals.totalValue.toLocaleString()} ₫</b>
              </Text>
            )}
          </Space>
        </div>

        {csvErrors.length > 0 && (
          <Alert
            type="warning"
            showIcon
            closable
            onClose={() => setCsvErrors([])}
            style={{ marginBottom: 12 }}
            message={`Có ${csvErrors.length} dòng CSV bị bỏ qua`}
            description={
              <div style={{ maxHeight: 200, overflowY: 'auto' }}>
                {csvErrors.map((err, idx) => (
                  <div key={idx}>{err}</div>
                ))}
              </div>
            }
          />
        )}

        <Table
          dataSource={gridLines}
          rowKey="key"
          size="small"
          pagination={false}
          scroll={{ x: 960, y: 300 }}
          columns={[
            {
              title: '#',
              width: 45,
              align: 'center' as const,
              render: (_: any, __: any, idx: number) => idx + 1,
            },
            {
              title: 'Loại',
              width: 130,
              render: (_: any, r: GridLine) => (
                <Select
                  size="small"
                  style={{ width: '100%' }}
                  value={r.item_type}
                  onChange={(val) => updateGridRow(r.key, { item_type: val })}
                  options={[
                    { value: 'PRODUCT', label: 'Sản phẩm' },
                    { value: 'MATERIAL', label: 'Nguyên liệu' },
                  ]}
                />
              ),
            },
            {
              title: 'Mã SKU / NPL',
              width: 300,
              render: (_: any, r: GridLine) => {
                const opts =
                  r.item_type === 'PRODUCT'
                    ? products.map((p) => ({
                        value: p.id,
                        label: `${p.sku} - ${p.name} (${p.unit || 'cái'})`,
                      }))
                    : materials.map((m) => ({
                        value: m.id,
                        label: `${m.code} - ${m.name} (${m.unit || 'cái'})`,
                      }));
                return (
                  <Select
                    size="small"
                    showSearch
                    optionFilterProp="label"
                    placeholder="Chọn mặt hàng..."
                    style={{ width: '100%' }}
                    value={r.item_id}
                    onChange={(val) => updateGridRow(r.key, { item_id: val })}
                    options={opts}
                  />
                );
              },
            },
            {
              title: 'Số lượng',
              width: 120,
              render: (_: any, r: GridLine) => (
                <InputNumber
                  size="small"
                  min={0}
                  step={1}
                  style={{ width: '100%' }}
                  value={r.quantity}
                  onChange={(val) => updateGridRow(r.key, { quantity: Number(val || 0) })}
                />
              ),
            },
            ...(canViewCost
              ? [
                  {
                    title: 'Đơn giá vốn ĐK',
                    width: 140,
                    render: (_: any, r: GridLine) => (
                      <InputNumber
                        size="small"
                        min={0}
                        step={1000}
                        style={{ width: '100%' }}
                        value={r.unit_cost}
                        onChange={(val) => updateGridRow(r.key, { unit_cost: Number(val || 0) })}
                      />
                    ),
                  },
                  {
                    title: 'Thành tiền',
                    width: 130,
                    align: 'right' as const,
                    render: (_: any, r: GridLine) =>
                      `${(Number(r.quantity || 0) * Number(r.unit_cost || 0)).toLocaleString()} ₫`,
                  },
                ]
              : []),
            {
              title: 'Ghi chú dòng',
              render: (_: any, r: GridLine) => (
                <Input
                  size="small"
                  value={r.note}
                  onChange={(e) => updateGridRow(r.key, { note: e.target.value })}
                />
              ),
            },
            {
              title: '',
              width: 48,
              render: (_: any, r: GridLine) => (
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() => removeGridRow(r.key)}
                />
              ),
            },
          ]}
        />

        {draftPreview && (
          <>
            <Divider orientation="left">Xem trước đối chiếu trước/sau khi chốt</Divider>
            {draftPreview.summary?.conflict_lines > 0 && (
              <Alert
                type="error"
                showIcon
                style={{ marginBottom: 10 }}
                message={`Phát hiện ${draftPreview.summary.conflict_lines} dòng bị chặn (đã có giao dịch hoặc trùng lặp)`}
              />
            )}
            <Row gutter={[12, 12]} style={{ marginBottom: 10 }}>
              <Col xs={12} sm={6}>
                <Statistic
                  title="Tồn kho trước chốt"
                  value={draftPreview.summary?.before_warehouse_total_qty || 0}
                />
              </Col>
              <Col xs={12} sm={6}>
                <Statistic
                  title="Nhập đầu kỳ (+)"
                  value={draftPreview.summary?.delta_qty || 0}
                  valueStyle={{ color: '#3f8600' }}
                />
              </Col>
              <Col xs={12} sm={6}>
                <Statistic
                  title="Dự kiến sau chốt"
                  value={draftPreview.summary?.after_warehouse_total_qty || 0}
                  valueStyle={{ color: '#272F72' }}
                />
              </Col>
              {canViewCost && (
                <Col xs={12} sm={6}>
                  <Statistic
                    title="Tổng giá trị vốn"
                    value={draftPreview.summary?.total_value || 0}
                    suffix="₫"
                  />
                </Col>
              )}
            </Row>
            <Table
              dataSource={draftPreview.lines || []}
              rowKey={(r: any) => `${r.line_no}_${r.item_type}_${r.item_id}`}
              size="small"
              pagination={false}
              columns={[
                { title: 'Mã', dataIndex: 'item_code', width: 120 },
                { title: 'Tên hàng', dataIndex: 'item_name' },
                {
                  title: 'Trước chốt',
                  dataIndex: 'before_warehouse_qty',
                  align: 'right' as const,
                  width: 100,
                },
                {
                  title: 'Đầu kỳ (+)',
                  dataIndex: 'opening_qty',
                  align: 'right' as const,
                  width: 100,
                  render: (v: number) => <b style={{ color: 'green' }}>+{v}</b>,
                },
                {
                  title: 'Sau chốt',
                  dataIndex: 'projected_warehouse_qty',
                  align: 'right' as const,
                  width: 100,
                  render: (v: number) => <b>{v}</b>,
                },
                {
                  title: 'Kiểm tra Q4',
                  width: 260,
                  render: (_: any, r: any) =>
                    r.eligible ? (
                      <Tag color="success">Hợp lệ</Tag>
                    ) : (
                      <Tag color="error" icon={<WarningOutlined />}>
                        {r.conflict_reason}
                      </Tag>
                    ),
                },
              ]}
            />
          </>
        )}
      </Modal>

      {/* MODAL ĐỐI CHIẾU TRƯỚC / SAU VÀ CHỐT PHIẾU */}
      <Modal
        title={
          reconcileData?.voucher
            ? `Đối chiếu tồn đầu kỳ — ${reconcileData.voucher.code}`
            : 'Đối chiếu tồn đầu kỳ'
        }
        open={reconcileOpen}
        onCancel={() => setReconcileOpen(false)}
        width={1060}
        footer={[
          <Button key="close" onClick={() => setReconcileOpen(false)}>
            Đóng
          </Button>,
          reconcileData?.voucher?.status === 'DRAFT' && canUpdate && (
            <Tooltip
              key="post-tip"
              title={
                !reconcileData?.reconciliation?.summary?.can_post
                  ? 'Có dòng xung đột (đã phát sinh StockHistory hoặc dữ liệu không hợp lệ) — không thể chốt'
                  : 'Chốt nguyên tử toàn bộ dòng vào tồn kho và StockHistory'
              }
            >
              <Popconfirm
                title="Xác nhận chốt phiếu tồn đầu kỳ? Sau khi chốt sẽ không thể sửa hoặc chốt lại."
                onConfirm={() => handlePostVoucher(reconcileData.voucher.id)}
                disabled={!reconcileData?.reconciliation?.summary?.can_post}
              >
                <Button
                  type="primary"
                  icon={<CheckCircleOutlined />}
                  loading={posting}
                  disabled={!reconcileData?.reconciliation?.summary?.can_post}
                >
                  Chốt tồn đầu kỳ
                </Button>
              </Popconfirm>
            </Tooltip>
          ),
        ]}
      >
        {reconcileData && (
          <div>
            <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
              <Col xs={12} sm={8} md={4}>
                <Statistic
                  title="Trạng thái"
                  value={reconcileData.voucher.status === 'POSTED' ? 'Đã chốt' : 'Nháp'}
                />
              </Col>
              <Col xs={12} sm={8} md={5}>
                <Statistic
                  title="Tồn kho trước chốt"
                  value={reconcileData.reconciliation?.summary?.before_warehouse_total_qty || 0}
                />
              </Col>
              <Col xs={12} sm={8} md={5}>
                <Statistic
                  title="Nhập đầu kỳ (+)"
                  value={reconcileData.reconciliation?.summary?.delta_qty || 0}
                  valueStyle={{ color: '#3f8600' }}
                />
              </Col>
              <Col xs={12} sm={8} md={5}>
                <Statistic
                  title="Tồn kho sau chốt"
                  value={reconcileData.reconciliation?.summary?.after_warehouse_total_qty || 0}
                  valueStyle={{ color: '#272F72' }}
                />
              </Col>
              {canViewCost && (
                <Col xs={12} sm={8} md={5}>
                  <Statistic
                    title="Tổng giá trị"
                    value={reconcileData.reconciliation?.summary?.total_value || 0}
                    suffix="₫"
                  />
                </Col>
              )}
            </Row>

            {reconcileData.voucher.status === 'DRAFT' &&
              reconcileData.reconciliation?.summary?.conflict_lines > 0 && (
                <Alert
                  type="error"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="Không thể chốt phiếu"
                  description="Ít nhất 1 dòng đã phát sinh giao dịch (StockHistory) hoặc tồn kho hiện tại khác 0. Theo Q4, vui lòng bỏ dòng đó hoặc lập phiếu điều chỉnh có audit."
                />
              )}

            {reconcileData.voucher.status === 'POSTED' && (
              <Alert
                type="success"
                showIcon
                style={{ marginBottom: 12 }}
                message={`Phiếu đã chốt bởi ${reconcileData.voucher.posted_by || 'System'} lúc ${
                  reconcileData.voucher.posted_at
                    ? dayjs(reconcileData.voucher.posted_at).format('DD/MM/YYYY HH:mm:ss')
                    : ''
                }`}
              />
            )}

            <Table
              loading={reconcileLoading}
              dataSource={reconcileData.reconciliation?.lines || []}
              rowKey={(r: any) => `${r.line_no}_${r.item_type}_${r.item_id}`}
              size="small"
              pagination={false}
              scroll={{ x: 920 }}
              columns={[
                { title: 'STT', dataIndex: 'line_no', width: 55, align: 'center' as const },
                { title: 'Kho', dataIndex: 'warehouse_code', width: 110, render: (c: string) => <Tag>{c}</Tag> },
                { title: 'Mã hàng', dataIndex: 'item_code', width: 130, render: (t: string) => <b>{t}</b> },
                { title: 'Tên hàng', dataIndex: 'item_name' },
                { title: 'ĐVT', dataIndex: 'unit', width: 70, align: 'center' as const },
                {
                  title: 'Trước chốt',
                  dataIndex: 'before_warehouse_qty',
                  width: 95,
                  align: 'right' as const,
                  render: (v: number) => Number(v).toLocaleString(),
                },
                {
                  title: 'Đầu kỳ (+)',
                  dataIndex: 'opening_qty',
                  width: 95,
                  align: 'right' as const,
                  render: (v: number) => <b style={{ color: '#3f8600' }}>+{Number(v).toLocaleString()}</b>,
                },
                {
                  title: 'Sau chốt',
                  dataIndex: 'projected_warehouse_qty',
                  width: 95,
                  align: 'right' as const,
                  render: (v: number) => <b style={{ color: '#272F72' }}>{Number(v).toLocaleString()}</b>,
                },
                ...(canViewCost
                  ? [
                      {
                        title: 'Đơn giá',
                        dataIndex: 'unit_cost',
                        width: 110,
                        align: 'right' as const,
                        render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                      },
                      {
                        title: 'Thành tiền',
                        dataIndex: 'line_value',
                        width: 120,
                        align: 'right' as const,
                        render: (v: number) => `${Number(v || 0).toLocaleString()} ₫`,
                      },
                    ]
                  : []),
                {
                  title: 'Trạng thái',
                  width: 210,
                  render: (_: any, r: any) =>
                    reconcileData.voucher.status === 'POSTED' ? (
                      <Tag color="success">Đã ghi sổ</Tag>
                    ) : r.eligible ? (
                      <Tag color="blue">Sẵn sàng chốt</Tag>
                    ) : (
                      <Tag color="error">{r.conflict_reason}</Tag>
                    ),
                },
              ]}
            />
          </div>
        )}
      </Modal>
    </div>
  );
};

export default OpeningStockPage;
