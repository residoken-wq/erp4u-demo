import React, { useEffect, useState } from 'react';
import { Form, Input, InputNumber, Select, DatePicker, Row, Col, Button, message, Upload, Alert } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import moment from 'moment';

const { Option } = Select;
const { TextArea } = Input;

interface DesignOrderFormProps {
    initialValues?: any;
    onSuccess: () => void;
}

// Ô chọn đơn bán (tìm theo mã đơn/khách). Không có quyền xem đơn bán -> quay về ô nhập ID như cũ.
const SalesOrderPicker: React.FC<{ value?: any; onChange?: (v: any) => void }> = ({ value, onChange }) => {
    const canViewSales = usePermission('SALES', 'view');
    const [orders, setOrders] = useState<any[] | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (!canViewSales) return;
        let alive = true;
        api.get('/sales?lite=1')
            .then(res => { if (alive) setOrders(Array.isArray(res.data) ? res.data : (res.data?.data ?? [])); })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [canViewSales]);
    if (!canViewSales || failed) {
        return <Input value={value ?? ''} onChange={e => onChange?.(e.target.value)} placeholder="Nhập ID đơn bán" />;
    }
    const options = (orders || []).map((o: any) => ({
        value: o.id,
        label: `${o.order_code || `#${o.id}`}${o.customer?.name ? ` — ${o.customer.name}` : ''}`,
    }));
    return (
        <Select
            showSearch
            allowClear
            loading={orders === null}
            value={value === '' ? undefined : value}
            onChange={v => onChange?.(v ?? null)}
            options={options}
            optionFilterProp="label"
            placeholder="Chọn đơn bán theo mã đơn hoặc tên khách"
        />
    );
};

