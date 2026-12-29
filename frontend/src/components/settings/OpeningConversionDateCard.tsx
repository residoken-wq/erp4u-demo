import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, DatePicker, Form, Modal, Space, Tag, message } from 'antd';
import { LockOutlined, SaveOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import api from '../../utils/api';

interface ConversionSetting {
    date: string | null;
    locked: boolean;
}

interface Props {
    /** Gọi sau khi lưu hoặc khoá thành công (vd. tab công nợ đầu kỳ tải lại). */
    onChanged?: (setting: ConversionSetting) => void;
}

/** Ngày chuyển đổi số dư đầu kỳ: một ngày cho toàn hệ thống, khoá rồi thì không đổi được. */
const OpeningConversionDateCard: React.FC<Props> = ({ onChanged }) => {
    const [setting, setSetting] = useState<ConversionSetting>({ date: null, locked: false });
    const [value, setValue] = useState<Dayjs | null>(null);
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await api.get('/customer-debts/conversion-date');
            const data: ConversionSetting = { date: res?.data?.date ?? null, locked: !!res?.data?.locked };
            setSetting(data);
            setValue(data.date ? dayjs(data.date) : null);
            return data;
        } catch {
            message.error('Không tải được ngày chuyển đổi số dư đầu kỳ');
            return null;
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const handleSave = async () => {
        if (!value) {
            message.warning('Chọn ngày chuyển đổi');
            return;
        }
        setSaving(true);
        try {
            await api.put('/customer-debts/conversion-date', { date: value.format('YYYY-MM-DD') });
            message.success('Đã lưu ngày chuyển đổi');
            const data = await load();
            if (data) onChanged?.(data);
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Lỗi lưu ngày chuyển đổi');
        } finally {
            setSaving(false);
        }
    };

    const handleLock = () => {
        Modal.confirm({
            title: 'Khoá ngày chuyển đổi?',
            content: `Sau khi khoá, ngày chuyển đổi ${setting.date ? dayjs(setting.date).format('DD/MM/YYYY') : ''} không thể thay đổi nữa.`,
            okText: 'Khoá',
            okButtonProps: { danger: true },
            cancelText: 'Huỷ',
            onOk: async () => {
                try {
                    await api.post('/customer-debts/conversion-date/lock');
                    message.success('Đã khoá ngày chuyển đổi');
                    const data = await load();
                    if (data) onChanged?.(data);
                } catch (e: any) {
                    message.error(e?.response?.data?.message || 'Không khoá được ngày chuyển đổi');
                }
            },
        });
    };

    return (
        <Card title="Ngày Chuyển Đổi Số Dư Đầu Kỳ" bordered={false} size="small" style={{ background: '#fafafa', marginBottom: 20 }}>
            <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message="Một ngày chuyển đổi dùng chung cho toàn bộ công nợ đầu kỳ khách hàng. Chưa thiết lập thì chưa nhập được công nợ đầu kỳ."
                description="Ngày không được ở tương lai và không thuộc kỳ kế toán đã khoá. Sau khi khoá, ngày này không thể thay đổi."
            />
            <Form.Item label="Ngày chuyển đổi" style={{ marginBottom: 12 }}>
                <Space wrap>
                    <DatePicker
                        format="DD/MM/YYYY"
                        value={value}
                        onChange={setValue}
                        disabled={setting.locked}
                        disabledDate={d => !!d && d.isAfter(dayjs(), 'day')}
                    />
                    {setting.locked && <Tag icon={<LockOutlined />} color="red">Đã khoá</Tag>}
                </Space>
            </Form.Item>
            <Space>
                <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={setting.locked} onClick={handleSave}>
                    Lưu ngày chuyển đổi
                </Button>
                <Button danger icon={<LockOutlined />} disabled={setting.locked || !setting.date} onClick={handleLock}>
                    Khoá ngày chuyển đổi
                </Button>
            </Space>
        </Card>
    );
};

export default OpeningConversionDateCard;
