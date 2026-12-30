import React, { useEffect, useRef, useState } from 'react';
import { Modal, Upload, Button, message, Alert, List, Typography, Progress, Table, Space } from 'antd';
import { InboxOutlined, DownloadOutlined, CheckCircleOutlined, CloseCircleOutlined, WarningOutlined, FileExcelOutlined, ReloadOutlined } from '@ant-design/icons';
import api from '../utils/api';
import { formatCurrencyVND } from '../utils/alertsHelper';
import {
    buildImportErrorCsv,
    countImportErrorRows,
    formatImportErrorLocation,
    importErrorCsvFileName,
    summarizeSalesImportPreview,
    type ImportErrorItem,
    type ImportWarningItem,
    type SalesImportPreview,
    type SalesImportPreviewOrder,
} from '../utils/salesImportPreview';

const { Dragger } = Upload;
const { Text } = Typography;

interface ExcelUploadModalProps {
    open: boolean;
    onClose: () => void;
    onSuccess?: () => void;
    type: 'sales' | 'customers' | 'products' | 'materials' | 'boms' | 'combos' | 'suppliers' | 'customer-opening-balances';
    title?: string;
    /** P16: bật bước kiểm tra + xem trước (dryRun) trước khi ghi. Hiện chỉ backend `sales` hỗ trợ. */
    supportsPreview?: boolean;
}

interface UploadResult {
    count: number;
    errors?: ImportErrorItem[];
    warnings?: Array<{ row?: number; code?: string; warning?: string } & ImportWarningItem>;
    errorRowCount?: number;
}

/** Endpoint có chế độ `?dryRun=1` (đường dẫn cố định, không ghép từ tên loại). */
const PREVIEW_ENDPOINTS: Partial<Record<ExcelUploadModalProps['type'], string>> = {
    sales: '/upload/sales',
};

