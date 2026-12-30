import { formatVnDateTime } from '../../utils/dateUtils';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, List, Select, Space, message } from 'antd';
import api from '../../utils/api';
import { usePermission } from '../../hooks/usePermission';
import AttachmentUpload from '../common/AttachmentUpload';

const stages = {
    MATERIAL_FIRST_ARTICLE: 'QC đầu mẫu',
    IN_PROCESS: 'QC giữa công đoạn',
};

const results: Record<string, string> = {
    PASS: 'Đạt',
    REJECT: 'Không đạt',
    CONDITIONAL_PASS: 'Đạt có điều kiện',
    REWORK: 'Cần làm lại',
    CONCESSION_APPROVED: 'Chấp nhận ngoại lệ',
};

interface QcForm {
    stage: keyof typeof stages;
    result: string;
    inspected: number;
    passed: number;
    rejected: number;
    defect?: string;
    inspector_note?: string;
    attachment_url?: string;
    milestone_id?: number;
}

interface QcRecord {
    id: number;
    qc_stage: keyof typeof stages;
    result: string;
    inspected_quantity: number;
    passed_quantity: number;
    rejected_quantity: number;
    milestone_name?: string | null;
    inspector_note?: string | null;
    attachment_url?: string | null;
    defects?: { defect_code: string }[] | null;
    created_at: string;
}

export default function PfoQcPanel({ pfo }: {
    pfo: { id: number; status: string; milestones?: { id: number; step_name?: string; milestone_type: string; product_name?: string }[] };
}) {
    const canView = usePermission('PRODUCTION', 'view');
    const canCreate = usePermission('PRODUCTION', 'create');
    const [form] = Form.useForm<QcForm>();
    const stage = Form.useWatch('stage', form);
    const attachment = Form.useWatch('attachment_url', form);
    const [records, setRecords] = useState<QcRecord[]>([]);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [historyError, setHistoryError] = useState(false);
    const url = `/planning/pfo/${pfo.id}/qc`;
    const loadHistory = useCallback(async () => {
        if (!canView) return;
        setLoading(true);
        setHistoryError(false);
        try {
            const { data } = await api.get<QcRecord[]>(url);
            setRecords(data);
        } catch {
            setHistoryError(true);
        } finally {
            setLoading(false);
        }
    }, [canView, url]);

    useEffect(() => { void loadHistory(); }, [loadHistory]);

    const stageOptions = [
        { value: 'MATERIAL_FIRST_ARTICLE', label: stages.MATERIAL_FIRST_ARTICLE, disabled: !['MATERIAL_PREP', 'IN_PRODUCTION'].includes(pfo.status) },
        { value: 'IN_PROCESS', label: stages.IN_PROCESS, disabled: !['IN_PRODUCTION', 'QC'].includes(pfo.status) },
    ];
    const milestones = (pfo.milestones || []).map(step => ({
        value: step.id,
        label: [step.step_name || step.milestone_type, step.product_name].filter(Boolean).join(' · '),
    }));

    const submit = async ({ defect, ...values }: QcForm) => {
        if (saving || uploading) return;
        setSaving(true);
        try {
            await api.post(url, { ...values, defects: defect?.trim() ? [{ defect_code: defect.trim() }] : undefined });
            form.resetFields();
            message.success('Đã lưu kết quả QC');
            await loadHistory();
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Không lưu được kết quả QC');
        } finally {
            setSaving(false);
        }
    };

    return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {canCreate && (stageOptions.every(option => option.disabled)
            ? <Alert type="info" message="Trạng thái PFO hiện tại chưa cho phép ghi QC đầu mẫu hoặc QC giữa công đoạn." />
            : <Form layout="vertical" form={form} onFinish={submit} disabled={saving}>
                <Form.Item name="stage" label="Giai đoạn" rules={[{ required: true }]}>
                    <Select options={stageOptions} />
                </Form.Item>
                {stage === 'IN_PROCESS' && <Form.Item name="milestone_id" label="Công đoạn" preserve={false} rules={[{ required: true }]}>
                    <Select options={milestones} notFoundContent="Chưa có công đoạn trên PFO" />
                </Form.Item>}
                <Form.Item name="result" label="Kết quả" rules={[{ required: true }]}>
                    <Select options={['PASS', 'REJECT'].map(value => ({ value, label: results[value] }))} />
                </Form.Item>
                <Space wrap align="start">
                    {([
                        ['inspected', 'SL kiểm', 0],
                        ['passed', 'SL đạt', 0],
                        ['rejected', 'SL loại', 0],
                    ] as const).map(([name, label, min]) => <Form.Item key={name} name={name} label={label} rules={[{ required: true, type: 'number', min }]}>
                        <InputNumber min={min} />
                    </Form.Item>)}
                </Space>
                <Form.Item name="defect" label="Lỗi"><Input /></Form.Item>
                <Form.Item name="inspector_note" label="Ghi chú"><Input.TextArea /></Form.Item>
                <Form.Item
                    name="attachment_url"
                    getValueProps={(url?: string) => ({ value: url ? [url] : [] })}
                    normalize={(urls: string[]) => urls[0]}
                >
                    <AttachmentUpload module="PRODUCTION" title="Đính kèm QC" maxFiles={1} allowDelete={false} allowUpload={!saving} onUploadingChange={setUploading} />
                </Form.Item>
                {attachment && <Button onClick={() => form.setFieldValue('attachment_url', undefined)}>Bỏ đính kèm</Button>}
                <Button type="primary" htmlType="submit" loading={saving} disabled={uploading || !stage || stageOptions.some(option => option.value === stage && option.disabled)}>Lưu kết quả QC</Button>
            </Form>)}
        {canView && (historyError
            ? <Alert type="error" message="Không tải được lịch sử QC" action={<Button onClick={() => void loadHistory()}>Thử lại</Button>} />
            : <List header="Lịch sử QC" loading={loading} dataSource={records} rowKey="id" renderItem={record =>
                <List.Item>
                    <Space direction="vertical" size={2}>
                        <strong>{stages[record.qc_stage]} · {results[record.result] || record.result || 'Chưa có kết quả'}</strong>
                        <span>{formatVnDateTime(record.created_at, '-', 'HH:mm DD/MM/YYYY')} · Kiểm {record.inspected_quantity} · Đạt {record.passed_quantity} · Loại {record.rejected_quantity}</span>
                        {record.qc_stage === 'IN_PROCESS' && <span>Công đoạn {record.milestone_name || 'chưa ghi nhận'}</span>}
                        {Array.isArray(record.defects) && record.defects.length > 0 && <span>Lỗi: {record.defects.map(defect => defect?.defect_code).filter(Boolean).join(', ')}</span>}
                        {record.inspector_note && <span>{record.inspector_note}</span>}
                        {record.attachment_url && <AttachmentUpload module="PRODUCTION" value={[record.attachment_url]} allowUpload={false} allowDelete={false} />}
                    </Space>
                </List.Item>
            } />)}
    </Space>;
}
