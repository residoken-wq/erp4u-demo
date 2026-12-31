import { vnCalendarDay, formatVnDateTime } from '../../utils/dateUtils';
import EmptyOptionsHint from '../../components/common/EmptyOptionsHint';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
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
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  RollbackOutlined,
  SaveOutlined,
  SyncOutlined,
  UploadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import { INVENTORY_CSV_MAX_BYTES, INVENTORY_CSV_SIZE_ERROR } from '../../utils/inventoryCsvLimits';
import {
  buildStocktakeCategoryOptions,
  buildStocktakeCsvSheet,
  buildStocktakeReversePayload,
  computeStocktakeClientSummary,
  computeStocktakeLineVariance,
  formatStocktakeScopeCategory,
  getStocktakeViewerBlockReason,
  matchStocktakeCsvRows,
  parseStocktakeCsv,
} from '../../utils/stocktakeHelpers';

const { Title, Text } = Typography;

interface CountSheetLine {
  id?: number;
  warehouse_code: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code: string;
  item_name: string;
  unit: string;
  book_quantity: number;
  counted_quantity: number | null;
  unit_cost: number;
  note?: string | null;
  has_moved_after_snapshot?: boolean;
  current_live_warehouse_qty?: number;
  conflict_reason?: string | null;
}

interface StocktakeBookingWarning {
  warehouse_code: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code: string;
  item_name: string;
  new_quantity: number;
  total_stock_after: number;
  reserved_quantity: number;
  shortage_vs_reserved: number;
  message: string;
}

const SCOPE_OPTIONS = [
  { value: 'ALL', label: 'Toàn bộ hàng hóa hợp lệ của kho' },
  { value: 'PRODUCT', label: 'Chỉ Sản phẩm (SKU)' },
  { value: 'MATERIAL', label: 'Chỉ Nguyên phụ liệu (NPL)' },
  { value: 'CATEGORY', label: 'Theo nhóm hàng / danh mục' },
  { value: 'CUSTOM', label: 'Chọn thủ công từng mã' },
];

