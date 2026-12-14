import { useState } from 'react';
import { Button, Col, Drawer, Form, Input, InputNumber, Row, Select, Space, Switch, Tabs, Tooltip, message } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import api from '../utils/api';
import {
    formatQcNumber, qcErrorMessage, qcOptions, qcTemplateForm, qcTemplatePayload, validateQcPercent,
    QC_AQL_VALUES, QC_CHECK_TYPES, QC_LEVELS, QC_METHODS, QC_SCOPES, QC_SEVERITIES,
} from '../utils/qcTemplate';
import type { QcTemplate, QcTemplateForm } from '../utils/qcTemplate';
import QcTemplateAssignments from './QcTemplateAssignments';

const levelHelp = 'Mức chung II là mức thông dụng. Mức I cho cỡ mẫu nhỏ hơn, mức III cho cỡ mẫu lớn hơn. S-1 đến S-4 là mức đặc biệt dùng khi cần cỡ mẫu nhỏ.';
const levels = QC_LEVELS.map(value => ({ value, label: value }));
const aqlOptions = QC_AQL_VALUES.map(value => ({ value, label: formatQcNumber(value) }));
const requiredText = { required: true, whitespace: true, message: 'Vui lòng nhập nội dung.' };
const requiredChoice = { required: true, message: 'Vui lòng chọn một giá trị.' };

interface Props {
    template?: QcTemplate;
    canUpdate: boolean;
    onClose: () => void;
    onSaved: () => void;
}

