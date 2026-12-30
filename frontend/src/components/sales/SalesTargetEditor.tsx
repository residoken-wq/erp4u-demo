import { vnCalendarDay } from '../../utils/dateUtils';
import { useEffect, useState } from 'react';
import { Alert, Button, Form, InputNumber, Modal, Select, Space, Spin, message } from 'antd';
import api from '../../utils/api';

type TargetValues = { target_revenue: number; target_leads: number; target_activities: number };
type SalesTarget = TargetValues & { user_id: number; month: number };
type SalesUser = { id: number; full_name?: string; username: string };

const fields = [
    { name: 'target_revenue', label: 'Doanh số (đồng)', max: 9999999999999.99, precision: 2 },
    { name: 'target_leads', label: 'Khách hàng tiềm năng mới', max: 2147483647, precision: 0 },
    { name: 'target_activities', label: 'Hoạt động', max: 2147483647, precision: 0 },
] as const;

export default function SalesTargetEditor({ users, onSaved }: {
    users: SalesUser[];
    onSaved: (year: number, month: number) => void;
}) {
    const today = vnCalendarDay();
    const [open, setOpen] = useState(false);
    const [userId, setUserId] = useState<number>();
    const [year, setYear] = useState<number | null>(today.year());
    const [month, setMonth] = useState(today.month() + 1);
    const [result, setResult] = useState<{ year: number; targets: SalesTarget[] }>();
    const [error, setError] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [saving, setSaving] = useState(false);
    const [form] = Form.useForm<TargetValues>();
    const validYear = year !== null && Number.isInteger(year) && year >= 1000 && year <= 9999;
    const ready = validYear && !!userId && result?.year === year;

    useEffect(() => {
        setResult(undefined);
        setError(false);
        if (!open || year === null || !Number.isInteger(year) || year < 1000 || year > 9999) return;
        let current = true;
        api.get<SalesTarget[]>('/sales/targets', { params: { year } })
            .then(({ data }) => { if (current) setResult({ year, targets: data }); })
            .catch(() => { if (current) setError(true); });
        return () => { current = false; };
    }, [open, year, attempt]);

    useEffect(() => {
        if (!ready) return;
        const target = result?.targets.find(row => row.user_id === userId && row.month === month);
        form.setFieldsValue({
            target_revenue: Number(target?.target_revenue ?? 0),
            target_leads: Number(target?.target_leads ?? 0),
            target_activities: Number(target?.target_activities ?? 0),
        });
    }, [ready, form, result, userId, month]);

    const save = async (values: TargetValues) => {
        if (!ready || saving || year === null) return;
        setSaving(true);
        try {
            await api.post('/sales/targets', { user_id: userId, year, month, ...values });
            message.success('Đã lưu chỉ tiêu bán hàng');
            setOpen(false);
            onSaved(year, month);
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Không thể lưu chỉ tiêu bán hàng');
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            <Button style={{ marginBottom: 12 }} onClick={() => setOpen(true)}>Nhập chỉ tiêu bán hàng</Button>
            <Modal title="Chỉ tiêu bán hàng theo tháng" open={open} okText="Lưu chỉ tiêu" cancelText="Hủy"
                onCancel={() => { if (!saving) setOpen(false); }}
                onOk={() => form.submit()} okButtonProps={{ disabled: !ready }} confirmLoading={saving}>
                <Space wrap style={{ marginBottom: 16 }}>
                    <Select aria-label="Nhân viên" placeholder="Chọn nhân viên" showSearch optionFilterProp="label"
                        style={{ minWidth: 185 }} value={userId} disabled={saving} onChange={setUserId}
                        options={users.map(user => ({ value: user.id, label: user.full_name || user.username }))} />
                    <Select aria-label="Tháng" value={month} disabled={saving} onChange={setMonth}
                        options={Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: `Tháng ${i + 1}` }))} />
                    <InputNumber aria-label="Năm" value={year} disabled={saving} onChange={setYear} />
                </Space>
                {!validYear && <Alert type="warning" message="Nhập năm có 4 chữ số." />}
                {validYear && error && <Alert type="error" message="Không thể tải chỉ tiêu của năm này"
                    action={<Button onClick={() => setAttempt(value => value + 1)}>Thử lại</Button>} />}
                {validYear && !error && result?.year !== year && <Spin />}
                <Form form={form} layout="vertical" onFinish={save} disabled={saving} style={{ display: ready ? undefined : 'none' }}>
                    {fields.map(({ name, label, max, precision }) => (
                        <Form.Item key={name} name={name} label={label} rules={[
                            { required: true, message: 'Nhập giá trị chỉ tiêu' },
                            { type: precision ? 'number' : 'integer', min: 0, max, message: 'Giá trị chỉ tiêu không hợp lệ' },
                        ]}>
                            <InputNumber min={0} max={max} precision={precision} style={{ width: '100%' }} />
                        </Form.Item>
                    ))}
                </Form>
            </Modal>
        </>
    );
}
