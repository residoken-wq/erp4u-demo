import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Col, Form, Popconfirm, Row, Select, Space, Switch, Table, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import api from '../utils/api';
import { qcAssignmentPayload, qcErrorMessage, qcOptions, QC_LEVELS, QC_TARGETS } from '../utils/qcTemplate';
import type { QcAssignment, QcAssignmentForm } from '../utils/qcTemplate';

interface LookupRow {
    id: number;
    name: string;
    code?: string;
    category?: string | null;
}

type LookupName = 'materials' | 'products' | 'categories' | 'suppliers';
const lookupNames: LookupName[] = ['materials', 'products', 'categories', 'suppliers'];
const lookupByTarget = {
    MATERIAL: 'materials',
    PRODUCT: 'products',
    PRODUCT_CATEGORY: 'categories',
    SUPPLIER: 'suppliers',
} as const;
const required = { required: true, message: 'Vui lòng chọn một đối tượng.' };

function lookupLabel(row: LookupRow) {
    return row.code ? `${row.code} — ${row.name}` : row.name;
}

function lookupOptions(rows: LookupRow[]) {
    return rows.map(row => ({ value: row.id, label: lookupLabel(row) }));
}

export default function QcTemplateAssignments({ templateId, canUpdate }: { templateId: number; canUpdate: boolean }) {
    const [form] = Form.useForm<QcAssignmentForm & { with_supplier?: boolean }>();
    const [assignments, setAssignments] = useState<QcAssignment[]>([]);
    const [lookups, setLookups] = useState<Record<LookupName, LookupRow[]>>({
        materials: [], products: [], categories: [], suppliers: [],
    });
    const [loading, setLoading] = useState(true);
    const [lookupLoading, setLookupLoading] = useState(true);
    const [listError, setListError] = useState('');
    const [lookupError, setLookupError] = useState(false);
    const [saving, setSaving] = useState(false);
    const targetType = Form.useWatch('target_type', form) ?? 'MATERIAL';
    const isItem = targetType === 'MATERIAL' || targetType === 'PRODUCT';
    const withSupplier = Form.useWatch('with_supplier', form);

    const loadList = useCallback(async (signal?: AbortSignal) => {
        setLoading(true);
        setListError('');
        try {
            const { data } = await api.get<QcAssignment[]>('/qc/template-assignments', { signal });
            if (!signal?.aborted) setAssignments(data.filter(row => row.template_id === templateId));
        } catch (error) {
            if (!signal?.aborted) setListError(qcErrorMessage(error, 'Không tải được danh sách gán bộ tiêu chí.'));
        } finally {
            if (!signal?.aborted) setLoading(false);
        }
    }, [templateId]);

    const loadLookups = useCallback(async (signal?: AbortSignal) => {
        setLookupLoading(true);
        setLookupError(false);
        const results = await Promise.allSettled([
            api.get<LookupRow[]>('/lookups/materials', { signal }),
            api.get<LookupRow[]>('/lookups/products', { signal }),
            api.get<LookupRow[]>('/lookups/categories', { signal }),
            api.get<LookupRow[]>('/lookups/suppliers', { signal }),
        ]);
        if (signal?.aborted) return;
        setLookups(current => {
            const next = { ...current };
            results.forEach((result, index) => {
                if (result.status === 'fulfilled') next[lookupNames[index]] = result.value.data;
            });
            return next;
        });
        setLookupError(results.some(result => result.status === 'rejected'));
        setLookupLoading(false);
    }, []);

    useEffect(() => {
        const request = new AbortController();
        void loadList(request.signal);
        void loadLookups(request.signal);
        return () => request.abort();
    }, [loadList, loadLookups]);

    const add = async (values: QcAssignmentForm & { with_supplier?: boolean }) => {
        if (!canUpdate || saving || loading || listError) return;
        setSaving(true);
        try {
            const combined = (values.target_type === 'MATERIAL' || values.target_type === 'PRODUCT') && !!values.with_supplier;
            const { data } = await api.post<QcAssignment>('/qc/template-assignments', qcAssignmentPayload(templateId, values, combined));
            setAssignments(current => [...current, data]);
            form.resetFields();
            message.success('Đã gán bộ tiêu chí QC.');
        } catch (error) {
            message.error(qcErrorMessage(error, 'Không gán được bộ tiêu chí QC.'));
        } finally {
            setSaving(false);
        }
    };

    const remove = async (id: number) => {
        if (!canUpdate || saving || loading || listError) return;
        setSaving(true);
        try {
            await api.delete(`/qc/template-assignments/${id}`);
            setAssignments(current => current.filter(row => row.id !== id));
            message.success('Đã xóa gán bộ tiêu chí QC.');
        } catch (error) {
            message.error(qcErrorMessage(error, 'Không xóa được gán bộ tiêu chí QC.'));
        } finally {
            setSaving(false);
        }
    };

    const materialGroups = Array.from(new Set(lookups.materials.map(row => row.category).filter((value): value is string => !!value)))
        .sort((a, b) => a.localeCompare(b, 'vi'))
        .map(value => ({ value, label: value }));
    const targetOptions = targetType === 'MATERIAL_CATEGORY' ? materialGroups : lookupOptions(lookups[lookupByTarget[targetType]]);
    const targetLabel = (row: QcAssignment) => {
        if (row.target_type === 'MATERIAL_CATEGORY') return row.target_key;
        const target = lookups[lookupByTarget[row.target_type]].find(item => item.id === row.target_id);
        return target ? lookupLabel(target) : `#${row.target_id}`;
    };
    const columns: ColumnsType<QcAssignment> = [
        { title: 'Loại đối tượng', render: (_, row) => QC_TARGETS[row.target_type] },
        { title: 'Đối tượng', render: (_, row) => targetLabel(row) },
        {
            title: 'NCC kèm theo',
            render: (_, row) => row.supplier_id
                ? lookups.suppliers.find(supplier => supplier.id === row.supplier_id)?.name ?? `#${row.supplier_id}`
                : '—',
        },
        { title: 'Mức kiểm ghi đè', render: (_, row) => row.inspection_level_override ?? 'Theo bộ tiêu chí' },
    ];
    if (canUpdate) {
        columns.push({
            title: 'Thao tác',
            render: (_, row) => (
                <Popconfirm title="Xóa gán bộ tiêu chí này?" okText="Xóa gán" cancelText="Hủy"
                    disabled={saving || loading || !!listError} onConfirm={() => remove(row.id)}>
                    <Button danger type="link" icon={<DeleteOutlined />} disabled={saving || loading || !!listError}>Xóa gán</Button>
                </Popconfirm>
            ),
        });
    }

    return (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {listError && <Alert type="error" showIcon message={listError}
                action={<Button size="small" onClick={() => void loadList()}>Tải lại</Button>} />}
            {lookupError && <Alert type="warning" showIcon message="Không tải được một số danh mục đối tượng."
                action={<Button size="small" onClick={() => void loadLookups()}>Tải lại</Button>} />}
            {canUpdate && (
                <Form form={form} layout="vertical" initialValues={{ target_type: 'MATERIAL', with_supplier: false }}
                    onFinish={add} disabled={saving || loading || !!listError}>
                    <Row gutter={12}>
                        <Col xs={24} sm={8}>
                            <Form.Item name="target_type" label="Loại đối tượng">
                                <Select options={qcOptions(QC_TARGETS)} onChange={() => {
                                    form.setFieldsValue({ target: undefined, with_supplier: false, supplier_id: undefined });
                                }} />
                            </Form.Item>
                        </Col>
                        <Col xs={24} sm={8}>
                            <Form.Item name="target" label={QC_TARGETS[targetType]} rules={[required]}>
                                <Select<number | string> showSearch optionFilterProp="label" options={targetOptions} loading={lookupLoading} />
                            </Form.Item>
                        </Col>
                        <Col xs={24} sm={8}>
                            <Form.Item name="inspection_level_override" label="Mức kiểm ghi đè">
                                <Select allowClear placeholder="Theo bộ tiêu chí" options={QC_LEVELS.map(value => ({ value, label: value }))} />
                            </Form.Item>
                        </Col>
                        {isItem && (
                            <Col xs={24} sm={8}>
                                <Form.Item name="with_supplier" label="Gán kèm nhà cung cấp" valuePropName="checked">
                                    <Switch />
                                </Form.Item>
                            </Col>
                        )}
                        {isItem && withSupplier && (
                            <Col xs={24} sm={16}>
                                <Form.Item name="supplier_id" label="Nhà cung cấp kèm theo" rules={[required]} preserve={false}>
                                    <Select showSearch optionFilterProp="label" options={lookupOptions(lookups.suppliers)} loading={lookupLoading} />
                                </Form.Item>
                            </Col>
                        )}
                    </Row>
                    <Button htmlType="submit" type="primary" icon={<PlusOutlined />} loading={saving}>Thêm gán</Button>
                </Form>
            )}
            <Table rowKey="id" size="small" loading={loading} columns={columns} dataSource={assignments}
                scroll={{ x: 'max-content' }} locale={{ emptyText: 'Chưa có đối tượng áp dụng' }} />
        </Space>
    );
}
