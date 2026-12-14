import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Descriptions, Form, Input, InputNumber, Modal, Select, Space, Table, Typography, message } from 'antd';
import { CheckCircleOutlined, EditOutlined, EyeOutlined, RollbackOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import {
    canCreateQcReturnDraft, defaultQcQuantities, formatAcRe, qcItemName,
    qcOverrideReasonRequired, qcQuantitiesMatchLot, qcReturnDraftLines,
    QC_RESULTS, QC_SEVERITIES, QC_SEVERITY_LABELS,
} from '../../utils/qcInspection';
import type { QcInspectionLine, QcReceiptInspection, QcResult, QcReturnDraftLine, QcSavedCheck } from '../../utils/qcInspection';
import { qcApiError } from './qcApiError';

const checkOptions = [
    { value: 'PASS', label: 'Đạt' }, { value: 'FAIL', label: 'Không đạt' }, { value: 'NA', label: 'Không áp dụng' },
];
const resultOptions = Object.entries(QC_RESULTS).map(([value, label]) => ({ value, label }));
const formatQuantity = (quantity: number | string) => Number(quantity).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const formatQtyWithUom = (quantity: number | string, uom: string | null) => [formatQuantity(quantity), uom].filter(Boolean).join(' ');
const lotLabel = (line: QcInspectionLine) => formatQtyWithUom(line.lot_qty, line.uom);

interface ReturnDraftResult {
    purchase_return_id: number;
    purchase_return_code?: string;
}

const formatReturnDraftLabel = (draft: ReturnDraftResult) =>
    draft.purchase_return_code ? `${draft.purchase_return_code} (#${draft.purchase_return_id})` : `#${draft.purchase_return_id}`;

interface LineForm {
    defects_critical: number;
    defects_major: number;
    defects_minor: number;
    checks?: Record<number, Omit<QcSavedCheck, 'criterion_id'>>;
}

function LineEditor({ line, itemName, readOnly, busy, onClose, onSave }: {
    line: QcInspectionLine;
    itemName: string;
    readOnly: boolean;
    busy: boolean;
    onClose: () => void;
    onSave: (data: Omit<LineForm, 'checks'> & { checks: QcSavedCheck[] }) => void;
}) {
    const [form] = Form.useForm<LineForm>();
    const initialChecks = Object.fromEntries(line.checks.map(check => [check.criterion_id, check]));
    return <Modal open title={`Kiểm tra — ${itemName}`} width={750}
        onCancel={onClose} onOk={() => form.submit()} okText="Lưu kết quả" cancelText={readOnly ? 'Đóng' : 'Hủy'}
        confirmLoading={busy} okButtonProps={{ style: { display: readOnly ? 'none' : undefined } }}
    >
        {line.suggested_result && <Alert showIcon type={line.suggested_result === 'ACCEPT' ? 'success' : 'warning'}
            message={`Gợi ý: ${QC_RESULTS[line.suggested_result]}`} description={line.suggested_reason} />}
        <Form form={form} layout="vertical" disabled={readOnly || busy}
            initialValues={{ defects_critical: line.defects_critical, defects_major: line.defects_major,
                defects_minor: line.defects_minor, checks: initialChecks }}
            onFinish={({ checks, ...defects }) => {
                onSave({ ...defects, checks: line.criteria.flatMap(({ id }) => {
                    const check = checks?.[id];
                    return check?.result ? [{ criterion_id: id, ...check }] : [];
                }) });
            }}>
            {line.criteria.map(criterion => <fieldset key={criterion.id} style={{ marginBlock: 12, padding: 12, border: '1px solid #d9d9d9' }}>
                <legend>{criterion.name}</legend>
                {(criterion.spec || criterion.tolerance) && <Typography.Paragraph type="secondary">
                    {[criterion.spec, criterion.tolerance && `Dung sai ${criterion.tolerance}`].filter(Boolean).join(' · ')}
                </Typography.Paragraph>}
                <Form.Item label="Kết quả" name={['checks', criterion.id, 'result']} required={criterion.is_required}
                    rules={[{ validator: (_, result) => {
                        const check = form.getFieldValue(['checks', criterion.id]);
                        return result || (!criterion.is_required && !check?.measured_value?.trim() && !check?.note?.trim())
                            ? Promise.resolve() : Promise.reject(new Error('Chọn kết quả cho tiêu chí'));
                    } }]}>
                    <Select options={checkOptions} placeholder="Chọn kết quả" />
                </Form.Item>
                <Form.Item label="Giá trị đo" name={['checks', criterion.id, 'measured_value']}><Input /></Form.Item>
                <Form.Item label="Ghi chú" name={['checks', criterion.id, 'note']} style={{ marginBottom: 0 }}><Input /></Form.Item>
            </fieldset>)}
            <Space wrap style={{ marginTop: 12 }}>
                {QC_SEVERITIES.map(severity => <Form.Item key={severity} name={`defects_${severity}`} label={`Lỗi ${QC_SEVERITY_LABELS[severity].toLowerCase()}`}
                    rules={[{ required: true, type: 'integer', min: 0, max: 2147483647, message: 'Nhập số nguyên từ 0 đến 2.147.483.647' }]}>
                    <InputNumber min={0} max={2147483647} precision={0} style={{ width: '100%' }} />
                </Form.Item>)}
            </Space>
        </Form>
    </Modal>;
}

interface ConfirmForm {
    result: QcResult;
    quantities: Record<number, { accepted_qty: number; rejected_qty: number }>;
    override_reason?: string;
}

function ConfirmInspection({ inspection, itemName, busy, onClose, onConfirm }: {
    inspection: QcReceiptInspection;
    itemName: (line: QcInspectionLine) => string;
    busy: boolean;
    onClose: () => void;
    onConfirm: (values: ConfirmForm) => void;
}) {
    const [form] = Form.useForm<ConfirmForm>();
    const result = Form.useWatch('result', form) ?? inspection.suggested_result;
    const requiredReason = result != null && qcOverrideReasonRequired(result, inspection.suggested_result);
    const quantities = Object.fromEntries(inspection.lines.map(line => [line.id, defaultQcQuantities(line.lot_qty, line.suggested_result)]));

    return <Modal open title="Xác nhận kết quả" width={750} onCancel={onClose} onOk={() => form.submit()}
        okText="Xác nhận" cancelText="Hủy" confirmLoading={busy}>
        <Form form={form} layout="vertical" disabled={busy} onFinish={onConfirm}
            initialValues={{ result: inspection.suggested_result, quantities }}>
            <Form.Item name="result" label="Kết quả cuối" rules={[{ required: true, message: 'Chọn kết quả cuối' }]}>
                <Select options={resultOptions} />
            </Form.Item>
            {inspection.lines.map(line => <fieldset key={line.id} style={{ marginBottom: 12, padding: 12, border: '1px solid #d9d9d9' }}>
                <legend>{itemName(line)} — SL lô {lotLabel(line)}</legend>
                <Space wrap align="start">
                    <Form.Item name={['quantities', line.id, 'accepted_qty']} label="SL đạt"
                        rules={[{ required: true, type: 'number', min: 0, message: 'Nhập số lượng đạt' }]}>
                        <InputNumber min={0} max={Number(line.lot_qty)} precision={3} />
                    </Form.Item>
                    <Form.Item name={['quantities', line.id, 'rejected_qty']} label="SL loại"
                        dependencies={[[ 'quantities', line.id, 'accepted_qty' ]]}
                        rules={[{ required: true, type: 'number', min: 0, message: 'Nhập số lượng loại' },
                            ({ getFieldValue }) => ({ validator: (_, rejected) => {
                                const accepted = getFieldValue(['quantities', line.id, 'accepted_qty']);
                                if (accepted == null || rejected == null || qcQuantitiesMatchLot(line.lot_qty, accepted, rejected)) {
                                    return Promise.resolve();
                                }
                                return Promise.reject(new Error('Tổng SL đạt và SL loại phải bằng SL lô'));
                            } })]}>
                        <InputNumber min={0} max={Number(line.lot_qty)} precision={3} />
                    </Form.Item>
                </Space>
            </fieldset>)}
            <Form.Item name="override_reason" label="Lý do" dependencies={['result']} required={requiredReason}
                rules={[({ getFieldValue }) => ({ validator: (_, reason) =>
                    !qcOverrideReasonRequired(getFieldValue('result'), inspection.suggested_result) || reason?.trim()
                        ? Promise.resolve() : Promise.reject(new Error('Nhập lý do thay đổi gợi ý hoặc chấp nhận có điều kiện')),
                })]}>
                <Input.TextArea rows={2} />
            </Form.Item>
        </Form>
    </Modal>;
}

export default function ReceiptInspectionDetail({ inspection, canSave, canConfirm, onClose, onChange }: {
    inspection: QcReceiptInspection;
    canSave: boolean;
    canConfirm: boolean;
    onClose: () => void;
    onChange: (updated: QcReceiptInspection) => void;
}) {
    const [lineId, setLineId] = useState<number>();
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [returnConfirmOpen, setReturnConfirmOpen] = useState(false);
    const [returnDraft, setReturnDraft] = useState<ReturnDraftResult>();
    const [busy, setBusy] = useState(false);
    const requestInFlight = useRef(false);
    const activeLine = inspection.lines.find(line => line.id === lineId);
    const open = !inspection.final_result && (inspection.status === 'PENDING' || inspection.status === 'IN_PROGRESS');
    const readOnly = !open || !canSave;
    const plan = inspection.sampling_plan;
    const itemName = (line: QcInspectionLine) => qcItemName(plan?.scope, line, line.material_name, line.product_name);
    const allScored = Boolean(inspection.lines.length) && inspection.lines.every(line => line.suggested_result != null);
    const returnLines = qcReturnDraftLines(inspection);
    const canCreateReturn = canCreateQcReturnDraft(inspection, canConfirm);

    const runRequest = async <T,>(
        submit: () => Promise<{ data: T }>,
        errorMessage: string,
        onSuccess: (data: T) => void,
    ) => {
        if (requestInFlight.current) return;
        requestInFlight.current = true;
        setBusy(true);
        try {
            const { data } = await submit();
            onSuccess(data);
        } catch (error) {
            message.error(qcApiError(error, errorMessage));
        } finally {
            requestInFlight.current = false;
            setBusy(false);
        }
    };

    const update = (submit: () => Promise<{ data: QcReceiptInspection }>, errorMessage: string, finish?: () => void) =>
        runRequest(submit, errorMessage, data => {
            onChange(data);
            finish?.();
        });

    const handleCreateReturnDraft = () => {
        void runRequest(
            () => api.post<ReturnDraftResult>(`/qc/inspections/${inspection.id}/create-return-draft`),
            'Không thể tạo nháp phiếu trả NCC',
            data => {
                setReturnConfirmOpen(false);
                setReturnDraft(data);
                message.success(`Đã tạo nháp phiếu trả NCC ${formatReturnDraftLabel(data)}`);
            },
        );
    };

    return <>
        <Modal open title={`Chi tiết QC — ${inspection.code}`} width={1050}
            onCancel={() => { if (!requestInFlight.current) onClose(); }}
            footer={<Space>
                <Button disabled={busy} onClick={onClose}>Đóng</Button>
                {open && canConfirm && <Button type="primary" icon={<CheckCircleOutlined />} disabled={!allScored || busy}
                    onClick={() => setConfirmOpen(true)}>Xác nhận kết quả</Button>}
                {canCreateReturn && <Button type="primary" icon={<RollbackOutlined />} disabled={busy}
                    onClick={() => setReturnConfirmOpen(true)}>Tạo nháp trả NCC</Button>}
            </Space>}>
            <Descriptions size="small" column={1}>
                <Descriptions.Item label="Phiếu nhập">{inspection.goods_receipt_code ?? `#${inspection.goods_receipt_id}`}</Descriptions.Item>
                {inspection.final_result && <Descriptions.Item label="Kết quả xác nhận">{QC_RESULTS[inspection.final_result]}</Descriptions.Item>}
                {inspection.override_reason && <Descriptions.Item label="Lý do">{inspection.override_reason}</Descriptions.Item>}
            </Descriptions>
            {returnDraft && <Alert showIcon type="success" style={{ marginBottom: 12 }}
                message={`Đã tạo nháp phiếu trả NCC ${formatReturnDraftLabel(returnDraft)}`}
                description="Kiểm tra lại thông tin phiếu trả nháp (lọc trạng thái Nháp hoặc Tất cả) rồi tự gửi phiếu khi sẵn sàng."
                action={<Link to="/inventory?tab=PURCHASE_RETURNS" onClick={onClose}>Mở trang trả hàng NCC</Link>} />}
            {inspection.suggested_result && <Alert showIcon type={inspection.suggested_result === 'ACCEPT' ? 'success' : 'warning'}
                message={`Gợi ý: ${QC_RESULTS[inspection.suggested_result]}`} style={{ marginBottom: 12 }} />}
            <Table<QcInspectionLine> size="small" rowKey="id" dataSource={inspection.lines} scroll={{ x: 820 }}
                columns={[
                    { title: 'Mặt hàng', render: (_, line) => itemName(line) },
                    { title: 'Cỡ lô', render: (_, line) => lotLabel(line), align: 'right' },
                    { title: 'Mức kiểm', render: (_, line) => plan?.lines?.[line.id]?.inspection_level ?? '—' },
                    { title: 'Chữ mã', render: (_, line) => plan?.lines?.[line.id]?.codeLetter ?? '—' },
                    { title: 'Cỡ mẫu', render: (_, line) => plan?.lines?.[line.id]?.sampleSize ?? '—', align: 'right' },
                    { title: 'Ac/Re', children: QC_SEVERITIES.map(severity => ({ title: QC_SEVERITY_LABELS[severity],
                        render: (_: unknown, line: QcInspectionLine) => formatAcRe(plan?.lines?.[line.id]?.plans[severity]),
                    })) },
                    ...(inspection.final_result ? [
                        { title: 'SL đạt', render: (_: unknown, line: QcInspectionLine) => line.accepted_qty == null ? '—' : formatQuantity(line.accepted_qty) },
                        { title: 'SL loại', render: (_: unknown, line: QcInspectionLine) => line.rejected_qty == null ? '—' : formatQuantity(line.rejected_qty) },
                    ] : []),
                    { title: 'Gợi ý', render: (_, line) => line.suggested_result ? QC_RESULTS[line.suggested_result] : 'Chờ kiểm' },
                    { title: '', render: (_, line) => <Button size="small" icon={readOnly ? <EyeOutlined /> : <EditOutlined />}
                        onClick={() => setLineId(line.id)}>{readOnly ? 'Xem' : 'Kiểm tra'}</Button> },
                ]} />
        </Modal>
        {activeLine && <LineEditor key={activeLine.id} line={activeLine} itemName={itemName(activeLine)} readOnly={readOnly} busy={busy}
            onClose={() => { if (!requestInFlight.current) setLineId(undefined); }}
            onSave={values => {
                if (readOnly) return;
                void update(() => api.put(`/qc/inspections/${inspection.id}/lines/${activeLine.id}/results`, values),
                    'Không thể lưu kết quả kiểm tra', () => message.success('Đã lưu kết quả kiểm tra'));
            }} />}
        {confirmOpen && open && canConfirm && <ConfirmInspection inspection={inspection} itemName={itemName} busy={busy}
            onClose={() => { if (!requestInFlight.current) setConfirmOpen(false); }}
            onConfirm={({ quantities, override_reason, result }) => {
                void update(() => api.post(`/qc/inspections/${inspection.id}/confirm`, {
                    result, override_reason: override_reason?.trim(),
                    lines: inspection.lines.map(line => ({ line_id: line.id, ...quantities[line.id] })),
                }), 'Không thể xác nhận kết quả', () => {
                    setConfirmOpen(false);
                    message.success('Đã xác nhận kết quả');
                });
            }} />}
        {returnConfirmOpen && canCreateReturn && <Modal open title="Xác nhận tạo nháp trả NCC" width={680}
            onCancel={() => { if (!requestInFlight.current) setReturnConfirmOpen(false); }}
            onOk={handleCreateReturnDraft} okText="Tạo nháp trả NCC" cancelText="Hủy" confirmLoading={busy}>
            <Typography.Paragraph>
                Hệ thống sẽ tạo phiếu trả hàng NCC ở trạng thái nháp cho các dòng có số lượng loại dưới đây:
            </Typography.Paragraph>
            <Table<QcReturnDraftLine> size="small" rowKey="line_id" pagination={false} dataSource={returnLines}
                columns={[
                    { title: 'Mặt hàng', dataIndex: 'item_name' },
                    { title: 'Cỡ lô', align: 'right', render: (_, line) => formatQtyWithUom(line.lot_qty, line.uom) },
                    { title: 'SL loại', align: 'right', render: (_, line) => formatQtyWithUom(line.rejected_qty, line.uom) },
                ]} />
        </Modal>}
    </>;
}