const DesignOrderForm: React.FC<DesignOrderFormProps> = ({ initialValues, onSuccess }) => {
    const [form] = Form.useForm();
    const isEdit = Boolean(initialValues && initialValues.id);
    const { canCreate, canUpdate } = usePermission(['PRODUCT', 'PRODUCTION']);
    const hasPermissionToSave = isEdit ? canUpdate : canCreate;

    useEffect(() => {
        if (initialValues) {
            form.setFieldsValue({
                ...initialValues,
                design_deadline: initialValues.design_deadline ? moment(initialValues.design_deadline) : null,
                print_deadline: initialValues.print_deadline ? moment(initialValues.print_deadline) : null,
                print_content: typeof initialValues.print_content === 'string' ? JSON.parse(initialValues.print_content) : initialValues.print_content
            });
        }
    }, [initialValues, form]);

    const handleFinish = async (values: any) => {
        if (!hasPermissionToSave) {
            message.error(isEdit ? 'Cần quyền sửa (PRODUCT:update hoặc PRODUCTION:update).' : 'Cần quyền tạo (PRODUCT:create hoặc PRODUCTION:create).');
            return;
        }
        try {
            const payload = {
                ...values,
                design_deadline: values.design_deadline ? values.design_deadline.format('YYYY-MM-DD') : null,
                print_deadline: values.print_deadline ? values.print_deadline.format('YYYY-MM-DD') : null,
            };

            if (initialValues && initialValues.id) {
                await api.put(`/designs/orders/${initialValues.id}`, payload);
                message.success('Cập nhật thành công');
            } else {
                await api.post('/designs/orders', payload);
                message.success('Tạo đơn thiết kế thành công');
            }
            onSuccess();
        } catch (error: any) {
            if (error.response?.status === 403) {
                message.error('Bạn không có quyền thực hiện thao tác này.');
            } else if (error.response?.status === 402) {
                message.warning('Tính năng thuộc gói DESIGN chưa được kích hoạt.');
            } else {
                message.error('Có lỗi xảy ra');
            }
        }
    };

    return (
        <Form form={form} layout="vertical" onFinish={handleFinish}>
            <Row gutter={16}>
                <Col span={12}>
                    <Form.Item label="Tên đơn vị (Tiếng Việt/Anh)" name="school_name" rules={[{ required: true, message: 'Vui lòng nhập tên đơn vị' }]}>
                        <Input />
                    </Form.Item>
                </Col>
                <Col span={12}>
                    <Form.Item label="Liên kết Đơn bán (SO)" name="sales_order_id">
                        <SalesOrderPicker />
                    </Form.Item>
                </Col>
            </Row>

            <Row gutter={16}>
                <Col span={8}>
                    <Form.Item label="Loại sản phẩm" name="product_type" rules={[{ required: true }]}>
                        <Select>
                            <Option value="Túi">Túi</Option>
                            <Option value="Gối">Gối</Option>
                            <Option value="Chăn">Chăn</Option>
                            <Option value="Tấm lót">Tấm lót</Option>
                            <Option value="Bộ combo">Bộ combo</Option>
                        </Select>
                    </Form.Item>
                </Col>
                <Col span={8}>
                    <Form.Item label="Kích thước" name="dimensions" rules={[{ required: true }]}>
                        <Input placeholder="VD: 50x41 cm" />
                    </Form.Item>
                </Col>
                <Col span={8}>
                    <Form.Item label="Số lượng đặt" name="quantity" rules={[{ required: true }]}>
                        <InputNumber style={{ width: '100%' }} />
                    </Form.Item>
                </Col>
            </Row>

            <Row gutter={16}>
                <Col span={8}>
                    <Form.Item label="Kiểu (VD: ba lô rút)" name="product_style">
                        <Input />
                    </Form.Item>
                </Col>
                <Col span={8}>
                    <Form.Item label="Mã màu nền túi" name="background_color">
                        <Input placeholder="VD: pc107" />
                    </Form.Item>
                </Col>
                <Col span={8}>
                    <Form.Item label="Màu in nội dung" name="print_text_color">
                        <Input placeholder="VD: Trắng/Đen/Vàng" />
                    </Form.Item>
                </Col>
            </Row>

            <Row gutter={16}>
                <Col span={12}>
                    <Form.Item label="Nguồn Logo" name="logo_source">
                        <Select>
                            <Option value="SELF_CHECK">Tự kiếm (Ưu tiên)</Option>
                            <Option value="DESIGN_TEAM">Nhờ thiết kế check</Option>
                        </Select>
                    </Form.Item>
                </Col>
                <Col span={12}>
                    <Form.Item label="Số lượng màu test" name="test_color_count">
                        <InputNumber min={0} max={2} style={{ width: '100%' }} placeholder="Tối đa 2 màu" />
                    </Form.Item>
                </Col>
            </Row>

            <Form.Item label="Nội dung cần in (Địa chỉ, Hotline, Slogan, Tên lớp...)" name={['print_content', 'details']}>
                <TextArea rows={3} placeholder="Mô tả chi tiết các nội dung cần in..." />
            </Form.Item>

            <Row gutter={16}>
                <Col span={12}>
                    <Form.Item label="Deadline Thiết Kế" name="design_deadline">
                        <DatePicker style={{ width: '100%' }} />
                    </Form.Item>
                </Col>
                <Col span={12}>
                    <Form.Item label="Deadline In" name="print_deadline">
                        <DatePicker style={{ width: '100%' }} />
                    </Form.Item>
                </Col>
            </Row>

            <Form.Item label="Ghi chú thêm" name="notes">
                <TextArea rows={2} />
            </Form.Item>

            {!hasPermissionToSave && (
                <Alert
                    type="warning"
                    showIcon
                    message="Không có quyền lưu"
                    description={`Bạn cần quyền ${isEdit ? 'PRODUCT:update hoặc PRODUCTION:update' : 'PRODUCT:create hoặc PRODUCTION:create'} để lưu đơn thiết kế.`}
                    style={{ marginBottom: 16 }}
                />
            )}
            <Form.Item>
                <Button type="primary" htmlType="submit" block disabled={!hasPermissionToSave}>
                    Lưu Đơn Thiết Kế
                </Button>
            </Form.Item>
        </Form>
    );
};

export default DesignOrderForm;
