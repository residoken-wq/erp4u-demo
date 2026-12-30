import { openFileUrl } from '../../utils/privateFile';
import React, { useState, useEffect, useMemo } from 'react';
import { Table, Button, Space, DatePicker, Select, Tag, message, Alert } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import type dayjs from 'dayjs';
import api from '../../utils/api';
import usePermission from '../../hooks/usePermission';
import { formatVnDate } from '../../utils/dateUtils';
import {
    exportPrintSheetToExcel,
    filterPrintOrders,
    getPrintStatusLabel,
} from '../../utils/printSheetHelpers';

const { Option } = Select;
const printStatuses = ['SENT_TO_PRINT', 'PRINTING', 'PRINT_DONE'];

const PrintSheetManager: React.FC = () => {
    const [orders, setOrders] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string>('');
    const [deadlineRange, setDeadlineRange] = useState<[dayjs.Dayjs | null, dayjs.Dayjs | null] | null>(null);
    const [statusFilter, setStatusFilter] = useState<string>('ALL');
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

    const filteredOrders = useMemo(
        () => filterPrintOrders(orders, deadlineRange, statusFilter),
        [orders, deadlineRange, statusFilter],
    );

    const handleExportExcel = async () => {
        if (filteredOrders.length === 0) return;
        setExporting(true);
        try {
            await exportPrintSheetToExcel(filteredOrders);
            message.success('Xuất bảng gửi xưởng thành công');
        } catch {
            message.error('Không thể xuất bảng gửi xưởng');
        } finally {
            setExporting(false);
        }
    };

    const columns = [
        { title: 'Tên đơn vị', dataIndex: 'school_name', render: (t: string) => <b>{t}</b> },
        { title: 'Sản phẩm', render: (r: any) => `${r.product_type || ''} ${r.product_style ? `(${r.product_style})` : ''}`.trim() },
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
                const label = getPrintStatusLabel(t);
                if (t === 'PRINT_DONE') return <Tag color="success">{label}</Tag>;
                if (t === 'PRINTING') return <Tag color="processing">{label}</Tag>;
                return <Tag color="default">{label}</Tag>;
            }
        },
        { title: 'Hạn in', dataIndex: 'print_deadline', render: (t: string) => formatVnDate(t) },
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
                    <DatePicker.RangePicker
                        value={deadlineRange as any}
                        onChange={(dates) => setDeadlineRange(dates as [dayjs.Dayjs | null, dayjs.Dayjs | null] | null)}
                        format="DD/MM/YYYY"
                        allowClear
                        placeholder={['Từ ngày', 'Đến ngày']}
                    />
                    <Select value={statusFilter} onChange={setStatusFilter} style={{ width: 150 }}>
                        <Option value="ALL">Tất cả trạng thái</Option>
                        <Option value="SENT_TO_PRINT">Chờ in</Option>
                        <Option value="PRINTING">Đang in</Option>
                        <Option value="PRINT_DONE">Đã in xong</Option>
                    </Select>
                </Space>
                <Button
                    type="primary"
                    icon={<DownloadOutlined />}
                    onClick={handleExportExcel}
                    disabled={filteredOrders.length === 0 || exporting}
                    loading={exporting}
                    style={filteredOrders.length === 0 ? undefined : { background: '#108ee9' }}
                >
                    Xuất Bảng Gửi Xưởng (.xlsx)
                </Button>
            </div>

            <Table 
                dataSource={filteredOrders} 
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
