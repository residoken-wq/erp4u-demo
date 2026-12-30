import EmptyOptionsHint, { type OptionsState } from '../common/EmptyOptionsHint';
import React, { useState, useMemo } from 'react';
import { Table, Button, Modal, Form, Input, Select, DatePicker, InputNumber, Row, Col, Tag, message, Divider, Space, Popconfirm, Checkbox, Grid, Alert } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined, DollarOutlined, CheckCircleOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import dayjs from 'dayjs';
import CashAccountSelect from '../finance/CashAccountSelect';
import { CashAccountOption, pickDefaultCashAccountId } from '../../utils/cashAccountHelpers';
import { buildPayslipPayload, calcStandardWorkDays, formatBreakHoursLabel, formatWorkDaysSourceLabel, getDefaultedPayslips, getPayslipWorkHoursBreakdown, getWorkDaysAlternatives, isHourlyPayslip } from '../../utils/payslipHelpers';
import { companyBrand } from '../../utils/companyBrandHelper';

const { Option } = Select;

interface Props {
    employeeState?: OptionsState;
    employees: any[];
    payslips: any[];
    onRefresh: () => void;
    paymentOnly?: boolean;
}

const PayslipTab: React.FC<Props> = ({ employees, employeeState, payslips, onRefresh, paymentOnly = false }) => {
    const canPayPayslip = usePermission('FINANCE', 'create');
    const { canCreate, canUpdate, canDelete } = usePermission('HR');
    const canUpdateHr = !paymentOnly && canUpdate;
    const canDeleteHr = !paymentOnly && canDelete;
    const [modal, setModal] = useState(false);
    const [form] = Form.useForm();
    const initialDays = React.useRef<number | string | null>(null);
    const standardDays = Form.useWatch('standard_work_days', form);
    const [viewPayslip, setViewPayslip] = useState<any>(null);
    const [editing, setEditing] = useState<any>(null);
    const [payingPayslip, setPayingPayslip] = useState<any>(null);
    const [payAccountId, setPayAccountId] = useState<number | undefined>(undefined);
    const [cashAccounts, setCashAccounts] = useState<CashAccountOption[]>([]);
    const [payingSubmitting, setPayingSubmitting] = useState(false);
    const [workSummary, setWorkSummary] = useState<any>(null);
    const [companyConfig, setCompanyConfig] = useState<any>(null);
    const workDaysAlternatives = useMemo(() => getWorkDaysAlternatives(workSummary), [workSummary]);
    const screens = Grid.useBreakpoint();

    React.useEffect(() => {
        if (!viewPayslip) return;
        let cancelled = false;
        api.get('/system/company/internal')
            .then((res) => { if (!cancelled) setCompanyConfig(res.data); })
            .catch(() => { if (!cancelled) setCompanyConfig(null); });
        return () => { cancelled = true; };
    }, [viewPayslip]);

    const companyBrandInfo = companyBrand(companyConfig);

    React.useEffect(() => {
        if (!canPayPayslip) return;
        api.get('/lookups/cash-accounts')
            .then((res) => {
                const list = Array.isArray(res.data) ? res.data : [];
                setCashAccounts(list);
                setPayAccountId((prev) => prev ?? pickDefaultCashAccountId(list));
            })
            .catch(() => setCashAccounts([]));
    }, [canPayPayslip]);

    const formatMoney = (v: any) => {
        const num = Number(v) || 0;
        return num.toLocaleString('vi-VN');
    };

    const moneyFormatter = (v: number | string | undefined) =>
        v === undefined || v === null || v === '' ? '' : `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

    const [searchText, setSearchText] = useState('');
    const [dateRange, setDateRange] = useState<any>(null);

    const filteredPayslips = useMemo(() => {
        let result = payslips;
        if (searchText) {
            result = result.filter(p => p.employee?.full_name?.toLowerCase().includes(searchText.toLowerCase()));
        }
        if (dateRange && dateRange.length === 2) {
            const start = dateRange[0].startOf('month');
            const end = dateRange[1].endOf('month');
            result = result.filter(p => {
                // Tạo một ngày giả định đại diện cho phiếu lương (ngày 1 của tháng đó)
                const pDate = dayjs(`${p.year}-${p.month}-01`);
                return pDate.isAfter(start.subtract(1, 'day')) && pDate.isBefore(end.add(1, 'day'));
            });
        }
        return result;
    }, [payslips, searchText, dateRange]);

    const totalFilteredNetSalary = useMemo(() => {
        return filteredPayslips.reduce((sum, p) => sum + (Number(p.net_salary) || 0), 0);
    }, [filteredPayslips]);

    const defaulted = useMemo(() => getDefaultedPayslips(filteredPayslips), [filteredPayslips]);

    // Auto calculate when month/year/employee changes
    const autoCalcDays = async () => {
        const empId = form.getFieldValue('employee_id');
        const month = form.getFieldValue('month');
        const year = form.getFieldValue('year');
        if (empId && month && year) {
            const emp = employees.find(e => e.id === empId);
            const daysPerWeek = emp?.work_shift?.work_days_per_week || 6;
            const stdDays = calcStandardWorkDays(year, month, daysPerWeek);
            try {
                const res = await api.get('/hr/payslips/work-summary', {
                    params: { employee_id: empId, month, year },
                });
                const summary = res.data;
                setWorkSummary(summary || null);
                initialDays.current = summary?.standard_work_days ?? stdDays;
                form.setFieldsValue({
                    standard_work_days: initialDays.current,
                    actual_work_days: summary?.actual_work_days ?? stdDays,
                });
            } catch (e) {
                setWorkSummary(null);
                initialDays.current = stdDays;
                form.setFieldsValue({
                    standard_work_days: stdDays,
                    actual_work_days: emp?.work_shift?.calc_type === 'HOURLY' ? 0 : stdDays,
                });
            }
        }
    };

    const handleSave = async (values: any, confirm26 = false) => {
        // Chỉ bỏ ô Chuẩn không đổi khi SỬA phiếu. Khi tạo mới, ô Chuẩn tự điền theo lịch/ca
        // phải được gửi để máy chủ tính lương đúng (không rơi về mặc định 26).
        const payload = editing || confirm26 ? buildPayslipPayload(values, initialDays.current, confirm26) : values;
        try {
            if (editing) {
                await api.put(`/hr/payslips/${editing.id}`, payload);
                message.success('Đã cập nhật phiếu lương');
            } else {
                await api.post('/hr/payslips', payload);
                message.success('Đã tạo phiếu lương');
            }
            setModal(false);
            form.resetFields();
            setEditing(null);
            setWorkSummary(null);
            onRefresh();
        } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi lưu phiếu'); }
    };

    const handleEdit = (payslip: any) => {
        initialDays.current = payslip.standard_work_days;
        setEditing(payslip);
        setWorkSummary(null);
        form.setFieldsValue({
            ...payslip,
            employee_id: payslip.employee_id || payslip.employee?.id,
        });
        setModal(true);
    };

    const standardWarning = (rows: any[]) => {
        if (!rows.length) return null;
        const target = canUpdateHr && rows.find(p => !p.is_paid && !p.is_approved);
        const path = 'Sửa phiếu lương → ô “Chuẩn”';
        return (
            <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={<>
                Đang dùng công chuẩn mặc định 26 ngày cho {rows.length} phiếu — khai báo công chuẩn tại{' '}
                {target ? <Button type="link" style={{ padding: 0 }} onClick={() => {
                    setViewPayslip(null);
                    handleEdit(target);
                }}>{path}</Button> : path}.
            </>} />
        );
    };

    const handleDelete = async (id: number) => {
        try {
            await api.delete(`/hr/payslips/${id}`);
            message.success('Đã xóa phiếu lương');
            onRefresh();
        } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi xóa'); }
    };

    const handleApprove = async (id: number) => {
        try {
            await api.post('/hr/payslips/' + id + '/approve');
            message.success('Đã duyệt phiếu lương');
            onRefresh();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi duyệt phiếu lương');
        }
    };

    const openPayModal = (payslip: any) => {
        setPayingPayslip(payslip);
        setPayAccountId((prev) => prev ?? pickDefaultCashAccountId(cashAccounts));
    };

    const handlePay = async () => {
        if (!payingPayslip || payingSubmitting) return;
        if (!payAccountId) {
            return message.warning('Vui lòng chọn quỹ / tài khoản chi lương');
        }
        setPayingSubmitting(true);
        try {
            await api.post(`/hr/payslips/${payingPayslip.id}/pay`, {
                cash_account_id: payAccountId,
                paid_date: new Date().toISOString(),
            });
            message.success('Đã thanh toán và tạo phiếu chi!');
            setPayingPayslip(null);
            onRefresh();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi thanh toán');
        } finally {
            setPayingSubmitting(false);
        }
    };

    const columns = [
        { title: 'Nhân viên', dataIndex: ['employee', 'full_name'] },
        { title: 'Tháng', render: (_: any, r: any) => `${r.month}/${r.year}` },
        ...(paymentOnly ? [] : [{ title: 'Lương CB', dataIndex: 'base_salary', render: (v: number) => formatMoney(v) },
        { title: 'Công', dataIndex: 'actual_work_days', render: (v: any, r: any) => isHourlyPayslip(r, employees) ? `${v} giờ` : `${v} ngày` }]),
        { title: 'Tổng thu', dataIndex: 'gross_income', render: (v: number) => formatMoney(v) },
        { 
            title: (
                <div>
                    Thực nhận<br/>
                    <span style={{ color: 'green', fontSize: 13 }}>∑ {formatMoney(totalFilteredNetSalary)}</span>
                </div>
            ), 
            dataIndex: 'net_salary', 
            render: (v: number) => <b style={{ color: 'green' }}>{formatMoney(v)}</b> 
        },
        {
            title: 'Trạng thái', render: (_: unknown, r: any) => r.is_paid ?
                <Tag color="green" icon={<CheckCircleOutlined />}>Đã thanh toán</Tag> :
                r.is_approved ? <Tag color="blue">Đã duyệt</Tag> : <Tag color="orange">Chờ duyệt</Tag>
        },
        {
            title: 'Thao tác',
            render: (_: any, r: any) => (
                <Space size="small">
                    {!paymentOnly && <Button size="small" onClick={() => setViewPayslip(r)}>Xem</Button>}
                    {canUpdateHr && !r.is_approved && !r.is_paid && (
                        <Popconfirm title="Duyệt và khóa phiếu lương này?" onConfirm={() => handleApprove(r.id)}>
                            <Button size="small">Duyệt</Button>
                        </Popconfirm>
                    )}
                    {canPayPayslip && r.is_approved && !r.is_paid && (
                        <Button size="small" type="primary" icon={<DollarOutlined />} onClick={() => openPayModal(r)}>Chi</Button>
                    )}
                    {!r.is_paid && !r.is_approved && canUpdateHr && (
                        <Button size="small" icon={<EditOutlined />} onClick={() => handleEdit(r)} />
                    )}
                    {!r.is_paid && !r.is_approved && canDeleteHr && (
                        <Popconfirm title="Xóa phiếu lương này?" onConfirm={() => handleDelete(r.id)}>
                            <Button size="small" danger icon={<DeleteOutlined />} />
                        </Popconfirm>
                    )}
                </Space>
            )
        }
    ];

    return (
        <>
            <Space style={{ marginBottom: 16 }}>
                {!paymentOnly && canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => { initialDays.current = null; setEditing(null); setWorkSummary(null); form.resetFields(); setModal(true); }}>
                    Tạo phiếu lương
                </Button>}
                <Input.Search
                    placeholder="Tìm tên nhân viên..."
                    allowClear
                    onSearch={val => setSearchText(val)}
                    onChange={e => setSearchText(e.target.value)}
                    style={{ width: 220 }}
                />
                {paymentOnly && <DatePicker.RangePicker
                    picker="month"
                    format="MM/YYYY"
                    onChange={(dates) => setDateRange(dates)}
                    placeholder={['Từ tháng', 'Đến tháng']}
                    allowClear
                />}
            </Space>
            {standardWarning(defaulted)}
            <Table
                dataSource={filteredPayslips}
                columns={columns}
                rowKey="id"
                size="small"
                scroll={{ x: 800 }}
                pagination={{ pageSize: 10, showSizeChanger: false }}
            />

            {/* Create Modal */}
            <Modal title={editing ? "Sửa phiếu lương" : "Tạo phiếu lương"} open={modal} onCancel={() => { setModal(false); setEditing(null); setWorkSummary(null); form.resetFields(); }} onOk={() => form.submit()} width={650}>
                {editing?.standard_work_days_defaulted && <Alert type="warning" showIcon
                    message="Phiếu đang dùng công chuẩn mặc định 26 ngày. Bấm xác nhận để lưu phiếu với 26 ngày hoặc sửa ô “Chuẩn”."
                    action={<Button size="small" disabled={Number(standardDays) !== 26}
                        onClick={() => form.validateFields().then(values => handleSave(values, true), () => {})}>
                        Xác nhận dùng 26
                    </Button>}
                />}
                <Form form={form} layout="vertical" onFinish={handleSave}>
                    <Form.Item name="employee_id" label="Nhân viên" rules={[{ required: true }]}>
                        <Select notFoundContent={<EmptyOptionsHint {...employeeState} hasOptions={employees.length > 0} label="nhân viên" to="/hr" />} onChange={async (id) => {
                            const emp = employees.find(e => e.id === id);
                            if (emp) {
                                form.setFieldsValue({ base_salary: emp.base_salary });
                                // Auto calc standard days if month/year set
                                const month = form.getFieldValue('month');
                                const year = form.getFieldValue('year');
                                if (month && year) {
                                    await autoCalcDays();
                                }
                            }
                        }}>
                            {employees.map(e => <Option key={e.id} value={e.id}>{e.full_name}</Option>)}
                        </Select>
                    </Form.Item>
                    <Row gutter={16}>
                        <Col span={6}>
                            <Form.Item name="month" label="Tháng" rules={[{ required: true }]}>
                                <Select onChange={() => autoCalcDays()}>
                                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => <Option key={m} value={m}>Tháng {m}</Option>)}
                                </Select>
                            </Form.Item>
                        </Col>
                        <Col span={6}><Form.Item name="year" label="Năm" rules={[{ required: true }]}><InputNumber min={2020} style={{ width: '100%' }} onChange={() => autoCalcDays()} /></Form.Item></Col>
                        <Col span={6}><Form.Item name="standard_work_days" label="Chuẩn"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
                        <Col span={6}><Form.Item name="actual_work_days" label="Thực tế" rules={[{ required: true }]}><InputNumber min={0} style={{ width: '100%' }} step={0.5} /></Form.Item></Col>
                    </Row>
                    {workSummary && (
                        <div style={{ marginBottom: 12, fontSize: 12, color: '#666' }}>
                            Nguồn số công: <b>{formatWorkDaysSourceLabel(workSummary.work_days_source)}</b>
                            {workSummary.calc_type === 'HOURLY' ? ` | Giờ làm thực tế: ${workSummary.actual_work_days} giờ` : ''}
                            {workSummary.calc_type === 'HOURLY' ? ` | Giờ nghỉ đã trừ: ${formatBreakHoursLabel(workSummary.break_hours)}` : ''}
                            {workSummary.unpaid_leave_days > 0 ? ` | Nghỉ không lương: ${workSummary.unpaid_leave_days} ngày` : ''}
                            {workSummary.paid_leave_days > 0 ? ` | Nghỉ có lương đã cộng: ${workSummary.paid_leave_days} ngày` : ''}
                            {workSummary.overtime_hours > 0 ? ` | OT tham khảo: ${workSummary.overtime_hours} giờ` : ''}
                        </div>
                    )}
                    {workDaysAlternatives && (
                        <Alert
                            type="warning"
                            showIcon
                            style={{ marginBottom: 12 }}
                            message="Hai cách tính công đang lệch nhau"
                            description={(
                                <div>
                                    <div>
                                        Theo chấm công: <b>{workDaysAlternatives.attendanceBasedDays} ngày</b> (ngày có chấm công + nghỉ có lương đã duyệt).
                                        {' '}Theo công chuẩn: <b>{workDaysAlternatives.standardBasedDays} ngày</b> (công chuẩn trừ nghỉ không lương, ngày vắng và nửa ngày).
                                    </div>
                                    <div>Nếu chấm công trong tháng chưa đầy đủ, nên dùng số theo công chuẩn. Kiểm tra lại rồi chọn:</div>
                                    <Space style={{ marginTop: 8 }} wrap>
                                        <Button size="small" onClick={() => form.setFieldsValue({ actual_work_days: workDaysAlternatives.attendanceBasedDays })}>
                                            Dùng theo chấm công ({workDaysAlternatives.attendanceBasedDays})
                                        </Button>
                                        <Button size="small" onClick={() => form.setFieldsValue({ actual_work_days: workDaysAlternatives.standardBasedDays })}>
                                            Dùng theo công chuẩn ({workDaysAlternatives.standardBasedDays})
                                        </Button>
                                    </Space>
                                </div>
                            )}
                        />
                    )}
                    <Row gutter={16}>
                        <Col span={12}><Form.Item name="base_salary" label="Lương cơ bản"><InputNumber min={0} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} /></Form.Item></Col>
                        <Col span={12}><Form.Item name="bonus" label="Thưởng"><InputNumber min={0} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} /></Form.Item></Col>
                    </Row>
                    <Row gutter={16}>
                        <Col span={8}><Form.Item name="allowance_meal" label="PC Ăn trưa"><InputNumber min={0} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} /></Form.Item></Col>
                        <Col span={8}><Form.Item name="allowance_transport" label="PC Đi lại"><InputNumber min={0} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} /></Form.Item></Col>
                        <Col span={8}><Form.Item name="allowance_phone" label="PC Điện thoại"><InputNumber min={0} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} /></Form.Item></Col>
                    </Row>
                    <Row gutter={16}>
                        <Col span={8}><Form.Item name="union_fee" label="Công đoàn"><InputNumber min={0} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} /></Form.Item></Col>
                        <Col span={8}><Form.Item name="tax_income" label="Thuế TNCN"><InputNumber min={0} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} /></Form.Item></Col>
                        <Col span={8}><Form.Item name="other_deductions" label="Khấu trừ khác"><InputNumber min={0} precision={0} style={{ width: '100%' }} formatter={moneyFormatter} /></Form.Item></Col>
                    </Row>
                    <Form.Item name="include_insurance" valuePropName="checked" initialValue={true}>
                        <Checkbox>Tính các loại Bảo Hiểm (BHXH, BHYT, BHTN)</Checkbox>
                    </Form.Item>
                </Form>
            </Modal>

            {/* View Payslip Modal */}
            <Modal title="Phiếu Lương" open={!!viewPayslip} onCancel={() => setViewPayslip(null)} footer={null} width={screens.md ? '50vw' : '80vw'}>
                {viewPayslip?.standard_work_days_defaulted && standardWarning([viewPayslip])}
                {viewPayslip && (
                    <div style={{ fontFamily: 'Arial, sans-serif', fontSize: 13 }}>
                        {/* Header với Logo */}
                        <div style={{ textAlign: 'center', marginBottom: 16 }}>
                            {companyBrandInfo.name && (
                                <div style={{ fontSize: 28, fontWeight: 'bold', color: '#272F72', marginBottom: 4 }}>{companyBrandInfo.name}</div>
                            )}
                            <h3 style={{ margin: 0, fontSize: 16 }}>BẢNG THANH TOÁN LƯƠNG</h3>
                            <p style={{ margin: '4px 0 0', color: '#666' }}>Tháng {viewPayslip.month} / {viewPayslip.year}</p>
                        </div>
                        <Divider style={{ margin: '8px 0' }} />
                        <p><b>Nhân viên:</b> {viewPayslip.employee?.full_name}</p>
                        <p><b>Chức vụ:</b> {viewPayslip.employee?.position || '-'}</p>
                        <p><b>Phòng ban:</b> {viewPayslip.employee?.department || '-'}</p>
                        <Divider style={{ margin: '8px 0' }} />

                        <div style={{ background: '#f5f5f5', padding: 8, marginBottom: 8, fontWeight: 'bold' }}>THU NHẬP</div>
                        <Row><Col span={14}>Lương cơ bản</Col><Col span={10} style={{ textAlign: 'right' }}>{formatMoney(viewPayslip.base_salary)}</Col></Row>
                        {(() => {
                            const workHoursInfo = getPayslipWorkHoursBreakdown(viewPayslip, employees);
                            return (
                                <>
                                    <Row>
                                        <Col span={14}>
                                            {workHoursInfo.isHourly
                                                ? `Giờ làm thực tế: ${viewPayslip.actual_work_days} giờ`
                                                : `Ngày công: ${viewPayslip.actual_work_days}/${viewPayslip.standard_work_days || 26}`}
                                        </Col>
                                        <Col span={10} style={{ textAlign: 'right' }}>{formatMoney(viewPayslip.actual_salary)}</Col>
                                    </Row>
                                    {workHoursInfo.showBreakRow && (
                                        <Row style={{ color: '#666', fontSize: 12 }}>
                                            <Col span={14}>Giờ nghỉ đã trừ</Col>
                                            <Col span={10} style={{ textAlign: 'right' }}>{formatBreakHoursLabel(workHoursInfo.breakHours)}</Col>
                                        </Row>
                                    )}
                                </>
                            );
                        })()}
                        {viewPayslip.work_days_source && (
                            <Row style={{ color: '#666', fontSize: 12 }}>
                                <Col span={14}>Nguồn số công</Col>
                                <Col span={10} style={{ textAlign: 'right' }}>{formatWorkDaysSourceLabel(viewPayslip.work_days_source)}</Col>
                            </Row>
                        )}
                        {Number(viewPayslip.overtime_hours) > 0 && (
                            <Row style={{ color: '#666', fontSize: 12 }}>
                                <Col span={14}>Giờ làm thêm (OT - tham khảo)</Col>
                                <Col span={10} style={{ textAlign: 'right' }}>{viewPayslip.overtime_hours} giờ</Col>
                            </Row>
                        )}
                        <Row><Col span={14}>PC Ăn trưa</Col><Col span={10} style={{ textAlign: 'right' }}>{formatMoney(viewPayslip.allowance_meal)}</Col></Row>
                        <Row><Col span={14}>PC Đi lại</Col><Col span={10} style={{ textAlign: 'right' }}>{formatMoney(viewPayslip.allowance_transport)}</Col></Row>
                        <Row><Col span={14}>PC Điện thoại</Col><Col span={10} style={{ textAlign: 'right' }}>{formatMoney(viewPayslip.allowance_phone)}</Col></Row>
                        <Row><Col span={14}>Thưởng</Col><Col span={10} style={{ textAlign: 'right' }}>{formatMoney(viewPayslip.bonus)}</Col></Row>
                        <Row style={{ fontWeight: 'bold', marginTop: 8, background: '#fafafa', padding: '4px 0' }}><Col span={14}>TỔNG THU NHẬP</Col><Col span={10} style={{ textAlign: 'right' }}>{formatMoney(viewPayslip.gross_income)}</Col></Row>

                        <div style={{ background: '#fff1f0', padding: 8, margin: '16px 0 8px', fontWeight: 'bold' }}>KHẤU TRỪ</div>
                        <Row><Col span={14}>BHXH (8%)</Col><Col span={10} style={{ textAlign: 'right', color: '#cf1322' }}>-{formatMoney(viewPayslip.bhxh_employee)}</Col></Row>
                        <Row><Col span={14}>BHYT (1.5%)</Col><Col span={10} style={{ textAlign: 'right', color: '#cf1322' }}>-{formatMoney(viewPayslip.bhyt_employee)}</Col></Row>
                        <Row><Col span={14}>BHTN (1%)</Col><Col span={10} style={{ textAlign: 'right', color: '#cf1322' }}>-{formatMoney(viewPayslip.bhtn_employee)}</Col></Row>
                        <Row><Col span={14}>Công đoàn</Col><Col span={10} style={{ textAlign: 'right', color: '#cf1322' }}>-{formatMoney(viewPayslip.union_fee)}</Col></Row>
                        <Row><Col span={14}>Thuế TNCN</Col><Col span={10} style={{ textAlign: 'right', color: '#cf1322' }}>-{formatMoney(viewPayslip.tax_income)}</Col></Row>
                        <Row><Col span={14}>Khấu trừ khác</Col><Col span={10} style={{ textAlign: 'right', color: '#cf1322' }}>-{formatMoney(viewPayslip.other_deductions)}</Col></Row>

                        <Divider style={{ margin: '16px 0 8px' }} />
                        <Row style={{ fontSize: 18, fontWeight: 'bold', color: '#52c41a', background: '#f6ffed', padding: '8px', borderRadius: 4 }}>
                            <Col span={14}>THỰC NHẬN</Col>
                            <Col span={10} style={{ textAlign: 'right' }}>{formatMoney(viewPayslip.net_salary)} đ</Col>
                        </Row>

                        <div style={{ background: '#e6f7ff', padding: 8, marginTop: 16, fontSize: 11, borderRadius: 4 }}>
                            <b>Công ty đóng:</b> BHXH {formatMoney(viewPayslip.bhxh_company)} | BHYT {formatMoney(viewPayslip.bhyt_company)} | BHTN {formatMoney(viewPayslip.bhtn_company)}
                        </div>
                    </div>
                )}
            </Modal>

            <Modal
                title={`Xác nhận thanh toán lương - ${payingPayslip?.employee?.full_name || ''}`}
                open={!!payingPayslip}
                onCancel={() => { if (!payingSubmitting) setPayingPayslip(null); }}
                onOk={handlePay}
                confirmLoading={payingSubmitting}
                okButtonProps={{ disabled: payingSubmitting }}
                cancelButtonProps={{ disabled: payingSubmitting }}
                maskClosable={!payingSubmitting}
                closable={!payingSubmitting}
                okText="Xác nhận chi lương"
            >
                {payingPayslip && (
                    <Form layout="vertical">
                        <div style={{ marginBottom: 12 }}>
                            Kỳ lương: <b>Tháng {payingPayslip.month}/{payingPayslip.year}</b> — Số tiền:{' '}
                            <b style={{ color: '#cf1322' }}>{formatMoney(payingPayslip.net_salary)} đ</b>
                        </div>
                        <Form.Item label="Quỹ / Tài khoản chi lương" required>
                            <CashAccountSelect
                                accounts={cashAccounts}
                                value={payAccountId}
                                onChange={setPayAccountId}
                                autoSelectDefault
                            />
                        </Form.Item>
                    </Form>
                )}
            </Modal>
        </>
    );
};

export default PayslipTab;
