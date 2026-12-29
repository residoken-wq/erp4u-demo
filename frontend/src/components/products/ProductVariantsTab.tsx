import usePermission from '../../hooks/usePermission';
// src/components/products/ProductVariantsTab.tsx

import React, { useEffect, useRef, useState } from 'react';
import { Table, Button, message, Card, Form, Select, Input, Popconfirm, Row, Col, Space, Tooltip, Divider, Tag } from 'antd';
import { PlusOutlined, DeleteOutlined, CopyOutlined, SyncOutlined, ExperimentOutlined, SendOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import { LatestRequestTracker, isRequestAbortedError } from '../../utils/productsPaging';

interface ProductVariantsTabProps {
    editingItem: any;
    data: any[]; // Toàn bộ danh sách sản phẩm (để tìm biến thể)
    fetchData: () => void;
    fetchDetailData: (id: number) => void;
}

const ProductVariantsTab: React.FC<ProductVariantsTabProps> = ({ editingItem, data, fetchData, fetchDetailData }) => {
    const canWriteProduct = usePermission('PRODUCT', 'create');
    
    // Giả định: Các biến thể cùng loại được tìm thông qua một tiền tố SKU chung
    const baseSku = editingItem.sku?.split('_')[0] || editingItem.sku;
    
    // Lọc biến thể: Những sản phẩm có SKU bắt đầu bằng tiền tố SKU gốc và không phải là sản phẩm hiện tại
    const variants = data.filter(p => 
        p.sku !== editingItem.sku && p.sku.startsWith(baseSku)
    );
    
    const [selectedVariant, setSelectedVariant] = useState<string | null>(null);
    const [selectedSourceOption, setSelectedSourceOption] = useState<{ label: string; value: string } | null>(null);
    const [sourceSearch, setSourceSearch] = useState<string>('');
    const [sourceOptions, setSourceOptions] = useState<Array<{ label: string; value: string }>>([]);
    const [sourceLoading, setSourceLoading] = useState<boolean>(false);
    const sourceTrackerRef = useRef(new LatestRequestTracker());

    useEffect(() => {
        setSelectedVariant(null);
        setSelectedSourceOption(null);
        setSourceSearch('');
    }, [editingItem?.id]);

    useEffect(() => {
        const currentSku = editingItem?.sku;
        const timer = setTimeout(async () => {
            const { seq, signal } = sourceTrackerRef.current.next();
            setSourceLoading(true);
            try {
                const res = await api.get('/products', {
                    params: { page: 1, page_size: 20, q: sourceSearch },
                    signal,
                });
                if (!sourceTrackerRef.current.isCurrent(seq)) return;
                const rows = Array.isArray(res.data?.items)
                    ? res.data.items
                    : (Array.isArray(res.data) ? res.data : []);
                setSourceOptions(
                    rows
                        .filter((p: any) => p?.sku && p.sku !== currentSku)
                        .map((p: any) => ({ label: `${p.sku} - ${p.name}`, value: p.sku })),
                );
            } catch (err) {
                if (isRequestAbortedError(err) || !sourceTrackerRef.current.isCurrent(seq)) return;
                setSourceOptions([]);
            } finally {
                sourceTrackerRef.current.complete(seq);
                if (sourceTrackerRef.current.isCurrent(seq) || !sourceTrackerRef.current.isActive()) {
                    setSourceLoading(false);
                }
            }
        }, 300);

        return () => {
            clearTimeout(timer);
            sourceTrackerRef.current.abort();
        };
    }, [sourceSearch, editingItem?.id, editingItem?.sku]);

    useEffect(() => {
        return () => {
            sourceTrackerRef.current.abort();
        };
    }, []);

    // --- COPY HANDLERS ---
    const handleCopy = async (type: 'bom' | 'routings' | 'logistics' | 'semi-finished', targetSku: string, sourceSku: string) => {
        if (!canWriteProduct) return;
        if (!sourceSku) {
            return message.error("Vui lòng chọn hoặc xác định biến thể nguồn.");
        }

        const endpoints: Record<string, string> = {
            bom: '/products/copy-bom',
            routings: '/products/copy-routings',
            logistics: '/products/copy-logistics',
            'semi-finished': '/products/copy-semi-finished'
        };

        const labels: Record<string, string> = {
            bom: 'BOM',
            routings: 'Quy trình gia công',
            logistics: 'Logistics',
            'semi-finished': 'Bán Thành Phẩm'
        };

        try {
            const res = await api.post(endpoints[type], {
                sourceSku: sourceSku,
                targetSku: targetSku
            });
            message.success(res.data?.message || `Đã sao chép ${labels[type]} từ ${sourceSku} sang ${targetSku}`);
            fetchDetailData(editingItem.id); 
        } catch (error: any) {
            message.error(error.response?.data?.message || `Lỗi khi sao chép ${labels[type]}.`);
        }
    };
    
    const variantColumns = [
        { title: 'Mã Biến thể (SKU)', dataIndex: 'sku', render: (text: string) => <b>{text}</b> },
        { 
            title: 'Thuộc tính', 
            dataIndex: 'attributes', 
            render: (attr: any) => (
                <Space>
                    {attr && Object.entries(attr).map(([key, value]: [string, any]) => (
                        <Tag key={key} color="blue">{key}: {value}</Tag>
                    ))}
                </Space>
            )
        },
        { title: 'Giá bán', dataIndex: 'base_price', align: 'right' as const, render: (v: number) => Number(v).toLocaleString() },
        { 
            title: 'Sao chép từ SP này →', 
            key: 'action', 
            width: 340, 
            render: (v: any) => canWriteProduct && (
                <Space size="small">
                    <Popconfirm
                        title={`Sao chép BOM từ ${v.sku} sang ${editingItem.sku}?`}
                        onConfirm={() => handleCopy('bom', editingItem.sku, v.sku)}
                    >
                        <Tooltip title={`Copy BOM từ ${v.sku}`}>
                            <Button icon={<CopyOutlined />} size="small">BOM</Button>
                        </Tooltip>
                    </Popconfirm>

                    <Popconfirm
                        title={`Sao chép Quy trình gia công từ ${v.sku} sang ${editingItem.sku}?`}
                        onConfirm={() => handleCopy('routings', editingItem.sku, v.sku)}
                    >
                        <Tooltip title={`Copy Quy trình từ ${v.sku}`}>
                            <Button icon={<ExperimentOutlined />} size="small">Gia công</Button>
                        </Tooltip>
                    </Popconfirm>

                    <Popconfirm
                        title={`Sao chép Logistics từ ${v.sku} sang ${editingItem.sku}?`}
                        onConfirm={() => handleCopy('logistics', editingItem.sku, v.sku)}
                    >
                        <Tooltip title={`Copy Logistics từ ${v.sku}`}>
                            <Button icon={<SendOutlined />} size="small">Logistics</Button>
                        </Tooltip>
                    </Popconfirm>

                    <Popconfirm
                        title={`Sao chép Bán thành phẩm từ ${v.sku} sang ${editingItem.sku}?`}
                        onConfirm={() => handleCopy('semi-finished', editingItem.sku, v.sku)}
                    >
                        <Tooltip title={`Copy BTP từ ${v.sku}`}>
                            <Button icon={<CopyOutlined />} size="small">BTP</Button>
                        </Tooltip>
                    </Popconfirm>
                </Space>
            )
        },
    ];

    return (
        <Row gutter={16}>
            <Col span={24}>
                <Card title={`Biến thể cùng loại (${baseSku}...)`} size="small">
                    <Table 
                        dataSource={variants} 
                        columns={variantColumns} 
                        rowKey="id" 
                        pagination={false} 
                        size="small" 
                        bordered 
                        locale={{ emptyText: "Không tìm thấy biến thể cùng loại." }}
                    />
                </Card>
            </Col>
            
            <Col span={24}><Divider orientation="left">Sao chép từ Sản phẩm bất kỳ</Divider></Col>
            <Col span={8}>
                <Card title="Chọn Sản phẩm Nguồn" size="small">
                    <Form layout="vertical">
                        <Form.Item label="Chọn SP Nguồn">
                             <Select 
                                showSearch
                                allowClear
                                filterOption={false}
                                placeholder="Tìm kiếm SKU hoặc Tên"
                                loading={sourceLoading}
                                value={selectedVariant}
                                options={
                                    selectedSourceOption && !sourceOptions.some((o) => o.value === selectedSourceOption.value)
                                        ? [selectedSourceOption, ...sourceOptions]
                                        : sourceOptions
                                }
                                onSearch={setSourceSearch}
                                onChange={(val, opt) => {
                                    setSelectedVariant(val ?? null);
                                    if (!val) {
                                        setSelectedSourceOption(null);
                                    } else if (opt && !Array.isArray(opt)) {
                                        setSelectedSourceOption(opt as { label: string; value: string });
                                    }
                                }}
                            />
                        </Form.Item>
                        <Space direction="vertical" style={{ width: '100%' }}>
                            {canWriteProduct && <Button
                                type="primary" 
                                onClick={() => selectedVariant && handleCopy('bom', editingItem.sku, selectedVariant)} 
                                disabled={!selectedVariant || selectedVariant === editingItem.sku}
                                block
                                icon={<CopyOutlined />}
                            >
                                Copy BOM
                            </Button>}
                            {canWriteProduct && <Button
                                onClick={() => selectedVariant && handleCopy('routings', editingItem.sku, selectedVariant)} 
                                disabled={!selectedVariant || selectedVariant === editingItem.sku}
                                block
                                icon={<ExperimentOutlined />}
                            >
                                Copy Quy trình gia công
                            </Button>}
                            {canWriteProduct && <Button
                                onClick={() => selectedVariant && handleCopy('logistics', editingItem.sku, selectedVariant)} 
                                disabled={!selectedVariant || selectedVariant === editingItem.sku}
                                block
                                icon={<SendOutlined />}
                            >
                                Copy Logistics & Khác
                            </Button>}
                            {canWriteProduct && <Button
                                onClick={() => selectedVariant && handleCopy('semi-finished', editingItem.sku, selectedVariant)} 
                                disabled={!selectedVariant || selectedVariant === editingItem.sku}
                                block
                                icon={<CopyOutlined />}
                            >
                                Copy Bán Thành Phẩm
                            </Button>}
                        </Space>
                    </Form>
                </Card>
            </Col>
        </Row>
    );
};

export default ProductVariantsTab;