const StocktakePage: React.FC = () => {
  const { canCreate, canUpdate, canDelete, canViewCost: canViewInventoryCost } = usePermission('INVENTORY');
  const { canViewCost: canViewFinanceCost } = usePermission('FINANCE');
  const canViewCost = canViewInventoryCost || canViewFinanceCost;
  const [loading, setLoading] = useState(false);
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [vouchersTruncated, setVouchersTruncated] = useState(false);
  const [vouchersLimit, setVouchersLimit] = useState(500);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [lookupErrors, setLookupErrors] = useState({ products: false, materials: false, categories: false });
  const [products, setProducts] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [warehouseFilter, setWarehouseFilter] = useState<string>('ALL');

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm] = Form.useForm();
  const watchScopeType = Form.useWatch('scope_type', createForm);
  const watchCreateWh = Form.useWatch('warehouse_code', createForm);

  // Sheet / Count & Reconciliation modal state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [activeVoucher, setActiveVoucher] = useState<any>(null);
  const [sheetLines, setSheetLines] = useState<CountSheetLine[]>([]);
  const [reconciliation, setReconciliation] = useState<any>(null);
  const [lineFilter, setLineFilter] = useState<'ALL' | 'UNCOUNTED' | 'VARIANCE' | 'MOVED'>('ALL');
  const [savingCounts, setSavingCounts] = useState(false);
  const [resnapshotting, setResnapshotting] = useState(false);
  const [posting, setPosting] = useState(false);
  const [reversingId, setReversingId] = useState<number | null>(null);
  const [reverseTarget, setReverseTarget] = useState<{ id: number; code: string } | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const reversePayload = buildStocktakeReversePayload({ reason: reverseReason });
  const [postWarnings, setPostWarnings] = useState<StocktakeBookingWarning[]>([]);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [dirtyCounts, setDirtyCounts] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Lọc kho/trạng thái ở máy chủ TRƯỚC khi giới hạn 500 phiếu (không lọc sau trên trình duyệt).
  const voucherFetchSeq = useRef(0);
  const fetchVouchers = async (status = statusFilter, warehouse = warehouseFilter) => {
    const seq = ++voucherFetchSeq.current;
    const params: Record<string, string> = { type: 'COUNT,COUNT_REVERSAL', limit_mode: '1' };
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
      const [wRes, pRes, mRes, cRes] = await Promise.all([
        api.get('/lookups/warehouses?includeInactive=true').catch(() => ({ data: [] })),
        api.get('/lookups/products').catch(() => ({ data: null })),
        api.get('/lookups/materials').catch(() => ({ data: null })),
        api.get('/lookups/categories').catch(() => ({ data: null })),
      ]);
      setWarehouses(Array.isArray(wRes.data) ? wRes.data : []);
      setLookupErrors({
        products: !Array.isArray(pRes.data),
        materials: !Array.isArray(mRes.data),
        categories: !Array.isArray(cRes.data),
      });
      setProducts(Array.isArray(pRes.data) ? pRes.data : []);
      setMaterials(Array.isArray(mRes.data) ? mRes.data : []);
      setCategories(Array.isArray(cRes.data) ? cRes.data : []);
    } catch (err: any) {
      setLookupErrors({ products: true, materials: true, categories: true });
      message.error(err?.response?.data?.message || 'Lỗi tải dữ liệu phiếu kiểm kê');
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

  const allowed = useMemo<string[]>(() => {
    const wh = warehouses.find((w) => w.code === watchCreateWh);
    return Array.isArray(wh?.allowedTypes)
      ? wh.allowedTypes
      : Array.isArray(wh?.allowed_types)
        ? wh.allowed_types
        : ['PRODUCT', 'MATERIAL'];
  }, [warehouses, watchCreateWh]);
  const materialOnly = !allowed.includes('PRODUCT') && allowed.includes('MATERIAL');
  const mixed = allowed.includes('PRODUCT') && allowed.includes('MATERIAL');

  const itemError = (allowed.includes('PRODUCT') && lookupErrors.products)
    || (allowed.includes('MATERIAL') && lookupErrors.materials);

  const categoryOptions = useMemo(() => {
    return buildStocktakeCategoryOptions({
      allowedTypes: allowed,
      categories,
      products,
      materials,
    });
  }, [allowed, products, materials, categories]);

  const customItemOptions = useMemo(() => {
    const opts: Array<{ label: string; value: string }> = [];
    if (allowed.includes('PRODUCT')) {
      products.forEach((p) => {
        opts.push({
          label: `[SP] ${p.sku} — ${p.name}`,
          value: `PRODUCT:${p.id}`,
        });
      });
    }
    if (allowed.includes('MATERIAL')) {
      materials.forEach((m) => {
        opts.push({
          label: `[NPL] ${m.code} — ${m.name}`,
          value: `MATERIAL:${m.id}`,
        });
      });
    }
    return opts;
  }, [allowed, products, materials]);

  const filteredVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
      if (warehouseFilter !== 'ALL' && v.warehouse_code !== warehouseFilter) return false;
      return true;
    });
  }, [vouchers, statusFilter, warehouseFilter]);

  const clientSummary = useMemo(
    () => computeStocktakeClientSummary(sheetLines),
    [sheetLines],
  );

  const openCreateModal = () => {
    createForm.resetFields();
    createForm.setFieldsValue({
      warehouse_code: activeWarehouses[0]?.code || 'KHO_TP',
      effective_date: vnCalendarDay(),
      scope_type: 'ALL',
      only_in_stock: false,
      code: '',
      note: '',
    });
    setCreateOpen(true);
  };

  const openVoucherSheet = async (
    voucherId: number,
    options?: { preserveWarnings?: boolean },
  ) => {
    setSheetOpen(true);
    setSheetLoading(true);
    setCsvErrors([]);
    if (!options?.preserveWarnings) {
      setPostWarnings([]);
    }
    setDirtyCounts(false);
    setLineFilter('ALL');
    try {
      const res = await api.get(`/inventory/vouchers/${voucherId}/preview`);
      const v = res.data?.voucher;
      const rec = res.data?.reconciliation;
      setActiveVoucher(v);
      setReconciliation(rec);
      const recLines: any[] = Array.isArray(rec?.lines) ? rec.lines : [];
      setSheetLines(
        recLines.map((l) => ({
          id: l.id,
          warehouse_code: l.warehouse_code,
          item_type: l.item_type,
          item_id: l.item_id,
          item_code: l.item_code,
          item_name: l.item_name,
          unit: l.unit,
          book_quantity: Number(l.book_quantity ?? 0),
          counted_quantity:
            l.counted_quantity === null || l.counted_quantity === undefined
              ? null
              : Number(l.counted_quantity),
          unit_cost: Number(l.unit_cost ?? 0),
          note: l.note ?? '',
          has_moved_after_snapshot: Boolean(l.has_moved_after_snapshot),
          current_live_warehouse_qty: Number(l.current_live_warehouse_qty ?? 0),
          conflict_reason: l.conflict_reason ?? null,
        })),
      );
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi tải chi tiết phiếu kiểm kê');
      setSheetOpen(false);
    } finally {
      setSheetLoading(false);
    }
  };

  const handleCreateStocktake = async () => {
    try {
      const values = await createForm.validateFields();
      setCreating(true);
      const payload: any = {
        voucher_type: 'COUNT',
        warehouse_code: values.warehouse_code,
        effective_date: values.effective_date
          ? values.effective_date.format('YYYY-MM-DD')
          : vnCalendarDay().format('YYYY-MM-DD'),
        code: values.code ? values.code.trim() : undefined,
        scope_type: values.scope_type || 'ALL',
        scope_category: values.scope_type === 'CATEGORY' ? values.scope_category : undefined,
        only_in_stock: Boolean(values.only_in_stock),
        note: values.note ? values.note.trim() : undefined,
      };
      if (values.scope_type === 'CUSTOM') {
        const selectedKeys: string[] = values.custom_items || [];
        payload.items = selectedKeys.map((key) => {
          const [item_type, idStr] = key.split(':');
          return {
            warehouse_code: values.warehouse_code,
            item_type,
            item_id: Number(idStr),
            counted_quantity: null,
          };
        });
      }

      const res = await api.post('/inventory/vouchers', payload);
      message.success(
        `Đã lập phiếu ${res.data?.code} và chụp số sổ tại thời điểm ${dayjs(res.data?.snapshot_at).format('HH:mm:ss DD/MM/YYYY')}`,
      );
      setCreateOpen(false);
      await fetchAll();
      if (res.data?.id) {
        await openVoucherSheet(res.data.id);
      }
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error(err?.response?.data?.message || 'Lỗi lập phiếu kiểm kê');
    } finally {
      setCreating(false);
    }
  };

  const updateLineCount = (
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
    val: number | null,
  ) => {
    setDirtyCounts(true);
    setSheetLines((prev) =>
      prev.map((l) =>
        l.item_type === itemType && l.item_id === itemId
          ? {
              ...l,
              counted_quantity: val === null || val === undefined ? null : Number(val),
            }
          : l,
      ),
    );
  };

  const updateLineNote = (
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
    note: string,
  ) => {
    setDirtyCounts(true);
    setSheetLines((prev) =>
      prev.map((l) =>
        l.item_type === itemType && l.item_id === itemId ? { ...l, note } : l,
      ),
    );
  };

  const handleSaveCounts = async (): Promise<boolean> => {
    if (!activeVoucher?.id) return false;
    setSavingCounts(true);
    try {
      await api.patch(`/inventory/vouchers/${activeVoucher.id}/counts`, {
        items: sheetLines.map((l) => ({
          id: l.id,
          warehouse_code: l.warehouse_code,
          item_type: l.item_type,
          item_id: l.item_id,
          counted_quantity: l.counted_quantity,
          note: l.note || null,
        })),
      });
      message.success('Đã lưu số đếm thực tế');
      setDirtyCounts(false);
      await openVoucherSheet(activeVoucher.id);
      await fetchAll();
      return true;
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi lưu số đếm');
      return false;
    } finally {
      setSavingCounts(false);
    }
  };

  const handleResnapshot = async (onlyChanged = true) => {
    if (!activeVoucher?.id) return;
    setResnapshotting(true);
    try {
      const res = await api.post(`/inventory/vouchers/${activeVoucher.id}/resnapshot`, {
        only_changed: onlyChanged,
      });
      message.success(res.data?.message || 'Đã chụp lại số sổ');
      await openVoucherSheet(activeVoucher.id);
      await fetchAll();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi chụp lại số sổ');
    } finally {
      setResnapshotting(false);
    }
  };

  const handlePostStocktake = async () => {
    if (!activeVoucher?.id) return;
    if (dirtyCounts) {
      const saved = await handleSaveCounts();
      if (!saved) return;
    }
    setPosting(true);
    try {
      const res = await api.post(`/inventory/vouchers/${activeVoucher.id}/post`);
      const warnings: StocktakeBookingWarning[] = Array.isArray(res.data?.warnings)
        ? res.data.warnings
        : [];
      setPostWarnings(warnings);
      message.success(res.data?.message || 'Đã chốt phiếu kiểm kê thành công');
      if (warnings.length > 0) {
        message.warning(
          `Cảnh báo: ${warnings.length} mặt hàng có tồn mới thấp hơn lượng đang giữ chỗ (giữ chỗ không tự động hủy)`,
        );
      }
      await openVoucherSheet(activeVoucher.id, { preserveWarnings: true });
      await fetchAll();
    } catch (err: any) {
      message.error(
        err?.response?.data?.message || 'Chốt phiếu kiểm kê thất bại — kiểm tra dòng biến động',
      );
      await openVoucherSheet(activeVoucher.id);
    } finally {
      setPosting(false);
    }
  };

  const handleDeleteDraft = async (voucherId: number) => {
    try {
      const res = await api.delete(`/inventory/vouchers/${voucherId}`);
      message.success(res.data?.message || 'Đã xóa phiếu nháp');
      fetchAll();
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Lỗi xóa phiếu');
    }
  };

  const openReverseModal = (voucher: { id: number; code: string }) => {
    setReverseReason('');
    setReverseTarget(voucher);
  };

  const handleReverseVoucher = async () => {
    if (!reverseTarget || !reversePayload || reversingId !== null) return;
    const voucherId = reverseTarget.id;
    setReversingId(voucherId);
    try {
      const res = await api.post(`/inventory/vouchers/${voucherId}/reverse`, reversePayload);
      setReverseTarget(null);
      message.success(res.data?.message || 'Đã đảo phiếu kiểm kê');
      await fetchAll();
      if (sheetOpen && activeVoucher?.id === voucherId) {
        await openVoucherSheet(voucherId);
      }
    } catch (err: any) {
      message.error(err?.response?.data?.message || 'Đảo phiếu kiểm kê thất bại');
    } finally {
      setReversingId(null);
    }
  };

  const handleDownloadCsvSheet = () => {
    if (!activeVoucher) return;
    const csv = buildStocktakeCsvSheet(sheetLines);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeVoucher.code || 'kiem-ke'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCsvUpload = async (file: File) => {
    if (file.size > INVENTORY_CSV_MAX_BYTES) {
      setCsvErrors([INVENTORY_CSV_SIZE_ERROR]);
      return;
    }

    let parsed: ReturnType<typeof parseStocktakeCsv>;
    try {
      parsed = parseStocktakeCsv(await file.text());
    } catch (error) {
      setCsvErrors([error instanceof Error ? error.message : 'Không thể đọc tệp CSV.']);
      return;
    }
    if (parsed.length === 0) {
      setCsvErrors(['File CSV trống hoặc không có dòng dữ liệu hợp lệ']);
      return;
    }

    const { matches, errors } = matchStocktakeCsvRows(parsed, sheetLines);
    const patches = new Map(
      Array.from(matches, ([index, row]) => [sheetLines[index], row] as const),
    );

    setSheetLines((prev) =>
      prev.map((line) => {
        const found = patches.get(line);
        if (!found) return line;
        return {
          ...line,
          counted_quantity: found.counted_quantity,
          note: found.note || line.note,
        };
      }),
    );
    setCsvErrors(errors);
    if (matches.size > 0) {
      setDirtyCounts(true);
      message.success(`Đã nạp số đếm từ CSV cho ${matches.size} dòng`);
    } else if (errors.length === 0) {
      message.warning('Không khớp được dòng nào từ file CSV');
    }
  };

  const visibleSheetLines = useMemo(() => {
    return sheetLines.filter((l) => {
      if (lineFilter === 'UNCOUNTED') {
        return l.counted_quantity === null || l.counted_quantity === undefined;
      }
      if (lineFilter === 'VARIANCE') {
        return (
          l.counted_quantity !== null &&
          l.counted_quantity !== undefined &&
          Number(l.counted_quantity) !== Number(l.book_quantity)
        );
      }
      if (lineFilter === 'MOVED') {
        return Boolean(l.has_moved_after_snapshot);
      }
      return true;
    });
  }, [sheetLines, lineFilter]);

  const isDraft = activeVoucher?.status === 'DRAFT';
  const changedCount = Number(reconciliation?.summary?.changed_after_snapshot_lines || 0);
  const viewerBlockReason = getStocktakeViewerBlockReason(reconciliation?.summary);
  const canPost =
    isDraft &&
    !viewerBlockReason &&
    !dirtyCounts &&
    Boolean(reconciliation?.summary?.can_post) &&
    changedCount === 0 &&
    clientSummary.uncountedLines === 0;

  const postDisabledReason = viewerBlockReason || (!isDraft
    ? 'Phiếu đã chốt'
    : dirtyCounts
      ? 'Vui lòng bấm "Lưu số đếm" trước khi chốt'
      : changedCount > 0
        ? `Có ${changedCount} dòng biến động sau mốc chụp số sổ — yêu cầu chụp lại và đếm lại`
        : clientSummary.uncountedLines > 0
          ? `Còn ${clientSummary.uncountedLines} dòng chưa nhập số đếm (nhập 0 nếu thực tế bằng 0)`
          : '');

  const voucherColumns = [
    {
      title: 'Mã phiếu',
      dataIndex: 'code',
      render: (t: string, r: any) => (
        <div>
          <b style={{ color: '#1d39c4' }}>{t}</b>
          {r.voucher_type === 'COUNT_REVERSAL' && (
            <div style={{ marginTop: 2 }}>
              <Tag color="purple">Phiếu đảo</Tag>
              {r.reversal_of_voucher && (
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0, height: 'auto', fontSize: 12 }}
                  onClick={() => openVoucherSheet(r.reversal_of_voucher.id)}
                >
                  Đảo của {r.reversal_of_voucher.code}
                </Button>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Kho kiểm kê',
      dataIndex: 'warehouse_code',
      render: (code: string) => {
        const wh = warehouses.find((w) => w.code === code);
        return <Tag color={wh?.color || 'blue'}>{wh?.name || code}</Tag>;
      },
    },
    {
      title: 'Phạm vi',
      dataIndex: 'scope_type',
      render: (s: string, r: any) => {
        const label =
          s === 'PRODUCT'
            ? 'Chỉ SP'
            : s === 'MATERIAL'
              ? 'Chỉ NPL'
              : s === 'CATEGORY'
                ? `Nhóm: ${formatStocktakeScopeCategory(r.scope_category, categories)}`
                : s === 'CUSTOM'
                  ? 'Chọn tay'
                  : 'Toàn bộ kho';
        return <Tag>{label}</Tag>;
      },
    },
    {
      title: 'Ngày kiểm kê',
      dataIndex: 'effective_date',
      render: (d: string) => (d ? dayjs(d).format('DD/MM/YYYY') : '—'),
    },
    {
      title: 'Mốc chụp số sổ',
      dataIndex: 'snapshot_at',
      render: (t: string) => (t ? dayjs(t).format('DD/MM/YY HH:mm:ss') : '—'),
    },
    {
      title: 'Số dòng',
      key: 'count',
      align: 'center' as const,
      render: (_: any, r: any) => {
        const items: any[] = r.items || [];
        const counted = items.filter(
          (i) => i.counted_quantity !== null && i.counted_quantity !== undefined,
        ).length;
        return (
          <Tag color={counted === items.length && items.length > 0 ? 'green' : 'orange'}>
            {counted}/{items.length} đã đếm
          </Tag>
        );
      },
    },
    {
      title: 'Audit Đếm / Chốt',
      key: 'audit',
      render: (_: any, r: any) => (
        <div style={{ fontSize: 12 }}>
          <div>Đếm: <b>{r.counted_by || '—'}</b></div>
          <div>Chốt: <b>{r.posted_by || '—'}</b></div>
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      render: (s: string, r: any) => (
        <Space direction="vertical" size={2}>
          {s === 'POSTED' ? (
            <Space size={4} wrap>
              <Tag color="green" icon={<CheckCircleOutlined />}>Đã chốt</Tag>
              {r.is_reversed && <Tag color="volcano">Đã đảo</Tag>}
            </Space>
          ) : s === 'CANCELLED' ? (
            <Tag color="default">Đã hủy</Tag>
          ) : (
            <Tag color="gold">Đang kiểm kê (Nháp)</Tag>
          )}
          {r.is_reversed && r.reversed_by_voucher && (
            <Button
              type="link"
              size="small"
              style={{ padding: 0, height: 'auto', fontSize: 12 }}
              onClick={() => openVoucherSheet(r.reversed_by_voucher.id)}
            >
              Phiếu đảo: {r.reversed_by_voucher.code}
            </Button>
          )}
        </Space>
      ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      render: (_: any, r: any) => (
        <Space>
          <Button
            size="small"
            type={r.status === 'DRAFT' ? 'primary' : 'default'}
            icon={<EyeOutlined />}
            onClick={() => openVoucherSheet(r.id)}
          >
            {r.status === 'DRAFT' ? 'Nhập đếm & Chốt' : 'Xem phiếu'}
          </Button>
          {r.status === 'POSTED' && r.voucher_type === 'COUNT' && !r.is_reversed && canUpdate && (
            <Button
              size="small"
              danger
              icon={<RollbackOutlined />}
              loading={reversingId === r.id}
              onClick={() => openReverseModal(r)}
            >
              Đảo
            </Button>
          )}
          {r.status === 'DRAFT' && canDelete && (
            <Popconfirm
              title={`Xóa phiếu kiểm kê nháp ${r.code}?`}
              onConfirm={() => handleDeleteDraft(r.id)}
            >
              <Button size="small" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const sheetColumns = [
    {
      title: 'Loại',
      dataIndex: 'item_type',
      width: 80,
      render: (t: string) =>
        t === 'PRODUCT' ? <Tag color="blue">SP</Tag> : <Tag color="cyan">NPL</Tag>,
    },
    {
      title: 'Mã hàng',
      dataIndex: 'item_code',
      width: 130,
      render: (t: string) => <b>{t}</b>,
    },
    {
      title: 'Tên hàng hóa',
      dataIndex: 'item_name',
      ellipsis: true,
    },
    {
      title: 'ĐVT',
      dataIndex: 'unit',
      width: 75,
      align: 'center' as const,
    },
    {
      title: 'Số sổ (Snapshot)',
      dataIndex: 'book_quantity',
      width: 120,
      align: 'right' as const,
      render: (v: number) => <b>{Number(v || 0).toLocaleString()}</b>,
    },
    {
      title: 'Số đếm thực tế',
      key: 'counted_quantity',
      width: 150,
      render: (_: any, r: CountSheetLine) => {
        if (!isDraft || !canUpdate) {
          return r.counted_quantity === null || r.counted_quantity === undefined ? (
            <Tag color="default">Chưa đếm</Tag>
          ) : (
            <b>{Number(r.counted_quantity).toLocaleString()}</b>
          );
        }
        return (
          <InputNumber
            size="small"
            min={0}
            placeholder="Chưa đếm"
            value={r.counted_quantity}
            onChange={(val) =>
              updateLineCount(
                r.item_type,
                r.item_id,
                val === null || val === undefined ? null : Number(val),
              )
            }
            style={{
              width: '100%',
              borderColor:
                r.counted_quantity === null || r.counted_quantity === undefined
                  ? '#faad14'
                  : undefined,
            }}
          />
        );
      },
    },
    {
      title: 'Chênh lệch',
      key: 'variance',
      width: 110,
      align: 'right' as const,
      render: (_: any, r: CountSheetLine) => {
        const res = computeStocktakeLineVariance(r.counted_quantity, r.book_quantity, r.unit_cost);
        if (!res) {
          return <Text type="secondary">Chưa đếm</Text>;
        }
        const { diff } = res;
        if (diff === 0) return <Tag color="default">0 (Khớp)</Tag>;
        return (
          <Tag color={diff > 0 ? 'green' : 'red'}>
            {diff > 0 ? `+${diff.toLocaleString()}` : diff.toLocaleString()}
          </Tag>
        );
      },
    },
    ...(canViewCost
      ? [
          {
            title: 'Đơn giá vốn',
            dataIndex: 'unit_cost',
            key: 'unit_cost',
            width: 130,
            align: 'right' as const,
            render: (val: number) => (
              <Input
                size="small"
                readOnly
                value={`${Number(val ?? 0).toLocaleString()} ₫`}
                aria-label="Đơn giá vốn (chỉ đọc)"
                style={{
                  textAlign: 'right',
                  backgroundColor: '#fafafa',
                  color: 'rgba(0, 0, 0, 0.85)',
                  cursor: 'default',
                }}
              />
            ),
          },
          {
            title: 'Giá trị lệch',
            key: 'variance_value',
            width: 125,
            align: 'right' as const,
            render: (_: any, r: CountSheetLine) => {
              const res = computeStocktakeLineVariance(r.counted_quantity, r.book_quantity, r.unit_cost);
              if (!res) return '—';
              const { varianceValue: val } = res;
              return (
                <Text type={val > 0 ? 'success' : val < 0 ? 'danger' : 'secondary'}>
                  {val > 0 ? '+' : ''}
                  {val.toLocaleString()} ₫
                </Text>
              );
            },
          },
        ]
      : []),
    {
      title: 'Kiểm soát Q5',
      key: 'q5',
      width: 185,
      render: (_: any, r: CountSheetLine) => {
        if (!isDraft) return <Tag color="green">Đã khóa</Tag>;
        if (r.has_moved_after_snapshot) {
          return (
            <Tooltip title={r.conflict_reason}>
              <Tag color="red" icon={<WarningOutlined />}>
                Biến động (Live: {r.current_live_warehouse_qty})
              </Tag>
            </Tooltip>
          );
        }
        if (r.counted_quantity === null || r.counted_quantity === undefined) {
          return <Tag color="gold">Chờ nhập số đếm</Tag>;
        }
        return <Tag color="green">Hợp lệ</Tag>;
      },
    },
    {
      title: 'Ghi chú',
      key: 'note',
      width: 160,
      render: (_: any, r: CountSheetLine) =>
        isDraft && canUpdate ? (
          <Input
            size="small"
            value={r.note || ''}
            placeholder="Ghi chú kiểm kê..."
            onChange={(e) => updateLineNote(r.item_type, r.item_id, e.target.value)}
          />
        ) : (
          r.note || '—'
        ),
    },
  ];

  return (
    <div style={{ maxWidth: '96%', margin: '0 auto', padding: '16px 0' }}>
      <Card
        title={
          <Space>
            <Link to="/inventory">
              <Button icon={<ArrowLeftOutlined />} size="small">
                Kho hàng
              </Button>
            </Link>
            <Title level={4} style={{ margin: 0 }}>
              Kiểm kê kho (INV-021)
            </Title>
          </Space>
        }
        extra={
          <Space wrap>
            <Select
              value={warehouseFilter}
              onChange={setWarehouseFilter}
              style={{ width: 190 }}
              options={[
                { value: 'ALL', label: 'Tất cả kho' },
                ...warehouses.map((w) => ({
                  value: w.code,
                  label: `${w.name} (${w.code})`,
                })),
              ]}
            />
            <Select
              value={statusFilter}
              onChange={setStatusFilter}
              style={{ width: 170 }}
              options={[
                { value: 'ALL', label: 'Mọi trạng thái' },
                { value: 'DRAFT', label: 'Đang kiểm kê (Nháp)' },
                { value: 'POSTED', label: 'Đã chốt' },
              ]}
            />
            <Button icon={<ReloadOutlined />} onClick={fetchAll} loading={loading}>
              Làm mới
            </Button>
            {canCreate && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreateModal}>
                Lập phiếu kiểm kê
              </Button>
            )}
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="Quy trình kiểm kê chuẩn (Q5)"
          description="Khi lập phiếu, hệ thống chụp tồn sổ (snapshot) và mốc thời gian/lịch sử của từng mặt hàng trong phạm vi chọn. Nếu tồn kho phát sinh giao dịch sau lúc chụp, hệ thống từ chối chốt dòng biến động và yêu cầu chụp lại số sổ để đếm lại."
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
          columns={voucherColumns}
          rowKey="id"
          size="small"
          pagination={{ pageSize: 12 }}
        />
      </Card>

      {/* Modal Lập phiếu kiểm kê + Chụp số sổ */}
      <Modal
        title="Lập phiếu kiểm kê kho & Chụp số sổ"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreateStocktake}
        confirmLoading={creating}
        okText="Tạo phiếu & Chụp số sổ"
        cancelText="Hủy"
        width={620}
        destroyOnClose
      >
        <Form form={createForm} layout="vertical">
          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item
                name="warehouse_code"
                label="Kho kiểm kê"
                rules={[{ required: true, message: 'Vui lòng chọn kho' }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={activeWarehouses.map((w) => ({
                    value: w.code,
                    label: `${w.name} (${w.code})`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item
                name="effective_date"
                label="Ngày kiểm kê"
                rules={[{ required: true, message: 'Chọn ngày' }]}
              >
                <DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item
                name="scope_type"
                label="Phạm vi kiểm kê"
                rules={[{ required: true }]}
              >
                <Select options={SCOPE_OPTIONS} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item name="code" label="Mã phiếu (để trống để tự sinh)">
                <Input placeholder="VD: KK-20261203-01" />
              </Form.Item>
            </Col>
          </Row>

          {watchScopeType === 'CATEGORY' && (
            <Form.Item
              name="scope_category"
              label="Nhóm hàng / Danh mục"
              rules={[{ required: true, message: 'Vui lòng chọn hoặc nhập tên nhóm hàng' }]}
            >
              <Select
                showSearch
                allowClear
                placeholder="Chọn nhóm hàng..."
                options={categoryOptions}
                notFoundContent={
                  <EmptyOptionsHint loading={loading} error={itemError || (allowed.includes('PRODUCT') && lookupErrors.categories)}
                    hasOptions={categoryOptions.length > 0} label="nhóm hàng"
                    to={materialOnly ? '/materials' : '/categories'}
                    linkText={materialOnly ? 'Mở nguyên vật liệu' : 'Thêm danh mục'} />
                }
              />
            </Form.Item>
          )}

          {watchScopeType === 'CUSTOM' && (
            <Form.Item
              name="custom_items"
              label="Chọn danh sách SKU / NPL cần kiểm kê"
              rules={[{ required: true, message: 'Chọn ít nhất 1 mặt hàng' }]}
            >
              <Select
                mode="multiple"
                showSearch
                optionFilterProp="label"
                placeholder="Tìm và chọn SKU / NPL..."
                options={customItemOptions}
                notFoundContent={
                  <EmptyOptionsHint loading={loading} error={itemError} hasOptions={customItemOptions.length > 0}
                    label={mixed ? 'sản phẩm hoặc nguyên vật liệu' : materialOnly ? 'nguyên vật liệu' : 'sản phẩm'}
                    linkText={mixed ? 'Thêm sản phẩm' : undefined}
                    secondaryLink={mixed ? { to: '/materials', text: 'Thêm nguyên vật liệu' } : undefined}
                    to={materialOnly ? '/materials' : '/products'} />
                }
              />
            </Form.Item>
          )}

          {watchScopeType !== 'CUSTOM' && (
            <Form.Item name="only_in_stock" valuePropName="checked">
              <Checkbox>Chỉ lấy các mặt hàng hiện có tồn kho khác 0 tại kho này</Checkbox>
            </Form.Item>
          )}

          <Form.Item name="note" label="Ghi chú kiểm kê">
            <Input.TextArea rows={2} placeholder="Ghi chú đợt kiểm kê..." />
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal Chi tiết phiếu kiểm kê: Nhập số đếm, Import CSV, Kiểm tra Q5 & Chốt */}
      <Modal
        title={
          <Space>
            <span>Phiếu kiểm kê: <b>{activeVoucher?.code}</b></span>
            {activeVoucher?.status === 'POSTED' ? (
              <Tag color="green">Đã chốt</Tag>
            ) : (
              <Tag color="gold">Đang kiểm kê</Tag>
            )}
          </Space>
        }
        open={sheetOpen}
        onCancel={() => {
          setSheetOpen(false);
          setPostWarnings([]);
        }}
        width={1180}
        footer={null}
        destroyOnClose
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) await handleCsvUpload(f);
          }}
        />

        {activeVoucher && (
          <div style={{ marginBottom: 12 }}>
            <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
              <Col xs={12} sm={8} md={4}>
                <Statistic title="Tổng dòng" value={clientSummary.totalLines} />
              </Col>
              <Col xs={12} sm={8} md={4}>
                <Statistic
                  title="Đã đếm / Chưa đếm"
                  value={`${clientSummary.countedLines} / ${clientSummary.uncountedLines}`}
                />
              </Col>
              <Col xs={12} sm={8} md={4}>
                <Statistic title="Tổng số sổ" value={clientSummary.totalBookQty} />
              </Col>
              <Col xs={12} sm={8} md={4}>
                <Statistic title="Tổng số đếm" value={clientSummary.totalCountedQty} />
              </Col>
              <Col xs={12} sm={8} md={4}>
                <Statistic
                  title="Tổng chênh lệch"
                  value={clientSummary.totalVarianceQty}
                  valueStyle={{
                    color:
                      clientSummary.totalVarianceQty > 0
                        ? '#389e0d'
                        : clientSummary.totalVarianceQty < 0
                          ? '#cf1322'
                          : undefined,
                  }}
                />
              </Col>
              <Col xs={12} sm={8} md={4}>
                <Statistic
                  title="Biến động sau chụp"
                  value={changedCount}
                  valueStyle={{ color: changedCount > 0 ? '#cf1322' : '#389e0d' }}
                />
              </Col>
            </Row>

            <div
              style={{
                background: '#fafafa',
                padding: '8px 12px',
                borderRadius: 6,
                border: '1px solid #f0f0f0',
                marginBottom: 12,
                fontSize: 12,
              }}
            >
              <Space split={<Divider type="vertical" />} wrap>
                <span>
                  Kho: <b>{activeVoucher.warehouse_code}</b>
                </span>
                <span>
                  Mốc chụp sổ:{' '}
                  <b>
                    {activeVoucher.snapshot_at
                      ? dayjs(activeVoucher.snapshot_at).format('DD/MM/YYYY HH:mm:ss')
                      : '—'}
                  </b>
                </span>
                <span>
                  Người lập: <b>{activeVoucher.created_by || '—'}</b>
                </span>
                <span>
                  Người đếm: <b>{activeVoucher.counted_by || '—'}</b>
                  {activeVoucher.counted_at
                    ? ` (${formatVnDateTime(activeVoucher.counted_at, '-', 'DD/MM HH:mm')})`
                    : ''}
                </span>
                <span>
                  Người chốt: <b>{activeVoucher.posted_by || '—'}</b>
                  {activeVoucher.posted_at
                    ? ` (${formatVnDateTime(activeVoucher.posted_at, '-', 'DD/MM HH:mm')})`
                    : ''}
                </span>
              </Space>
            </div>

            {activeVoucher.voucher_type === 'COUNT_REVERSAL' && activeVoucher.reversal_of_voucher && (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message={`Phiếu điều chỉnh đảo của phiếu kiểm kê ${activeVoucher.reversal_of_voucher.code}`}
                action={
                  <Button
                    size="small"
                    type="link"
                    onClick={() => openVoucherSheet(activeVoucher.reversal_of_voucher.id)}
                  >
                    Xem phiếu gốc {activeVoucher.reversal_of_voucher.code}
                  </Button>
                }
              />
            )}

            {activeVoucher.is_reversed && activeVoucher.reversed_by_voucher && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message={`Phiếu kiểm kê này đã bị đảo (${activeVoucher.reversed_by_voucher.code})`}
                description={
                  activeVoucher.reversed_by
                    ? `Người đảo: ${activeVoucher.reversed_by}${activeVoucher.reversed_at ? ` (${formatVnDateTime(activeVoucher.reversed_at)})` : ''}${activeVoucher.reversal_reason ? ` — Lý do: ${activeVoucher.reversal_reason}` : ''}`
                    : undefined
                }
                action={
                  <Button
                    size="small"
                    type="link"
                    onClick={() => openVoucherSheet(activeVoucher.reversed_by_voucher.id)}
                  >
                    Xem phiếu đảo {activeVoucher.reversed_by_voucher.code}
                  </Button>
                }
              />
            )}

            {changedCount > 0 && isDraft && (
              <Alert
                type="error"
                showIcon
                style={{ marginBottom: 12 }}
                message={`Phát hiện ${changedCount} dòng có biến động tồn kho sau mốc chụp số sổ (Q5)`}
                description="Hệ thống từ chối chốt cho đến khi bạn chụp lại số sổ và đếm lại các dòng đã thay đổi."
                action={
                  canUpdate && (
                    <Button
                      size="small"
                      danger
                      type="primary"
                      icon={<SyncOutlined />}
                      loading={resnapshotting}
                      onClick={() => handleResnapshot(true)}
                    >
                      Chụp lại số sổ dòng biến động
                    </Button>
                  )
                }
              />
            )}

            {postWarnings.length > 0 && (
              <Alert
                type="warning"
                showIcon
                closable
                onClose={() => setPostWarnings([])}
                style={{ marginBottom: 12 }}
                message={`Cảnh báo tồn mới thấp hơn lượng đang giữ chỗ (${postWarnings.length} mặt hàng)`}
                description={
                  <div>
                    <div style={{ marginBottom: 6 }}>
                      Phiếu kiểm kê đã được chốt và hệ thống không tự động hủy giữ chỗ. Vui lòng rà soát các đơn giữ chỗ liên quan:
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {postWarnings.map((w) => (
                        <li key={`${w.warehouse_code}_${w.item_type}_${w.item_id}`}>
                          <b>{w.item_code}</b>
                          {w.item_name ? ` — ${w.item_name}` : ''} (Kho <b>{w.warehouse_code}</b>): Tồn mới tại kho{' '}
                          <b>{Number(w.new_quantity).toLocaleString()}</b>
                          {w.total_stock_after !== w.new_quantity
                            ? ` (Tổng tồn hệ thống: ${Number(w.total_stock_after).toLocaleString()})`
                            : ''}
                          {' '}&lt; Đang giữ chỗ <b>{Number(w.reserved_quantity).toLocaleString()}</b> (thiếu{' '}
                          <b>{Number(w.shortage_vs_reserved).toLocaleString()}</b>)
                        </li>
                      ))}
                    </ul>
                  </div>
                }
              />
            )}

            {csvErrors.length > 0 && (
              <Alert
                type="warning"
                showIcon
                closable
                onClose={() => setCsvErrors([])}
                style={{ marginBottom: 12 }}
                message={`Lưu ý khi nhập CSV (${csvErrors.length})`}
                description={
                  <div style={{ maxHeight: 200, overflowY: 'auto' }}>
                    {csvErrors.map((e, i) => (
                      <div key={i}>{e}</div>
                    ))}
                  </div>
                }
              />
            )}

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
                <Select
                  value={lineFilter}
                  onChange={setLineFilter}
                  style={{ width: 210 }}
                  options={[
                    { value: 'ALL', label: `Tất cả (${sheetLines.length})` },
                    { value: 'UNCOUNTED', label: `Chưa đếm (${clientSummary.uncountedLines})` },
                    {
                      value: 'VARIANCE',
                      label: `Có chênh lệch (${clientSummary.surplusLines + clientSummary.shortageLines})`,
                    },
                    { value: 'MOVED', label: `Biến động sau chụp (${changedCount})` },
                  ]}
                />
                <Button icon={<DownloadOutlined />} onClick={handleDownloadCsvSheet}>
                  Tải sheet CSV
                </Button>
                {isDraft && canUpdate && (
                  <Button
                    icon={<UploadOutlined />}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Nhập số đếm CSV
                  </Button>
                )}
                <Button
                  icon={<ReloadOutlined />}
                  loading={sheetLoading}
                  onClick={() => openVoucherSheet(activeVoucher.id)}
                >
                  Kiểm tra biến động
                </Button>
              </Space>

              {isDraft && canUpdate && (
                <Space wrap>
                  <Button
                    icon={<SaveOutlined />}
                    loading={savingCounts}
                    type={dirtyCounts ? 'primary' : 'default'}
                    onClick={handleSaveCounts}
                  >
                    Lưu số đếm
                  </Button>
                  <Tooltip title={postDisabledReason}>
                    <span>
                      <Popconfirm
                        title={`Chốt phiếu kiểm kê ${activeVoucher.code}?`}
                        description="Hệ thống sẽ điều chỉnh tồn kho và ghi StockHistory cho các dòng có chênh lệch trong 1 giao dịch nguyên tử."
                        okText="Chốt kiểm kê"
                        cancelText="Hủy"
                        disabled={!canPost}
                        onConfirm={handlePostStocktake}
                      >
                        <Button
                          type="primary"
                          icon={<CheckCircleOutlined />}
                          disabled={!canPost}
                          style={!canPost ? { pointerEvents: 'none' } : undefined}
                          loading={posting}
                        >
                          Chốt kiểm kê
                        </Button>
                      </Popconfirm>
                    </span>
                  </Tooltip>
                </Space>
              )}
              {activeVoucher.status === 'POSTED' &&
                activeVoucher.voucher_type === 'COUNT' &&
                !activeVoucher.is_reversed &&
                canUpdate && (
                  <Button
                    danger
                    icon={<RollbackOutlined />}
                    loading={reversingId === activeVoucher.id}
                    onClick={() => openReverseModal(activeVoucher)}
                  >
                    Đảo phiếu kiểm kê
                  </Button>
                )}
            </div>
          </div>
        )}

        <Table
          loading={sheetLoading}
          dataSource={visibleSheetLines}
          columns={sheetColumns}
          rowKey={(r) => `${r.item_type}_${r.item_id}`}
          size="small"
          scroll={{ y: 420 }}
          pagination={false}
        />
      </Modal>
      <Modal
        open={reverseTarget !== null}
        title={`Đảo phiếu kiểm kê ${reverseTarget?.code ?? ''}?`}
        okText="Đảo phiếu"
        cancelText="Hủy"
        okButtonProps={{ danger: true, disabled: !reversePayload || reversingId !== null }}
        cancelButtonProps={{ disabled: reversingId !== null }}
        confirmLoading={reversingId !== null}
        onOk={handleReverseVoucher}
        onCancel={() => {
          if (reversingId === null) setReverseTarget(null);
        }}
      >
        <p>Tạo phiếu điều chỉnh đảo ngược toàn bộ chênh lệch tồn kho đã chốt của phiếu này.</p>
        <Form.Item label="Lý do đảo phiếu" required htmlFor="stocktake-reverse-reason">
          <Input.TextArea
            id="stocktake-reverse-reason"
            required
            rows={3}
            value={reverseReason}
            disabled={reversingId !== null}
            onChange={(event) => setReverseReason(event.target.value)}
          />
        </Form.Item>
      </Modal>
    </div>
  );
};

export default StocktakePage;
