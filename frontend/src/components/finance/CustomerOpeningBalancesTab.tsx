import { formatVnDate } from '../../utils/dateUtils';
import EmptyOptionsHint, { type OptionsState } from '../common/EmptyOptionsHint';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert, Button, DatePicker, Drawer, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tag, Typography, message,
} from 'antd';
import {
    DeleteOutlined, DollarOutlined, EditOutlined, FileExcelOutlined, PlusOutlined, ProfileOutlined, ReloadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import ExcelUploadModal from '../ExcelUploadModal';
import OpeningConversionDateCard from '../settings/OpeningConversionDateCard';
import { usePermission } from '../../hooks/usePermission';
import { formatCashAccountLabel, pickDefaultCashAccountId } from '../../utils/cashAccountHelpers';

const { Text } = Typography;

export interface CustomerOpeningBalanceRow {
    id: number;
    customer_id: number;
    customer_code: string | null;
    customer_name: string | null;
    code: string;
    amount: number;
    paid_amount: number;
    remaining_amount: number;
    as_of_date: string;
    document: string | null;
    note: string | null;
}

interface LedgerRow {
    date: string;
    kind: 'OPENING' | 'ORDER' | 'RETURN' | 'RECEIPT' | 'REFUND' | 'CREDIT_OFFSET' | 'CREDIT_OFFSET_REVERSAL' | 'RETURN_CREDIT';
    ref_code: string;
    description: string;
    debit: number;
    credit: number;
    balance: number;
}

interface LedgerData {
    customer: { id: number; code: string; name: string };
    opening_balance: number;
    total_debit: number;
    total_credit: number;
    closing_balance: number;
    rows: LedgerRow[];
}

interface OverlapOrder {
    order_code: string;
    order_date: string;
    outstanding: number;
}

interface Props {
    customerState?: OptionsState;
    customers: Array<{ id: number; name: string; code?: string }>;
    cashAccounts: any[];
    canCreate: boolean;
    canUpdate: boolean;
    canDelete: boolean;
    onChanged?: () => void;
}

const money = (v: number) => `${Number(v || 0).toLocaleString('vi-VN')} đ`;
const newRequestKey = () => `ob-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const KIND_LABEL: Record<LedgerRow['kind'], { text: string; color: string }> = {
    OPENING: { text: 'Đầu kỳ', color: 'purple' },
    ORDER: { text: 'Đơn bán', color: 'blue' },
    RETURN: { text: 'Trả hàng', color: 'cyan' },
    RECEIPT: { text: 'Phiếu thu', color: 'green' },
    REFUND: { text: 'Hoàn tiền', color: 'orange' },
    CREDIT_OFFSET: { text: 'Cấn trừ Credit', color: 'green' },
    CREDIT_OFFSET_REVERSAL: { text: 'Đảo cấn trừ', color: 'orange' },
    RETURN_CREDIT: { text: 'Credit trả hàng', color: 'orange' },
};

const CustomerOpeningBalancesTab: React.FC<Props> = ({ customers, customerState, cashAccounts, canCreate, canUpdate, canDelete, onChanged }) => {
    const [rows, setRows] = useState<CustomerOpeningBalanceRow[]>([]);
    const [loading, setLoading] = useState(false);
    const [editOpen, setEditOpen] = useState(false);
    const [editing, setEditing] = useState<CustomerOpeningBalanceRow | null>(null);
    const [saving, setSaving] = useState(false);
    const [requestKey, setRequestKey] = useState(newRequestKey());
    const [importOpen, setImportOpen] = useState(false);
    const { canUpdate: canSetConversionDate } = usePermission('SYSTEM');
    const [receiptKey, setReceiptKey] = useState(newRequestKey);
    const [receiptFor, setReceiptFor] = useState<CustomerOpeningBalanceRow | null>(null);
    const [ledger, setLedger] = useState<LedgerData | null>(null);
    const [ledgerLoading, setLedgerLoading] = useState(false);
    const [conversionDate, setConversionDate] = useState<string | null>(null);
    const [form] = Form.useForm();
    const [receiptForm] = Form.useForm();

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [res, setting] = await Promise.all([
                api.get('/customer-debts/opening-balances'),
                api.get('/customer-debts/conversion-date').catch(() => null),
            ]);
            setRows(Array.isArray(res.data) ? res.data : []);
            setConversionDate(setting?.data?.date ?? null);
        } catch {
            message.error('Không tải được danh sách công nợ đầu kỳ');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const totals = useMemo(() => rows.reduce(
        (acc, r) => ({ amount: acc.amount + Number(r.amount || 0), remaining: acc.remaining + Number(r.remaining_amount || 0) }),
        { amount: 0, remaining: 0 },
    ), [rows]);

    const openEdit = (row?: CustomerOpeningBalanceRow) => {
        setEditing(row ?? null);
        setRequestKey(newRequestKey());
        form.resetFields();
        form.setFieldsValue(row ? {
            customer_id: row.customer_id,
            amount: Number(row.amount),
            document: row.document,
            note: row.note,
        } : {});
        setEditOpen(true);
    };

    const handleSave = async (values: any, confirmNoOverlap = false) => {
        setSaving(true);
        try {
            const res = await api.put(`/customer-debts/opening-balances/${values.customer_id}`, {
                amount: values.amount,
                document: values.document || null,
                note: values.note || null,
                request_key: requestKey,
                operation: editing ? 'update' : 'create',
                ...(confirmNoOverlap ? { confirm_no_overlap: true } : {}),
            });
            message.success(res?.data?.kind === 'OPENING_CREDIT'
                ? 'Đã ghi Credit đầu kỳ (khách trả trước)'
                : 'Đã lưu công nợ đầu kỳ');
            setEditOpen(false);
            await load();
            onChanged?.();
        } catch (e: any) {
            const data = e?.response?.data;
            if (e?.response?.status === 409 && data?.code === 'OPENING_OVERLAP_UNCONFIRMED' && Array.isArray(data?.orders)) {
                confirmOverlap(values, data.orders);
                return;
            }
            message.error(data?.message || 'Lỗi lưu công nợ đầu kỳ');
        } finally {
            setSaving(false);
        }
    };

    const confirmOverlap = (values: any, orders: OverlapOrder[]) => {
        Modal.confirm({
            title: 'Khách còn đơn bán chưa thu đến ngày chuyển đổi',
            width: 640,
            content: (
                <div>
                    <p>Các đơn dưới đây đã có trong hệ thống và còn phải thu. Xác nhận số đầu kỳ đang nhập không bao gồm các đơn này để tránh tính nợ hai lần.</p>
                    <Table
                        rowKey="order_code"
                        size="small"
                        pagination={false}
                        dataSource={orders}
                        columns={[
                            { title: 'Mã đơn', dataIndex: 'order_code' },
                            { title: 'Ngày', dataIndex: 'order_date', render: (v: string) => formatVnDate(v) },
                            { title: 'Còn phải thu', dataIndex: 'outstanding', align: 'right' as const, render: money },
                        ]}
                    />
                </div>
            ),
            okText: 'Xác nhận không trùng',
            cancelText: 'Huỷ',
            onOk: () => handleSave(values, true),
        });
    };

    const handleDelete = async (row: CustomerOpeningBalanceRow) => {
        try {
            await api.delete(`/customer-debts/opening-balances/${row.customer_id}`);
            message.success('Đã xoá công nợ đầu kỳ');
            await load();
            onChanged?.();
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Không xoá được công nợ đầu kỳ');
        }
    };

    const openReceipt = (row: CustomerOpeningBalanceRow) => {
        setReceiptFor(row);
        setReceiptKey(newRequestKey());
        receiptForm.resetFields();
        receiptForm.setFieldsValue({
            amount: Number(row.remaining_amount),
            date: dayjs(),
            cash_account_id: pickDefaultCashAccountId(cashAccounts),
        });
    };

    const handleReceipt = async (values: any) => {
        if (!receiptFor) return;
        setSaving(true);
        try {
            await api.post('/finance/opening-balances/' + receiptFor.id + '/receipts', {
                client_request_id: receiptKey,
                amount: values.amount,
                date: values.date.format('YYYY-MM-DD'),
                cash_account_id: values.cash_account_id,
                description: values.description || `Thu công nợ đầu kỳ ${receiptFor.code}`,
            });
            message.success('Đã lập phiếu thu công nợ đầu kỳ');
            setReceiptFor(null);
            await load();
            onChanged?.();
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Lỗi lập phiếu thu');
        } finally {
            setSaving(false);
        }
    };

    const openLedger = async (customerId: number) => {
        setLedgerLoading(true);
        setLedger(null);
        try {
            const res = await api.get(`/customer-debts/${customerId}/ledger`);
            setLedger(res.data);
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Không tải được sổ chi tiết công nợ');
        } finally {
            setLedgerLoading(false);
        }
    };

    const columns = [
        { title: 'Mã KH', dataIndex: 'customer_code', key: 'customer_code', width: 110 },
        { title: 'Khách hàng', dataIndex: 'customer_name', key: 'customer_name' },
        { title: 'Mã đầu kỳ', dataIndex: 'code', key: 'code', width: 110 },
        { title: 'Ngày chuyển đổi', dataIndex: 'as_of_date', key: 'as_of_date', width: 130, render: (v: string) => dayjs(v).format('DD/MM/YYYY') },
        { title: 'Số đầu kỳ', dataIndex: 'amount', key: 'amount', align: 'right' as const, render: money },
        { title: 'Đã thu', dataIndex: 'paid_amount', key: 'paid_amount', align: 'right' as const, render: money },
        {
            title: 'Còn phải thu', dataIndex: 'remaining_amount', key: 'remaining_amount', align: 'right' as const,
            render: (v: number) => <Text strong type={v > 0 ? 'danger' : undefined}>{money(v)}</Text>,
        },
        { title: 'Chứng từ', dataIndex: 'document', key: 'document', ellipsis: true },
        {
            title: 'Thao tác', key: 'act', width: 190, align: 'center' as const,
            render: (_: any, row: CustomerOpeningBalanceRow) => {
                const locked = Number(row.paid_amount) > 0;
                return (
                    <Space size={4}>
                        <Button size="small" icon={<ProfileOutlined />} title="Sổ chi tiết công nợ" onClick={() => openLedger(row.customer_id)} />
                        {canCreate && row.remaining_amount > 0 && (
                            <Button size="small" icon={<DollarOutlined />} title="Lập phiếu thu" onClick={() => openReceipt(row)} />
                        )}
                        {canUpdate && (
                            <Button size="small" icon={<EditOutlined />} disabled={locked}
                                title={locked ? 'Đã có phiếu thu, không sửa được' : 'Sửa'} onClick={() => openEdit(row)} />
                        )}
                        {canDelete && (
                            <Popconfirm title="Xoá công nợ đầu kỳ của khách này?" disabled={locked} onConfirm={() => handleDelete(row)}>
                                <Button size="small" danger icon={<DeleteOutlined />} disabled={locked}
                                    title={locked ? 'Đã có phiếu thu, không xoá được' : 'Xoá'} />
                            </Popconfirm>
                        )}
                    </Space>
                );
            },
        },
    ];

    return (
        <div>
            <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message="Mỗi khách hàng chỉ có một khoản công nợ đầu kỳ. Để điều chỉnh qua Excel, điền UPDATE vào cột Operation."
                description="Khoản đầu kỳ được cộng vào công nợ phải thu, sổ chi tiết công nợ khách và báo cáo tuổi nợ. Khi đã có phiếu thu cho khoản đầu kỳ thì không sửa/xoá được."
            />
            {!conversionDate && !loading && (
                <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="Chưa cấu hình ngày chuyển đổi số dư đầu kỳ, nên chưa nhập được công nợ đầu kỳ (nhập tay hay Excel)."
                    description={canSetConversionDate
                        ? 'Chọn ngày chuyển đổi ngay bên dưới rồi bấm Lưu. Có thể khoá ngày sau khi đã nhập xong số dư.'
                        : 'Nhờ người có quyền sửa Cài đặt hệ thống thiết lập ở mục Cài đặt hệ thống → Quy trình & dòng tiền → Ngày Chuyển Đổi Số Dư Đầu Kỳ.'}
                />
            )}
            {!conversionDate && !loading && canSetConversionDate && (
                <OpeningConversionDateCard onChanged={() => load()} />
            )}
            <Space style={{ marginBottom: 12 }} wrap>
                {canCreate && (
                    <Button type="primary" icon={<PlusOutlined />} disabled={!conversionDate} onClick={() => openEdit()}>
                        Nhập công nợ đầu kỳ
                    </Button>
                )}
                {(canCreate || canUpdate) && (
                    <Button icon={<FileExcelOutlined />} disabled={!conversionDate} onClick={() => setImportOpen(true)}>
                        Nhập từ Excel
                    </Button>
                )}
                <Button icon={<ReloadOutlined />} onClick={load}>Tải lại</Button>
                <Text type="secondary">
                    Tổng đầu kỳ: <Text strong>{money(totals.amount)}</Text> — Còn phải thu: <Text strong type="danger">{money(totals.remaining)}</Text>
                </Text>
            </Space>
            <Table rowKey="id" size="small" loading={loading} dataSource={rows} columns={columns} pagination={{ pageSize: 20 }} />

            <Modal
                title={editing ? `Sửa công nợ đầu kỳ ${editing.code}` : 'Nhập công nợ đầu kỳ khách hàng'}
                open={editOpen}
                onCancel={() => setEditOpen(false)}
                onOk={() => form.submit()}
                confirmLoading={saving}
                okText="Lưu"
                destroyOnClose
            >
                <Form form={form} layout="vertical" onFinish={values => handleSave(values)}>
                    <Form.Item name="customer_id" label="Khách hàng" rules={[{ required: true, message: 'Chọn khách hàng' }]}>
                        <Select
                            showSearch
                            notFoundContent={<EmptyOptionsHint {...customerState} hasOptions={customers.length > 0} label="khách hàng" to="/customers" />}
                            disabled={!!editing}
                            optionFilterProp="label"
                            options={customers.map(c => ({ value: c.id, label: c.code ? `${c.code} - ${c.name}` : c.name }))}
                            placeholder="Chọn khách hàng"
                        />
                    </Form.Item>
                    <Form.Item
                        name="amount"
                        label="Số dư phải thu đầu kỳ"
                        extra={editing ? undefined : 'Nhập số âm nếu khách đã trả trước ở hệ thống cũ: hệ thống ghi thành Credit đầu kỳ của khách.'}
                        rules={[
                            { required: true, message: 'Nhập số tiền' },
                            { validator: (_, v) => (Number(v) === 0 ? Promise.reject(new Error('Số tiền phải khác 0')) : Promise.resolve()) },
                        ]}
                    >
                        <InputNumber min={editing ? 0.01 : undefined} precision={2} style={{ width: '100%' }}
                            formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}
                            parser={v => Number(String(v || '').replace(/\./g, '').replace(',', '.')) as any} />
                    </Form.Item>
                    <Form.Item label="Ngày chuyển đổi (theo Cài đặt hệ thống)">
                        <Text strong>{conversionDate ? dayjs(conversionDate).format('DD/MM/YYYY') : 'Chưa cấu hình'}</Text>
                    </Form.Item>
                    <Form.Item name="document" label="Chứng từ đối chiếu" rules={[{ max: 250 }]}>
                        <Input placeholder="VD: Biên bản đối chiếu công nợ số ..." />
                    </Form.Item>
                    <Form.Item name="note" label="Ghi chú">
                        <Input.TextArea rows={2} />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                title={receiptFor ? `Thu công nợ đầu kỳ ${receiptFor.code} — ${receiptFor.customer_name || ''}` : ''}
                open={!!receiptFor}
                onCancel={() => setReceiptFor(null)}
                onOk={() => receiptForm.submit()}
                confirmLoading={saving}
                okText="Lập phiếu thu"
                destroyOnClose
            >
                <Form form={receiptForm} layout="vertical" onFinish={handleReceipt}>
                    <Form.Item name="amount" label={`Số tiền thu (còn phải thu ${money(receiptFor?.remaining_amount || 0)})`}
                        rules={[{ required: true, message: 'Nhập số tiền' }]}>
                        <InputNumber min={0.01} max={Number(receiptFor?.remaining_amount || 0)} precision={2} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item name="date" label="Ngày thu" rules={[{ required: true }]}>
                        <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item name="cash_account_id" label="Quỹ / Tài khoản nhận" rules={[{ required: true, message: 'Chọn quỹ' }]}>
                        <Select options={cashAccounts
                            .filter((a: any) => a.is_active !== false && !a.is_system && a.type !== 'UNCLASSIFIED')
                            .map((a: any) => ({ value: a.id, label: formatCashAccountLabel(a) }))} />
                    </Form.Item>
                    <Form.Item name="description" label="Diễn giải">
                        <Input placeholder={receiptFor ? `Thu công nợ đầu kỳ ${receiptFor.code}` : ''} />
                    </Form.Item>
                </Form>
            </Modal>

            <Drawer
                title={ledger ? `Sổ chi tiết công nợ — ${ledger.customer.code} ${ledger.customer.name}` : 'Sổ chi tiết công nợ'}
                width={820}
                open={ledgerLoading || !!ledger}
                onClose={() => setLedger(null)}
            >
                <Table
                    rowKey={(r, i) => `${r.kind}-${r.ref_code}-${i}`}
                    size="small"
                    loading={ledgerLoading}
                    dataSource={ledger?.rows || []}
                    pagination={false}
                    columns={[
                        { title: 'Ngày', dataIndex: 'date', width: 100, render: (v: string) => dayjs(v).format('DD/MM/YYYY') },
                        { title: 'Loại', dataIndex: 'kind', width: 95, render: (k: LedgerRow['kind']) => <Tag color={KIND_LABEL[k]?.color}>{KIND_LABEL[k]?.text || k}</Tag> },
                        { title: 'Chứng từ', dataIndex: 'ref_code', width: 120 },
                        { title: 'Diễn giải', dataIndex: 'description', ellipsis: true },
                        { title: 'Phát sinh nợ', dataIndex: 'debit', align: 'right' as const, render: (v: number) => (v ? money(v) : '') },
                        { title: 'Phát sinh có', dataIndex: 'credit', align: 'right' as const, render: (v: number) => (v ? money(v) : '') },
                        { title: 'Số dư', dataIndex: 'balance', align: 'right' as const, render: money },
                    ]}
                    summary={() => ledger ? (
                        <Table.Summary.Row>
                            <Table.Summary.Cell index={0} colSpan={4}><Text strong>Cộng phát sinh / Số dư cuối</Text></Table.Summary.Cell>
                            <Table.Summary.Cell index={4} align="right"><Text strong>{money(ledger.total_debit)}</Text></Table.Summary.Cell>
                            <Table.Summary.Cell index={5} align="right"><Text strong>{money(ledger.total_credit)}</Text></Table.Summary.Cell>
                            <Table.Summary.Cell index={6} align="right"><Text strong>{money(ledger.closing_balance)}</Text></Table.Summary.Cell>
                        </Table.Summary.Row>
                    ) : null}
                />
            </Drawer>

            <ExcelUploadModal
                open={importOpen}
                onClose={() => setImportOpen(false)}
                onSuccess={() => { load(); onChanged?.(); }}
                type="customer-opening-balances"
                title="Nhập công nợ đầu kỳ khách hàng từ Excel"
            />
        </div>
    );
};

export default CustomerOpeningBalancesTab;
