import EmptyOptionsHint, { type OptionsState } from '../common/EmptyOptionsHint';
import React, { useState, useEffect } from 'react';
import { Table, Button, Modal, Form, Select, DatePicker, Row, Col, Tag, Space, message, Popconfirm, Input, Statistic, InputNumber, Divider, Checkbox, Alert, Tooltip, Radio } from 'antd';
import { PlusOutlined, CheckCircleOutlined, CloseCircleOutlined, DeleteOutlined, CalendarOutlined, SettingOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import dayjs from 'dayjs';

const { Option } = Select;
const { TextArea } = Input;

interface Props {
    employeeState?: OptionsState;
    employees: any[];
    leaves: any[];
    lockedIds: Set<number>;
    onRefresh: () => void;
}

const LeaveTab: React.FC<Props> = ({ employees, employeeState, leaves, lockedIds, onRefresh }) => {
    const canUpdateHr = usePermission('HR', 'update');
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const canEditCarryoverPolicy = canUpdateHr || canUpdateSystem;
    const [modal, setModal] = useState(false);
    const [form] = Form.useForm();
    const [selectedEmpId, setSelectedEmpId] = useState<number | null>(null);
    const [balance, setBalance] = useState<any>(null);
    const [entitlementModal, setEntitlementModal] = useState(false);
    const [entForm] = Form.useForm();
    const [policyModal, setPolicyModal] = useState(false);
    const [policyEnabled, setPolicyEnabled] = useState(false);
    const [policyMaxDays, setPolicyMaxDays] = useState<number>(5);
    const [savingPolicy, setSavingPolicy] = useState(false);
    const [isHalfDay, setIsHalfDay] = useState(false);
    const [computedDays, setComputedDays] = useState<number>(1);

    // Load balance when employee selected
    useEffect(() => {
        if (selectedEmpId) {
            loadBalance(selectedEmpId);
        }
    }, [selectedEmpId]);

    useEffect(() => {
        loadPolicy();
    }, []);

    const loadPolicy = async () => {
        try {
            const res = await api.get('/hr/leave-carryover-config');
            if (res.data) {
                setPolicyEnabled(Boolean(res.data.enabled));
                setPolicyMaxDays(Number(res.data.max_days ?? 0) || 5);
            }
        } catch {
            // Keep defaults if unavailable
        }
    };

    const loadBalance = async (empId: number) => {
        try {
            const res = await api.get(`/hr/balance/${empId}?year=${new Date().getFullYear()}`);
            setBalance(res.data);
        } catch (e) { setBalance(null); }
    };

    const handleSavePolicy = async () => {
        if (!canEditCarryoverPolicy) return;
        const maxDays = policyEnabled ? Math.max(0, Math.round(Number(policyMaxDays || 0) * 10) / 10) : 0;
        setSavingPolicy(true);
        try {
            if (canUpdateHr) {
                await api.put('/hr/leave-carryover-config', { enabled: policyEnabled, max_days: maxDays });
            } else {
                await Promise.all([
                    api.post('/system/config', {
                        key: 'HR_LEAVE_CARRYOVER_ENABLED',
                        value: policyEnabled ? 'true' : 'false',
                        description: 'Bật chuyển phép năm còn lại sang năm sau (hạn dùng 31/03)',
                    }),
                    api.post('/system/config', {
                        key: 'HR_LEAVE_CARRYOVER_MAX_DAYS',
                        value: String(maxDays),
                        description: 'Số ngày phép năm tối đa được chuyển sang năm sau',
                    }),
                ]);
            }
            message.success('Đã lưu chính sách chuyển phép cuối năm');
            setPolicyModal(false);
            await loadPolicy();
            if (selectedEmpId) await loadBalance(selectedEmpId);
        } catch {
            message.error('Lỗi lưu chính sách chuyển phép');
        } finally {
            setSavingPolicy(false);
        }
    };

    const handleSaveEntitlement = async (values: any) => {
        try {
            await api.post('/hr/entitlements', values);
            message.success('Đã lưu số ngày phép');
            setEntitlementModal(false);
            entForm.resetFields();
            if (selectedEmpId) loadBalance(selectedEmpId);
        } catch (e) { message.error('Lỗi lưu'); }
    };

    // Auto-compute days when dates or half-day changes
    const recomputeDays = (startDate?: dayjs.Dayjs, endDate?: dayjs.Dayjs, halfDay?: boolean) => {
        const start = startDate || form.getFieldValue('start_date');
        const end = endDate || form.getFieldValue('end_date');
        const half = halfDay !== undefined ? halfDay : isHalfDay;
        if (start && end) {
            const fullDays = end.diff(start, 'day') + 1;
            const days = half ? Math.max(0.5, fullDays - 0.5) : fullDays;
            setComputedDays(days);
            form.setFieldValue('days', days);
        }
    };

    const handleSave = async (values: any) => {
        try {
            values.start_date = values.start_date.format('YYYY-MM-DD');
            values.end_date = values.end_date.format('YYYY-MM-DD');
            values.days = Number(values.days || computedDays);
            await api.post('/hr/leaves', values);
            message.success('Đã tạo đơn nghỉ phép');
            setModal(false);
            form.resetFields();
            setIsHalfDay(false);
            setComputedDays(1);
            onRefresh();
        } catch (e) { message.error('Lỗi tạo đơn'); }
    };

    const handleApprove = async (id: number, approved: boolean) => {
        try {
            await api.put(`/hr/leaves/${id}/approve`, { approved });
            message.success(approved ? 'Đã duyệt' : 'Đã từ chối');
            onRefresh();
        } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi duyệt đơn'); }
    };

    const handleDelete = async (id: number) => {
        try {
            await api.delete(`/hr/leaves/${id}`);
            message.success('Đã xóa đơn');
            onRefresh();
        } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi xóa đơn'); }
    };

    const columns = [
        { title: 'Nhân viên', dataIndex: ['employee', 'full_name'] },
        {
            title: 'Loại', dataIndex: 'leave_type', render: (t: string) => {
                const map: any = { ANNUAL: 'Phép năm', SICK: 'Ốm', UNPAID: 'Không lương', MATERNITY: 'Thai sản', OTHER: 'Khác' };
                return map[t] || t;
            }
        },
        { title: 'Từ ngày', dataIndex: 'start_date', render: (d: string) => dayjs(d).format('DD/MM/YYYY') },
        { title: 'Đến ngày', dataIndex: 'end_date', render: (d: string) => dayjs(d).format('DD/MM/YYYY') },
        { title: 'Số ngày', dataIndex: 'days', align: 'center' as const, render: (v: number) => {
            const num = Number(v);
            const isHalf = num % 1 !== 0;
            return <Tag color={isHalf ? 'volcano' : 'blue'} style={{ fontWeight: 600 }}>{num % 1 === 0 ? num : num.toFixed(1)} ngày</Tag>;
        }},
        { title: 'Lý do', dataIndex: 'reason', ellipsis: true },
        {
            title: 'Trạng thái', dataIndex: 'status', render: (s: string) => {
                const c: any = { PENDING: 'orange', APPROVED: 'green', REJECTED: 'red' };
                const t: any = { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Từ chối' };
                return <Tag color={c[s]}>{t[s]}</Tag>;
            }
        },
        {
            title: 'Thao tác',
            width: 240,
            render: (_: any, r: any) => (
                r.status !== 'PENDING' || lockedIds.has(r.id) ? (
                    <Tooltip title={r.status !== 'PENDING' ? 'Đơn nghỉ phép đã được xử lý.' : 'Kỳ lương đã được thanh toán.'}>
                        <span><Button size="small" disabled>Thao tác</Button></span>
                    </Tooltip>
                ) : (
                    <Space wrap>
                        <Button size="small" type="primary" icon={<CheckCircleOutlined />} onClick={() => handleApprove(r.id, true)}>Duyệt</Button>
                        <Button size="small" danger icon={<CloseCircleOutlined />} onClick={() => handleApprove(r.id, false)}>Từ chối</Button>
                        <Popconfirm title="Xóa đơn này?" onConfirm={() => handleDelete(r.id)}>
                            <Button size="small" danger icon={<DeleteOutlined />} />
                        </Popconfirm>
                    </Space>
                )
            )
        }
    ];

    return (
        <>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
                <Space wrap>
                    <Select
                        style={{ width: 250 }}
                        placeholder="Chọn nhân viên xem số dư phép..."
                        allowClear
                        onChange={(val) => {
                            setSelectedEmpId(val);
                            if (!val) setBalance(null);
                        }}
                        showSearch
                        optionFilterProp="children"
                    >
                        {employees.map(e => <Option key={e.id} value={e.id}>{e.full_name}</Option>)}
                    </Select>
                    <Button
                        icon={<SettingOutlined />}
                        type={selectedEmpId ? 'primary' : 'default'}
                        onClick={() => {
                            if (!selectedEmpId) {
                                message.warning('Vui lòng chọn nhân viên trước');
                                return;
                            }
                            setEntitlementModal(true);
                            entForm.setFieldsValue({
                                employee_id: selectedEmpId,
                                year: new Date().getFullYear(),
                                annual_days: balance?.annual_days || 12,
                                carried_days: balance?.carried_is_manual === false ? 0 : (balance?.carried_days || 0),
                            });
                        }}
                    >
                        Thiết lập ngày phép
                    </Button>
                    {canEditCarryoverPolicy && (
                        <Button
                            icon={<SettingOutlined />}
                            onClick={() => {
                                void loadPolicy();
                                setPolicyModal(true);
                            }}
                        >
                            Chuyển phép cuối năm
                        </Button>
                    )}
                </Space>
                <Button type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setModal(true); }}>
                    Đăng ký nghỉ phép
                </Button>
            </div>

            {balance && (
                <div style={{ marginBottom: 16 }}>
                    <Row gutter={[16, 12]}>
                        <Col xs={12} sm={6} md={4}>
                            <Statistic title="Phép năm" value={Number(balance.annual_days)} precision={balance.annual_days % 1 !== 0 ? 1 : 0} prefix={<CalendarOutlined />} />
                        </Col>
                        <Col xs={12} sm={6} md={5}>
                            <Statistic title="Phép chuyển" value={Number(balance.carried_days)} precision={balance.carried_days % 1 !== 0 ? 1 : 0} />
                            {Number(balance.carried_expired_days || 0) > 0 && (
                                <div style={{ fontSize: 12, color: '#8c8c8c' }}>Hết hạn: {Number(balance.carried_expired_days)} ngày</div>
                            )}
                        </Col>
                        <Col xs={12} sm={6} md={5}>
                            <Statistic
                                title="Hạn dùng phép chuyển"
                                value={balance.carryover_enabled ? `31/03/${balance.year}` : 'Không chuyển'}
                                valueStyle={{ fontSize: 18 }}
                            />
                        </Col>
                        <Col xs={12} sm={6} md={5}>
                            <Statistic title="Đã dùng" value={Number(balance.used_days)} precision={balance.used_days % 1 !== 0 ? 1 : 0} valueStyle={{ color: '#cf1322' }} />
                        </Col>
                        <Col xs={12} sm={6} md={5}>
                            <Statistic title="Còn lại" value={Number(balance.remaining_days)} precision={balance.remaining_days % 1 !== 0 ? 1 : 0} valueStyle={{ color: '#3f8600' }} suffix="ngày" />
                        </Col>
                    </Row>
                    <Divider style={{ margin: '12px 0' }} />
                </div>
            )}

            <Table
                dataSource={leaves}
                columns={columns}
                rowKey="id"
                size="small"
                scroll={{ x: 'max-content' }}
                pagination={{ pageSize: 10, showSizeChanger: false }}
            />

            <Modal title="Đăng ký nghỉ phép" open={modal} onCancel={() => { setModal(false); setIsHalfDay(false); setComputedDays(1); }} onOk={() => form.submit()} width={520}>
                <Form form={form} layout="vertical" onFinish={handleSave}>
                    <Form.Item name="employee_id" label="Nhân viên" rules={[{ required: true }]}>
                        <Select notFoundContent={<EmptyOptionsHint {...employeeState} hasOptions={employees.length > 0} label="nhân viên" to="/hr" />} showSearch optionFilterProp="children">{employees.map(e => <Option key={e.id} value={e.id}>{e.full_name}</Option>)}</Select>
                    </Form.Item>
                    <Form.Item name="leave_type" label="Loại nghỉ" initialValue="ANNUAL">
                        <Select>
                            <Option value="ANNUAL">Phép năm</Option>
                            <Option value="SICK">Nghỉ ốm</Option>
                            <Option value="MATERNITY">Thai sản</Option>
                            <Option value="UNPAID">Không lương</Option>
                            <Option value="OTHER">Khác</Option>
                        </Select>
                    </Form.Item>
                    <Row gutter={16}>
                        <Col span={12}><Form.Item name="start_date" label="Từ ngày" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" onChange={(d) => recomputeDays(d ?? undefined, undefined)} /></Form.Item></Col>
                        <Col span={12}><Form.Item name="end_date" label="Đến ngày" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" onChange={(d) => recomputeDays(undefined, d ?? undefined)} /></Form.Item></Col>
                    </Row>
                    {/* HALF-DAY OPTION */}
                    <Row gutter={16} align="middle">
                        <Col span={12}>
                            <Form.Item style={{ marginBottom: 8 }}>
                                <Checkbox
                                    checked={isHalfDay}
                                    onChange={(e) => {
                                        setIsHalfDay(e.target.checked);
                                        recomputeDays(undefined, undefined, e.target.checked);
                                    }}
                                >
                                    Nghỉ nửa ngày (0.5)
                                </Checkbox>
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="days" label="Số ngày nghỉ" style={{ marginBottom: 8 }}>
                                <InputNumber
                                    min={0.5}
                                    step={0.5}
                                    precision={1}
                                    style={{ width: '100%' }}
                                    addonAfter="ngày"
                                />
                            </Form.Item>
                        </Col>
                    </Row>
                    {isHalfDay && (
                        <Alert
                            message="Nghỉ nửa ngày: Chỉ nghỉ buổi sáng hoặc chiều. Hệ thống sẽ tính 0.5 ngày phép."
                            type="info"
                            showIcon
                            style={{ marginBottom: 16, fontSize: 12 }}
                        />
                    )}
                    <Form.Item name="reason" label="Lý do"><TextArea rows={3} /></Form.Item>
                </Form>
            </Modal>

            {/* Entitlement Setup Modal */}
            <Modal title="Thiết lập ngày phép năm" open={entitlementModal} onCancel={() => setEntitlementModal(false)} onOk={() => entForm.submit()} width={400}>
                <Form form={entForm} layout="vertical" onFinish={handleSaveEntitlement}>
                    <Form.Item name="employee_id" label="Nhân viên" rules={[{ required: true }]}>
                        <Select notFoundContent={<EmptyOptionsHint {...employeeState} hasOptions={employees.length > 0} label="nhân viên" to="/hr" />} disabled showSearch optionFilterProp="children">{employees.map(e => <Option key={e.id} value={e.id}>{e.full_name}</Option>)}</Select>
                    </Form.Item>
                    <Form.Item name="year" label="Năm" rules={[{ required: true }]}><InputNumber style={{ width: '100%' }} /></Form.Item>
                    <Form.Item name="annual_days" label="Phép năm được cấp"><InputNumber style={{ width: '100%' }} min={0} step={0.5} precision={1} addonAfter="ngày" /></Form.Item>
                    <Form.Item
                        name="carried_days"
                        label="Phép tồn năm trước (nhập tay)"
                        extra="Để 0 để tự động tính theo chính sách chuyển phép cuối năm; nhập > 0 để dùng số nhập tay."
                    >
                        <InputNumber style={{ width: '100%' }} min={0} step={0.5} precision={1} addonAfter="ngày" />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                title="Chính sách phép còn lại cuối năm"
                open={policyModal}
                onCancel={() => setPolicyModal(false)}
                onOk={handleSavePolicy}
                confirmLoading={savingPolicy}
                okText="Lưu chính sách"
                width={500}
            >
                <Form layout="vertical">
                    <Form.Item label="Phép còn lại cuối năm">
                        <Radio.Group
                            value={policyEnabled ? 'CARRY' : 'NONE'}
                            onChange={(e) => setPolicyEnabled(e.target.value === 'CARRY')}
                        >
                            <Space direction="vertical">
                                <Radio value="NONE">Không chuyển (Mặc định)</Radio>
                                <Radio value="CARRY">Chuyển tối đa N ngày, dùng đến hết 31/03</Radio>
                            </Space>
                        </Radio.Group>
                    </Form.Item>
                    {policyEnabled && (
                        <Form.Item label="Số ngày chuyển tối đa (N)">
                            <InputNumber
                                min={0}
                                max={365}
                                step={0.5}
                                precision={1}
                                value={policyMaxDays}
                                onChange={(v) => setPolicyMaxDays(Number(v ?? 0))}
                                addonAfter="ngày"
                                style={{ width: 180 }}
                            />
                        </Form.Item>
                    )}
                </Form>
            </Modal>
        </>
    );
};

export default LeaveTab;
