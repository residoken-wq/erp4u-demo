import { formatVnDateTime } from '../../utils/dateUtils';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  InboxOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import {
  RETURN_QUALITY_OPTIONS,
  RETURN_STATUS_META,
  RETURN_WAREHOUSE_OPTIONS,
  SalesReturnStatus,
  getDefaultWarehouseForQuality,
  validateReturnReceiveItems,
} from '../../utils/salesReturnHelper';
import { buildInventoryReturnsUrl, filterInventoryReturns } from '../../utils/inventoryReturnsQuery';

interface ReceiveLineState {
  id: number;
  issue_group_key: string;
  sku: string;
  product_name?: string;
  is_combo: boolean;
  approved_quantity: number;
  received_quantity: number;
  quality_status: string;
  target_warehouse_code: string;
  lot_code: string;
}

interface Props {
  refreshSignal?: number;
  onSuccess?: () => void;
  onPendingCountChange?: (count: number) => void;
}

const InventorySalesReturnsTab: React.FC<Props> = ({
  refreshSignal = 0,
  onSuccess,
  onPendingCountChange,
}) => {
  const [returns, setReturns] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [serverSearched, setServerSearched] = useState(false);
  const [capInfo, setCapInfo] = useState<{ shown: number; total: number } | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('APPROVED');
  const [searchText, setSearchText] = useState('');

  const { canUpdate } = usePermission('INVENTORY');

  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [selectedReturn, setSelectedReturn] = useState<any>(null);
  const [receiveLines, setReceiveLines] = useState<ReceiveLineState[]>([]);
  const [receiveNote, setReceiveNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const fetchSeqRef = useRef(0);
  const onPendingCountChangeRef = useRef(onPendingCountChange);
  onPendingCountChangeRef.current = onPendingCountChange;

  const truncatedRef = useRef(false);
  const searchTextRef = useRef('');
  searchTextRef.current = searchText;

  const fetchReturns = async (search?: string) => {
    const searchTerm = (search || '').trim();
    const reqSeq = ++fetchSeqRef.current;
    setLoading(true);
    try {
      const res = await api.get(buildInventoryReturnsUrl(searchTerm));
      if (reqSeq !== fetchSeqRef.current) return;
      const list = Array.isArray(res.data?.items) ? res.data.items : Array.isArray(res.data) ? res.data : [];
      setReturns(list);
      setServerSearched(Boolean(searchTerm));
      truncatedRef.current = Boolean(res.data?.truncated);
      setCapInfo(res.data?.truncated ? { shown: list.length, total: Number(res.data.total) || list.length } : null);
      if (!searchTerm) {
        const pendingCount = list.filter((r: any) => r.status === 'APPROVED').length;
        onPendingCountChangeRef.current?.(pendingCount);
      }
    } catch (err: any) {
      if (reqSeq !== fetchSeqRef.current) return;
      message.error(
        err?.response?.data?.message || 'Lỗi tải danh sách hàng khách trả',
      );
    } finally {
      if (reqSeq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchReturns(searchTextRef.current);
  }, [refreshSignal]);

  // Khi danh sách bị cắt: tìm kiếm gọi lại API (debounce 400ms); xoá ô tìm → tải lại thường.
  useEffect(() => {
    const q = searchText.trim();
    if (!q && !serverSearched) return;
    if (q && !truncatedRef.current && !serverSearched) return;
    const t = setTimeout(() => fetchReturns(q), 400);
    return () => clearTimeout(t);
  }, [searchText]);

  const filtered = useMemo(
    () => filterInventoryReturns(returns, statusFilter, searchText, serverSearched),
    [returns, statusFilter, searchText, serverSearched],
  );

  const openReceiveModal = (record: any) => {
    setSelectedReturn(record);
    setReceiveNote('');
    setReceiveLines(
      (record.items || []).map((it: any) => ({
        id: it.id,
        issue_group_key: it.issue_group_key,
        sku: it.sku,
        product_name: it.product_name,
        is_combo: Boolean(it.is_combo),
        approved_quantity: Number(it.approved_quantity || 0),
        received_quantity: Number(it.approved_quantity || 0),
        quality_status: it.quality_status || 'GOOD',
        target_warehouse_code:
          it.target_warehouse_code ||
          getDefaultWarehouseForQuality(it.quality_status || 'GOOD'),
        lot_code: it.lot_code || '',
      })),
    );
    setReceiveModalOpen(true);
  };

  const updateLine = (id: number, patch: Partial<ReceiveLineState>) => {
    setReceiveLines((prev) =>
      prev.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    );
  };

  const confirmReceive = async () => {
    if (!selectedReturn) return;
    const err = validateReturnReceiveItems(receiveLines);
    if (err) {
      message.warning(err);
      return;
    }

    setSubmitting(true);
    try {
      const receiveKey = `recv_${selectedReturn.id}_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      await api.post(
        `/inventory/sales-returns/${selectedReturn.id}/receive`,
        {
          receive_request_key: receiveKey,
          note: receiveNote.trim() || undefined,
          items: receiveLines.map((l) => ({
            id: l.id,
            issue_group_key: l.issue_group_key,
            received_quantity: Number(l.received_quantity),
            quality_status: l.quality_status,
            target_warehouse_code: l.target_warehouse_code,
            lot_code: l.lot_code?.trim() || undefined,
          })),
        },
        { headers: { 'x-client-request-id': receiveKey } },
      );
      message.success(
        `Đã xác nhận nhập lại kho cho phiếu ${selectedReturn.return_code}!`,
      );
      setReceiveModalOpen(false);
      setSelectedReturn(null);
      fetchReturns();
      onSuccess?.();
    } catch (e: any) {
      message.error(
        e?.response?.data?.message || 'Lỗi xác nhận nhập lại hàng trả',
      );
    } finally {
      setSubmitting(false);
    }
  };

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
            placeholder="Tìm mã phiếu trả, mã SO, khách..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onPressEnter={() => { if (truncatedRef.current || serverSearched) fetchReturns(searchText); }}
            style={{ width: 250 }}
            allowClear
          />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            style={{ width: 230 }}
            options={[
              { label: 'Chờ nhập kho (Đã duyệt)', value: 'APPROVED' },
              { label: 'Đã nhập kho', value: 'RECEIVED' },
              { label: 'Tất cả (Đã duyệt / Đã nhập)', value: 'ALL' },
            ]}
          />
        </Space>
        <Button icon={<ReloadOutlined />} onClick={() => fetchReturns(searchText)} loading={loading}>
          Làm mới
        </Button>
      </div>

      {capInfo && (
        <div style={{ marginBottom: 8, color: '#8c8c8c' }}>
          Đang hiện {capInfo.shown}/{capInfo.total} (phiếu đang xử lý luôn hiện đủ, phiếu đã kết thúc hiện các phiếu mới nhất)
          <div style={{ fontSize: 12 }}>Tìm kiếm sẽ tra trên toàn bộ phiếu</div>
        </div>
      )}

      <Table
        dataSource={filtered}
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
                { title: 'SKU', dataIndex: 'sku', width: 140 },
                { title: 'Sản phẩm', dataIndex: 'product_name' },
                { title: 'SL duyệt', dataIndex: 'approved_quantity', align: 'center' as const, width: 90 },
                { title: 'SL thực nhận', dataIndex: 'received_quantity', align: 'center' as const, width: 100 },
                {
                  title: 'Tình trạng',
                  dataIndex: 'quality_status',
                  width: 160,
                  render: (q: string) =>
                    RETURN_QUALITY_OPTIONS.find((o) => o.value === q)?.label || q,
                },
                { title: 'Kho nhận', dataIndex: 'target_warehouse_code', width: 110 },
                { title: 'Lô', dataIndex: 'lot_code', width: 100, render: (v: string) => v || '-' },
              ]}
            />
          ),
        }}
        columns={[
          {
            title: 'Mã phiếu trả',
            dataIndex: 'return_code',
            width: 150,
            render: (t: string) => <b style={{ color: '#272F72' }}>{t}</b>,
          },
          {
            title: 'Đơn hàng / Khách hàng',
            width: 220,
            render: (_: any, r: any) => (
              <div>
                <Tag color="blue">{r.order_code}</Tag>
                <span style={{ fontSize: 12 }}>
                  {r.customer_name || 'Khách lẻ'}
                </span>
              </div>
            ),
          },
          {
            title: 'Trạng thái',
            dataIndex: 'status',
            width: 180,
            render: (status: SalesReturnStatus) => {
              const meta = RETURN_STATUS_META[status] || {
                label: status,
                color: 'default',
              };
              return <Tag color={meta.color}>{meta.label}</Tag>;
            },
          },
          {
            title: 'Lý do trả',
            dataIndex: 'reason',
          },
          {
            title: 'Người duyệt / Ngày duyệt',
            width: 170,
            render: (_: any, r: any) =>
              r.approved_at ? (
                <div style={{ fontSize: 12 }}>
                  <div>{r.approved_by_name || '-'}</div>
                  <div style={{ color: '#888' }}>
                    {formatVnDateTime(r.approved_at)}
                  </div>
                </div>
              ) : (
                '-'
              ),
          },
          {
            title: 'Thao tác',
            width: 180,
            align: 'center' as const,
            render: (_: any, r: any) =>
              r.status === 'APPROVED' && canUpdate ? (
                <Button
                  type="primary"
                  size="small"
                  icon={<CheckCircleOutlined />}
                  onClick={() => openReceiveModal(r)}
                >
                  Xác nhận nhập kho
                </Button>
              ) : r.status === 'RECEIVED' ? (
                <Tag color="green">
                  <InboxOutlined /> Đã nhập ({r.received_by_name || 'Kho'})
                </Tag>
              ) : null,
          },
        ]}
      />

      <Modal
        title={`Kho Xác Nhận Nhập Lại — ${selectedReturn?.return_code || ''}`}
        open={receiveModalOpen}
        onCancel={() => setReceiveModalOpen(false)}
        onOk={confirmReceive}
        confirmLoading={submitting}
        okText="Xác nhận nhập kho"
        cancelText="Đóng"
        width={950}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="Kiểm tra số lượng thực nhận, phân loại chất lượng và chọn kho nhập"
          description="Nếu thực nhận ít hơn số đã duyệt, phần chênh lệch còn lại sẽ được giải phóng để lập phiếu trả mới khi cần."
        />
        <Table
          dataSource={receiveLines}
          rowKey="id"
          size="small"
          pagination={false}
          style={{ marginBottom: 14 }}
          columns={[
            {
              title: 'SKU',
              dataIndex: 'sku',
              width: 150,
              render: (sku: string, r: ReceiveLineState) => (
                <div>
                  <b>{sku}</b>
                  {r.is_combo && (
                    <div>
                      <Tag color="purple">Combo đủ bộ</Tag>
                    </div>
                  )}
                </div>
              ),
            },
            {
              title: 'SL duyệt',
              dataIndex: 'approved_quantity',
              width: 85,
              align: 'center' as const,
            },
            {
              title: 'SL thực nhận',
              width: 115,
              align: 'center' as const,
              render: (_: any, r: ReceiveLineState) => (
                <InputNumber
                  min={0}
                  max={r.approved_quantity}
                  precision={r.is_combo ? 0 : 2}
                  value={r.received_quantity}
                  onChange={(val) =>
                    updateLine(r.id, { received_quantity: Number(val || 0) })
                  }
                  style={{ width: '100%' }}
                />
              ),
            },
            {
              title: 'Tình trạng thực tế',
              width: 190,
              render: (_: any, r: ReceiveLineState) => (
                <Select
                  value={r.quality_status}
                  style={{ width: '100%' }}
                  options={RETURN_QUALITY_OPTIONS.map((o) => ({
                    label: o.label,
                    value: o.value,
                  }))}
                  onChange={(val) =>
                    updateLine(r.id, {
                      quality_status: val,
                      target_warehouse_code: getDefaultWarehouseForQuality(val),
                    })
                  }
                />
              ),
            },
            {
              title: 'Kho đích',
              width: 185,
              render: (_: any, r: ReceiveLineState) => (
                <Select
                  value={r.target_warehouse_code}
                  style={{ width: '100%' }}
                  options={RETURN_WAREHOUSE_OPTIONS}
                  onChange={(val) =>
                    updateLine(r.id, { target_warehouse_code: val })
                  }
                />
              ),
            },
            {
              title: 'Mã lô (nếu có)',
              width: 120,
              render: (_: any, r: ReceiveLineState) => (
                <Input
                  value={r.lot_code}
                  placeholder="Mã lô..."
                  onChange={(e) =>
                    updateLine(r.id, { lot_code: e.target.value })
                  }
                />
              ),
            },
          ]}
        />
        <div>
          <div style={{ marginBottom: 4, fontWeight: 500 }}>
            Ghi chú kiểm nhận kho
          </div>
          <Input.TextArea
            rows={2}
            value={receiveNote}
            onChange={(e) => setReceiveNote(e.target.value)}
            placeholder="Ghi chú tình trạng bao bì, lý do nhận thiếu (nếu có)..."
          />
        </div>
      </Modal>
    </div>
  );
};

export default InventorySalesReturnsTab;
