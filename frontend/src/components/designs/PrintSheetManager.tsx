import { openFileUrl } from '../../utils/privateFile';
import React, { useState, useEffect } from 'react';
import { Table, Button, Space, DatePicker, Select, Tag, message, Alert } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';

const { Option } = Select;
const printStatuses = ['SENT_TO_PRINT', 'PRINTING', 'PRINT_DONE'];

const PrintSheetManager: React.FC = () => {
    const [orders, setOrders] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string>('');
    const canView = usePermission(['PRODUCT', 'PRODUCTION'], 'view');

    useEffect(() => {
        if (canView) {
            fetchPrintOrders();
        } else {
            setErrorMsg('Cần quyền PRODUCT:view hoặc PRODUCTION:view để xem danh sách in.');
        }
    }, [canView]);

    const fetchPrintOrders = async () => {
        setLoading(true);
        setErrorMsg('');
        try {
            // API /designs/orders chỉ nhận một trạng thái mỗi lần (status là enum; chuỗi CSV gây lỗi 500).
            const batches = await Promise.all(printStatuses.map(async status => {
                const { data } = await api.get('/designs/orders', { params: { status } });
                return Array.isArray(data) ? data.filter(order => order.status === status) : [];
            }));
            const merged = [...new Map(batches.flat().map(order => [order.id, order])).values()];
            merged.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
            setOrders(merged);
        } catch (error: any) {
            if (error.response?.status === 403) {
                setErrorMsg('Bạn không có quyền truy cập dữ liệu in ấn (yêu cầu PRODUCT:view hoặc PRODUCTION:view).');
            } else if (error.response?.status === 402) {
                setErrorMsg('Tính năng Thiết kế yêu cầu kích hoạt gói DESIGN.');
            } else {
                message.error('Lỗi khi tải danh sách in');
            }
        }
        setLoading(false);
    };

    const handleExportExcel = () => {
        // Mock export
        message.info('Tính năng xuất Excel đang được xây dựng');
    };

    const columns = [
        { title: 'Tên đơn vị', dataIndex: 'school_name', render: (t: string) => <b>{t}</b> },
        { title: 'Sản phẩm', render: (r: any) => `${r.product_type} ${r.product_style ? `(${r.product_style})` : ''}` },
        { 
            title: 'File chốt thiết kế', 
            dataIndex: 'final_design_file', 
            render: (url: string) => url ? <Button type="link" onClick={() => void openFileUrl(url)}>Tải file</Button> : <span style={{color: 'red'}}>Thiếu file</span> 
        },
        { title: 'Màu nền', dataIndex: 'background_color' },
        { title: 'Màu chữ', dataIndex: 'print_text_color' },
        { title: 'Kích thước', dataIndex: 'dimensions' },
        { title: 'Loại in', dataIndex: 'print_type', render: (t: string) => t || 'In lưới' },
        { title: 'SL', dataIndex: 'quantity', render: (t: number) => <b>{t}</b> },
        { title: 'Ghi chú kỹ thuật', dataIndex: 'notes' },
        { 
            title: 'Trạng thái in', 
            dataIndex: 'status',
            render: (t: string) => {
                if (t === 'PRINT_DONE') return <Tag color="success">Đã in xong</Tag>;
                if (t === 'PRINTING') return <Tag color="processing">Đang in</Tag>;
                return <Tag color="default">Chờ in</Tag>;
            }
        },
        { title: 'Deadline', dataIndex: 'print_deadline', render: (t: string) => t ? new Date(t).toLocaleDateString() : '-' },
    ];

    return (
        <div>
            {errorMsg && (
                <Alert
                    type="warning"
                    showIcon
                    message={errorMsg}
                    style={{ marginBottom: 16 }}
                />
            )}
            <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between' }}>
                <Space>
                    <DatePicker.RangePicker />
                    <Select defaultValue="ALL" style={{ width: 150 }}>
                        <Option value="ALL">Tất cả trạng thái</Option>
                        <Option value="PENDING">Chờ in</Option>
                        <Option value="PRINTING">Đang in</Option>
                        <Option value="DONE">Đã xong</Option>
                    </Select>
                </Space>
                <Button type="primary" icon={<DownloadOutlined />} onClick={handleExportExcel} style={{ background: '#108ee9' }}>
                    Xuất Bảng Gửi Xưởng (.xlsx)
                </Button>
            </div>

            <Table 
                dataSource={orders} 
                columns={columns} 
                rowKey="id" 
                loading={loading}
                pagination={false}
                bordered
                size="small"
                scroll={{ x: 1200 }}
            />
        </div>
    );
};

export default PrintSheetManager;