export default function QcTemplateDrawer({ template, canUpdate, onClose, onSaved }: Props) {
    const [form] = Form.useForm<QcTemplateForm>();
    const [id, setId] = useState(template?.id);
    const [saving, setSaving] = useState(false);
    const [tab, setTab] = useState('criteria');
    const method = Form.useWatch('sampling_method', form) ?? template?.sampling_method ?? 'AQL';
    const active = Form.useWatch('is_active', form) ?? template?.is_active ?? true;

    const save = async (values: QcTemplateForm) => {
        if (!canUpdate || saving) return;
        setSaving(true);
        try {
            const payload = qcTemplatePayload(values);
            const { data } = id
                ? await api.put<QcTemplate>(`/qc/templates/${id}`, payload)
                : await api.post<QcTemplate>('/qc/templates', payload);
            setId(data.id);
            form.setFieldsValue(qcTemplateForm(data));
            message.success('Đã lưu bộ tiêu chí QC.');
            onSaved();
        } catch (error) {
            message.error(qcErrorMessage(error, 'Không lưu được bộ tiêu chí QC.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Drawer open width="min(920px, 100vw)" title={id ? 'Bộ tiêu chí QC' : 'Tạo bộ tiêu chí QC'}
            onClose={() => { if (!saving) onClose(); }}>
            <Tabs activeKey={tab} onChange={setTab} items={[
                {
                    key: 'criteria',
                    label: 'Bộ tiêu chí',
                    children: (
                        <Form form={form} layout="vertical" initialValues={qcTemplateForm(template)}
                            disabled={!canUpdate || saving} onFinish={save}>
                            <Row gutter={16}>
                                <Col xs={24} sm={8}><Form.Item name="code" label="Mã" rules={[requiredText]}><Input /></Form.Item></Col>
                                <Col xs={24} sm={16}><Form.Item name="name" label="Tên" rules={[requiredText]}><Input /></Form.Item></Col>
                                <Col xs={24} sm={8}>
                                    <Form.Item name="scope" label="Loại phiếu" rules={[requiredChoice]}>
                                        <Select options={qcOptions(QC_SCOPES)} />
                                    </Form.Item>
                                </Col>
                                <Col xs={24} sm={8}>
                                    <Form.Item name="sampling_method" label="Phương pháp" rules={[requiredChoice]}>
                                        <Select options={qcOptions(QC_METHODS)} />
                                    </Form.Item>
                                </Col>
                                <Col xs={24} sm={8} style={method === 'AQL' ? undefined : { display: 'none' }}>
                                    <Form.Item name="inspection_level" label="Mức kiểm" tooltip={levelHelp} rules={[requiredChoice]}>
                                        <Select options={levels} />
                                    </Form.Item>
                                </Col>
                                <Col xs={24} sm={8} style={method === 'FIXED_PERCENT' ? undefined : { display: 'none' }}>
                                    <Form.Item name="fixed_percent" label="Tỉ lệ lấy mẫu (%)" rules={method === 'FIXED_PERCENT' ? [
                                        { required: true, message: 'Vui lòng nhập tỉ lệ lấy mẫu.' },
                                        { validator: (_, value) => value == null || validateQcPercent(value)
                                            ? Promise.resolve()
                                            : Promise.reject(new Error('Nhập từ 0 đến 100, tối đa hai chữ số thập phân.')) },
                                    ] : []}>
                                        <InputNumber min={0} max={100} style={{ width: '100%' }} />
                                    </Form.Item>
                                </Col>
                                {(['aql_critical', 'aql_major', 'aql_minor'] as const).map((field, index) => (
                                    <Col key={field} xs={24} sm={8} style={method === 'AQL' ? undefined : { display: 'none' }}>
                                        <Form.Item name={field} label={['AQL nghiêm trọng', 'AQL nặng', 'AQL nhẹ'][index]} rules={[requiredChoice]}>
                                            <Select options={aqlOptions} />
                                        </Form.Item>
                                    </Col>
                                ))}
                                <Col xs={12} sm={8}>
                                    <Form.Item name="is_active" label="Đang dùng" valuePropName="checked">
                                        <Switch onChange={checked => { if (!checked) form.setFieldValue('is_default', false); }} />
                                    </Form.Item>
                                </Col>
                                <Col xs={12} sm={8}>
                                    <Form.Item name="is_default" label="Mặc định" valuePropName="checked"
                                        tooltip="Khi lưu bộ mặc định, bộ mặc định trước đó của cùng loại phiếu sẽ được bỏ đánh dấu.">
                                        <Switch disabled={!canUpdate || saving || !active} />
                                    </Form.Item>
                                </Col>
                            </Row>
                            <Form.List name="criteria">
                                {(fields, { add, move, remove }) => (
                                    <Space direction="vertical" style={{ width: '100%' }}>
                                        {fields.map(({ key, name }) => (
                                            <fieldset key={key} style={{ border: '1px solid #ddd', borderRadius: 8, padding: '0 12px' }}>
                                                <legend>Tiêu chí {name + 1}</legend>
                                                <Row gutter={12}>
                                                    <Col xs={24} sm={8}>
                                                        <Form.Item name={[name, 'name']} label="Tên tiêu chí" rules={[requiredText]}><Input /></Form.Item>
                                                    </Col>
                                                    <Col xs={12} sm={8}>
                                                        <Form.Item name={[name, 'check_type']} label="Kiểu kiểm" rules={[requiredChoice]}>
                                                            <Select options={qcOptions(QC_CHECK_TYPES)} />
                                                        </Form.Item>
                                                    </Col>
                                                    <Col xs={12} sm={8}>
                                                        <Form.Item name={[name, 'default_severity']} label="Mức lỗi mặc định" rules={[requiredChoice]}>
                                                            <Select options={qcOptions(QC_SEVERITIES)} />
                                                        </Form.Item>
                                                    </Col>
                                                    <Col xs={24} sm={9}>
                                                        <Form.Item name={[name, 'spec']} label="Quy cách"><Input /></Form.Item>
                                                    </Col>
                                                    <Col xs={24} sm={9}>
                                                        <Form.Item name={[name, 'tolerance']} label="Dung sai"><Input /></Form.Item>
                                                    </Col>
                                                    <Col xs={24} sm={6}>
                                                        <Form.Item name={[name, 'is_required']} label="Bắt buộc" valuePropName="checked"><Switch /></Form.Item>
                                                    </Col>
                                                </Row>
                                                {canUpdate && (
                                                    <Space style={{ marginBottom: 12 }}>
                                                        <Tooltip title="Chuyển lên"><Button aria-label="Chuyển lên" icon={<ArrowUpOutlined />}
                                                            disabled={saving || name === 0} onClick={() => move(name, name - 1)} /></Tooltip>
                                                        <Tooltip title="Chuyển xuống"><Button aria-label="Chuyển xuống" icon={<ArrowDownOutlined />}
                                                            disabled={saving || name === fields.length - 1} onClick={() => move(name, name + 1)} /></Tooltip>
                                                        <Button danger icon={<DeleteOutlined />} onClick={() => remove(name)}>Xóa tiêu chí</Button>
                                                    </Space>
                                                )}
                                            </fieldset>
                                        ))}
                                        {canUpdate && <Button icon={<PlusOutlined />}
                                            onClick={() => add({ check_type: 'VISUAL', default_severity: 'MINOR', is_required: true })}>Thêm tiêu chí</Button>}
                                    </Space>
                                )}
                            </Form.List>
                            {canUpdate && <Button type="primary" htmlType="submit" loading={saving} disabled={saving}
                                style={{ marginTop: 16 }}>Lưu bộ tiêu chí</Button>}
                        </Form>
                    ),
                },
                {
                    key: 'assignments',
                    label: 'Áp dụng cho',
                    disabled: saving,
                    children: id
                        ? <QcTemplateAssignments templateId={id} canUpdate={canUpdate} />
                        : <p>Lưu bộ tiêu chí để gán đối tượng áp dụng.</p>,
                },
            ]} />
        </Drawer>
    );
}