function downloadErrorCsv(errors: ImportErrorItem[]) {
    const blob = new Blob([buildImportErrorCsv(errors)], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', importErrorCsvFileName());
    document.body.appendChild(link);
    link.click();
    link.parentNode?.removeChild(link);
    window.URL.revokeObjectURL(url);
}

const ErrorList: React.FC<{ errors: ImportErrorItem[] }> = ({ errors }) => (
    <List
        size="small"
        bordered
        dataSource={errors}
        style={{ maxHeight: 240, overflow: 'auto', marginTop: 8 }}
        renderItem={(item) => {
            const location = formatImportErrorLocation(item);
            return (
                <List.Item>
                    <Text type="danger">{location ? `[${location}] ` : ''}{item.error}</Text>
                </List.Item>
            );
        }}
    />
);

const ExcelUploadModal: React.FC<ExcelUploadModalProps> = ({ open, onClose, onSuccess, type, title, supportsPreview }) => {
    const [uploading, setUploading] = useState(false);
    const [result, setResult] = useState<UploadResult | null>(null);
    const previewEndpoint = supportsPreview ? PREVIEW_ENDPOINTS[type] : undefined;
    const [preview, setPreview] = useState<SalesImportPreview | null>(null);
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const submittingRef = useRef(false);
    const countUnit = type === 'sales' ? 'đơn' : 'dòng';
    const errorCount = result?.errors?.length ?? 0;
    const warningCount = result?.warnings?.length ?? 0;

    const handleDownloadTemplate = async () => {
        try {
            const response = await api.get(`/upload/template/${type}`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `Template_${type}.xlsx`);
            document.body.appendChild(link);
            link.click();
            link.parentNode?.removeChild(link);
        } catch (error) {
            message.error('Lỗi tải mẫu');
        }
    };

    const handleUpload = async (file: File) => {
        setUploading(true);
        setResult(null);
        const formData = new FormData();
        formData.append('file', file);

        try {
            const res = await api.post<UploadResult>(`/upload/${type}`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });
            setResult(res.data);
            if (res.data.count > 0) {
                message.success(`Đã import thành công ${res.data.count} ${countUnit}!`);
                if (onSuccess) onSuccess();
            } else {
                message.warning('Không có dữ liệu nào được import.');
            }
        } catch (error: any) {
            console.error(error);
            const serverMessage = error.response?.data?.message;
            const detail = Array.isArray(serverMessage) ? serverMessage.join('; ') : serverMessage;
            message.error(detail || 'Lỗi upload file');
            setResult({ count: 0, errors: [{ error: detail || 'Lỗi server / Mạng' }] });
        } finally {
            setUploading(false);
        }
    };

    // Bước 1 → 2: kiểm tra file (dryRun), không ghi dữ liệu.
    const handlePreview = async (file: File) => {
        if (!previewEndpoint) return;
        setUploading(true);
        setResult(null);
        setPreview(null);
        const formData = new FormData();
        formData.append('file', file);
        try {
            const res = await api.post<SalesImportPreview>(previewEndpoint, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
                params: { dryRun: 1 },
            });
            setSelectedFile(file);
            setPreview(res.data);
        } catch (error: any) {
            console.error(error);
            message.error(error.response?.data?.message || 'Không kiểm tra được file');
        } finally {
            setUploading(false);
        }
    };

    // Bước 2 → 3: ghi các đơn hợp lệ (server kiểm tra lại cùng quy tắc).
    const handleConfirmImport = async () => {
        if (!previewEndpoint || !selectedFile || submittingRef.current) return;
        submittingRef.current = true;
        setSubmitting(true);
        const formData = new FormData();
        formData.append('file', selectedFile);
        try {
            const res = await api.post<UploadResult>(previewEndpoint, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });
            setResult(res.data);
            if (res.data.count > 0) {
                message.success(`Đã tạo ${res.data.count} ${countUnit} hàng`);
                if (onSuccess) onSuccess();
            } else {
                message.warning('Không có đơn hàng nào được tạo.');
            }
        } catch (error: any) {
            console.error(error);
            message.error(error.response?.data?.message || 'Lỗi nhập file');
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
        }
    };

    const reset = () => {
        setResult(null);
        setUploading(false);
        setPreview(null);
        setSelectedFile(null);
    }

    // Đang xem trước / đang gửi nhập thật: không cho đóng (tránh mất kết quả nhập).
    const busy = uploading || submitting;
    const handleClose = () => {
        if (busy) return;
        reset();
        onClose();
    };

    // Reset khi mở modal để không thấy biên nhận/xem trước cũ.
    useEffect(() => {
        if (open) reset();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const previewSummary = summarizeSalesImportPreview(preview);
    const previewColumns = [
        {
            title: 'Khách hàng',
            key: 'customer',
            render: (_: unknown, order: SalesImportPreviewOrder) => (
                <span>{order.customer_code}{order.customer_name ? ` - ${order.customer_name}` : ''}</span>
            ),
        },
        { title: 'Ngày đặt', dataIndex: 'order_date', key: 'order_date', width: 110 },
        { title: 'Dòng Excel', key: 'rows', width: 100, render: (_: unknown, order: SalesImportPreviewOrder) => order.rows.join(', ') },
        { title: 'Số mặt hàng', dataIndex: 'line_count', key: 'line_count', width: 100, align: 'right' as const },
        {
            title: 'Tổng tạm tính',
            key: 'estimated_total',
            width: 140,
            align: 'right' as const,
            render: (_: unknown, order: SalesImportPreviewOrder) => formatCurrencyVND(order.estimated_total),
        },
        {
            title: 'Cảnh báo',
            key: 'existing',
            render: (_: unknown, order: SalesImportPreviewOrder) => (order.existing_order_codes?.length
                ? <Text type="warning"><WarningOutlined /> Đã có đơn {order.existing_order_codes.join(', ')}</Text>
                : null),
        },
    ];

    const renderPreview = (data: SalesImportPreview) => {
        const errors = data.errors || [];
        const warnings = data.warnings || [];
        return (
            <div>
                <Alert
                    type={previewSummary.errorRowCount > 0 || warnings.length > 0 ? 'warning' : 'success'}
                    showIcon
                    message={`Kiểm tra file${selectedFile ? ` ${selectedFile.name}` : ''}: chưa ghi dữ liệu`}
                    description={
                        <div>
                            <p><CheckCircleOutlined /> Đơn hợp lệ sẽ tạo: <b>{previewSummary.validOrderCount}</b> (tổng tạm tính {formatCurrencyVND(previewSummary.estimatedTotal)})</p>
                            <p><CloseCircleOutlined /> Dòng lỗi: <b>{previewSummary.errorRowCount}</b></p>
                            <p><WarningOutlined /> Cảnh báo trùng: <b>{previewSummary.duplicateWarningCount + previewSummary.existingOrderWarningCount}</b></p>
                            {previewSummary.unknownSkuWarningCount > 0 && (
                                <p><WarningOutlined /> SKU chưa có trong danh mục (vẫn nhập, dòng không gắn sản phẩm): <b>{previewSummary.unknownSkuWarningCount}</b></p>
                            )}
                            {previewSummary.errorRowCount > 0 && (
                                <Text type="secondary">Dòng lỗi và cả đơn chứa dòng lỗi sẽ không được tạo. Sửa file rồi chọn lại nếu cần.</Text>
                            )}
                        </div>
                    }
                />

                {(data.orders || []).length > 0 && (
                    <div style={{ marginTop: 16 }}>
                        <Text strong>Đơn sẽ tạo:</Text>
                        <Table
                            size="small"
                            rowKey="key"
                            columns={previewColumns}
                            dataSource={data.orders}
                            pagination={{ pageSize: 10, hideOnSinglePage: true }}
                            style={{ marginTop: 8 }}
                            scroll={{ x: 'max-content' }}
                        />
                    </div>
                )}

                {errors.length > 0 && (
                    <div style={{ marginTop: 16 }}>
                        <Text strong>Lỗi cần sửa:</Text>
                        <ErrorList errors={errors} />
                    </div>
                )}

                {warnings.length > 0 && (
                    <div style={{ marginTop: 16 }}>
                        <Text strong>Cảnh báo:</Text>
                        <List
                            size="small"
                            bordered
                            dataSource={warnings}
                            style={{ maxHeight: 200, overflow: 'auto', marginTop: 8 }}
                            renderItem={(item) => (
                                <List.Item>
                                    <Text type="warning">{item.message}</Text>
                                </List.Item>
                            )}
                        />
                    </div>
                )}

                <Space style={{ marginTop: 16 }} wrap>
                    <Button
                        type="primary"
                        icon={<CheckCircleOutlined />}
                        disabled={!previewSummary.canImport || submitting}
                        loading={submitting}
                        onClick={handleConfirmImport}
                    >
                        Nhập {previewSummary.validOrderCount} đơn hợp lệ
                    </Button>
                    <Button icon={<ReloadOutlined />} disabled={submitting} onClick={reset}>Chọn file khác</Button>
                    {errors.length > 0 && (
                        <Button icon={<DownloadOutlined />} onClick={() => downloadErrorCsv(errors)}>Tải danh sách lỗi (CSV)</Button>
                    )}
                </Space>
            </div>
        );
    };

    const renderReceipt = (data: UploadResult) => {
        const errors = data.errors || [];
        const errorRows = typeof data.errorRowCount === 'number' ? data.errorRowCount : countImportErrorRows(errors);
        return (
            <div>
                <Alert
                    type={errors.length > 0 ? 'warning' : 'success'}
                    showIcon
                    message="Biên nhận nhập đơn hàng"
                    description={
                        <div>
                            <p><CheckCircleOutlined /> Đã tạo: <b>{data.count}</b> {countUnit} hàng</p>
                            <p><CloseCircleOutlined /> Dòng lỗi (không nhập): <b>{errorRows}</b></p>
                        </div>
                    }
                />
                {errors.length > 0 && (
                    <div style={{ marginTop: 16 }}>
                        <Text strong>Chi tiết lỗi:</Text>
                        <ErrorList errors={errors} />
                    </div>
                )}
                <Space style={{ marginTop: 16 }} wrap>
                    {errors.length > 0 && (
                        <Button icon={<DownloadOutlined />} onClick={() => downloadErrorCsv(errors)}>Tải danh sách lỗi (CSV)</Button>
                    )}
                    <Button type="primary" icon={<FileExcelOutlined />} onClick={reset}>Nhập file khác</Button>
                </Space>
            </div>
        );
    };

    return (
        <Modal
            title={title || "Import Excel"}
            open={open}
            onCancel={handleClose}
            maskClosable={!busy}
            keyboard={!busy}
            closable={!busy}
            footer={[
                <Button key="close" disabled={busy} onClick={handleClose}>Đóng</Button>
            ]}
            width={700}
        >
            <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text type="secondary">Vui lòng sử dụng file mẫu để import dữ liệu chính xác.</Text>
                <Button icon={<DownloadOutlined />} onClick={handleDownloadTemplate} type="link">Tải File Mẫu</Button>
            </div>

            {previewEndpoint && result ? renderReceipt(result) : previewEndpoint && preview ? renderPreview(preview) : !result ? (
                <Dragger
                    accept=".xlsx"
                    showUploadList={false}
                    beforeUpload={(file) => { if (previewEndpoint) handlePreview(file); else handleUpload(file); return false; }}
                    disabled={uploading}
                    style={{ padding: 20 }}
                >
                    <p className="ant-upload-drag-icon">
                        <InboxOutlined style={{ color: '#272F72' }} />
                    </p>
                    <p className="ant-upload-text">Kéo thả file vào đây hoặc click để chọn file</p>
                    <p className="ant-upload-hint">Chỉ hỗ trợ .xlsx (Excel 2007+). File .xls hãy mở và Lưu thành .xlsx</p>
                </Dragger>
            ) : (
                <div>
                    <Alert
                        message={result.count > 0 ? "Import Hoàn Tất" : "Có Lỗi Xảy Ra"}
                        description={
                            <div>
                                <p><CheckCircleOutlined /> Thành công: <b>{result.count}</b> {countUnit}</p>
                                <p><CloseCircleOutlined /> Lỗi: <b>{errorCount}</b></p>
                            </div>
                        }
                        type={errorCount > 0 || warningCount > 0 ? "warning" : "success"}
                        showIcon
                        action={
                            <Button size="small" type="primary" onClick={reset}>Import Tiếp</Button>
                        }
                    />

                    {errorCount > 0 && (
                        <div style={{ marginTop: 16 }}>
                            <Text strong>Chi tiết lỗi:</Text>
                            <List
                                size="small"
                                bordered
                                dataSource={result.errors}
                                style={{ maxHeight: 300, overflow: 'auto', marginTop: 8 }}
                                renderItem={(item) => (
                                    <List.Item>
                                        <Text type="danger">
                                            {item.row ? `[Dòng ${JSON.stringify(item.row)}] ` : ''}
                                            {item.key ? `[Key ${item.key}] ` : ''}
                                            {item.error}
                                        </Text>
                                    </List.Item>
                                )}
                            />
                        </div>
                    )}
                    {warningCount > 0 && (
                        <div style={{ marginTop: 16 }}>
                            <Text strong>Chi tiết cảnh báo:</Text>
                            <List
                                size="small"
                                bordered
                                dataSource={result.warnings}
                                style={{ maxHeight: 300, overflow: 'auto', marginTop: 8 }}
                                renderItem={(item) => (
                                    <List.Item>
                                        <Text type="warning">
                                            [Dòng {item.row}] {item.code ? `[${item.code}] ` : ''}{item.warning || item.message}
                                        </Text>
                                    </List.Item>
                                )}
                            />
                        </div>
                    )}
                </div>
            )}

            {uploading && <div style={{ textAlign: 'center', marginTop: 16 }}><Progress percent={99} status="active" /></div>}
        </Modal>
    );
};

export default ExcelUploadModal;
