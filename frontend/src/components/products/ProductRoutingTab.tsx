import EmptyOptionsHint, { type OptionsState } from '../common/EmptyOptionsHint';
import usePermission from '../../hooks/usePermission';
import React, { useState, useMemo } from 'react'; // Bổ sung useMemo
import { Table, Button, message, Card, Form, Select, InputNumber, Popconfirm, Row, Col, Tag, Checkbox, Input, Statistic } from 'antd';
import { PlusOutlined, DeleteOutlined, DollarOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import { duplicateProcessMessage } from '../../utils/productionRoute';

interface ProductRoutingTabProps {
    editingItem: any;
    routings: any[];
    supplierState?: OptionsState;
    suppliers: any[];
    processState?: OptionsState;
    searchingProcesses?: boolean;
    processes: any[];
    onProcessSearch?: (query: string) => void;
    fetchDetailData: (id: number) => void;
    setRoutings: React.Dispatch<React.SetStateAction<any[]>>;
}

const ProductRoutingTab: React.FC<ProductRoutingTabProps> = ({ editingItem, routings, suppliers, supplierState, processes, processState, searchingProcesses, onProcessSearch, fetchDetailData, setRoutings }) => {
    const canWriteProduct = usePermission('PRODUCT', 'update');
    const [routingForm] = Form.useForm();

    // Tính tổng chi phí gia công bắt buộc (tính vào giá vốn)
    const totalRequiredCost = useMemo(() => {
        return routings.filter(r => r.is_required).reduce((sum, r) => sum + Number(r.cost || 0), 0);
    }, [routings]);

    // Tổng chi phí tất cả công đoạn (nếu có tùy chọn)
    const totalAllCost = useMemo(() => {
        return routings.reduce((sum, r) => sum + Number(r.cost || 0), 0);
    }, [routings]);

    const routingSuppliers = suppliers.filter(s => s.type !== 'MATERIAL');
    const selected = new Set(routings.map(r => Number(r.process_id)));
    const processOptions = processes.map(p => {
        const disabled = selected.has(Number(p.id));
        return { label: disabled ? `${p.name} (đã có trong quy trình)` : p.name, value: p.id, disabled };
    });

    const handleSaveRouting = async (values: any) => {
        if (!canWriteProduct) return;
        try {
            const process = values.process_id;
            const itemToAdd = {
                ...values,
                process_id: process.value,
                step_name: process.label,
                id: Date.now()
            };

            const items = [...routings, itemToAdd];
            const duplicate = duplicateProcessMessage(items);
            if (duplicate) {
                message.error(duplicate);
                return;
            }
            const payload = items.map(i => ({
                step_name: i.step_name, // Gửi về Backend
                process_id: i.process_id,
                supplier_id: i.supplier_id,
                cost: i.cost,
                is_required: i.is_required || false,
            }));

            await api.post(`/products/${editingItem.id}/routings`, payload);
            setRoutings(items);
            message.success('Đã lưu Quy trình');
            fetchDetailData(editingItem.id);
            routingForm.resetFields();
        } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi lưu Quy trình'); }
    };

    const handleRemoveRouting = async (idToRemove: number) => {
        if (!canWriteProduct) return;
        const updatedRoutings = routings.filter(r => r.id !== idToRemove);
        setRoutings(updatedRoutings);

        const payload = updatedRoutings.map(i => ({
            step_name: i.step_name,
            process_id: i.process_id,
            supplier_id: i.supplier_id,
            cost: i.cost,
            is_required: i.is_required || false,
        }));

        await api.post(`/products/${editingItem.id}/routings`, payload);
        message.success('Đã xóa Quy trình');
        fetchDetailData(editingItem.id);
    };

    const routingColumns = [
        { title: 'Công đoạn', dataIndex: 'step_name' },
        { title: 'NCC', dataIndex: 'supplier_id', render: (id: number) => suppliers.find(s => s.id === id)?.name || '-' },
        { title: 'Bắt buộc', dataIndex: 'is_required', render: (val: boolean) => val ? <Tag color="green">Có</Tag> : <Tag color="red">Không</Tag> },
        { title: 'Chi phí', dataIndex: 'cost', width: 100, align: 'right' as const, render: (v: number) => Number(v).toLocaleString() },
        { title: '', key: 'action', width: 70, align: 'center' as const, render: (r: any) => canWriteProduct && (<Popconfirm title="Xóa?" onConfirm={() => handleRemoveRouting(r.id)}><Button icon={<DeleteOutlined />} size="small" danger /></Popconfirm>) },
    ];

    return (
        <Row gutter={16}>
            <Col span={8}>
                <Card title="Thêm Công Đoạn" size="small">
                    <Form form={routingForm} layout="vertical" onFinish={handleSaveRouting}>

                        {/* FIX: Chỉ giữ lại SELECT Loại Công Đoạn (DM) */}
                        <Form.Item name="process_id" label="Loại Công Đoạn" rules={[{ required: true }]}>
                            <Select
                                labelInValue
                                notFoundContent={<EmptyOptionsHint {...processState} hasOptions={!!searchingProcesses || processOptions.length > 0} label="công đoạn" to="/processes" />}
                                options={processOptions}
                                placeholder="Chọn Loại Công Đoạn..."
                                showSearch={!!onProcessSearch}
                                filterOption={onProcessSearch ? false : undefined}
                                onSearch={onProcessSearch}
                            />
                        </Form.Item>

                        <Form.Item name="supplier_id" label="Nhà Gia Công">
                            <Select
                                showSearch
                                optionFilterProp="label"
                                notFoundContent={<EmptyOptionsHint {...supplierState} hasOptions={routingSuppliers.length > 0} label="nhà cung cấp gia công" to="/suppliers" />}
                                options={routingSuppliers.map(s => ({ label: s.name, value: s.id }))}
                                placeholder="Chọn NCC/Xưởng GC"
                            />
                        </Form.Item>
                        <Form.Item name="cost" label="Chi phí (₫)" rules={[{ required: true }]}><InputNumber style={{ width: '100%' }} min={0} addonAfter="₫" /></Form.Item>
                        <Form.Item name="is_required" valuePropName="checked">
                            <Checkbox>Công đoạn bắt buộc (Tính vào giá vốn)</Checkbox>
                        </Form.Item>
                        {canWriteProduct && <Button type="primary" htmlType="submit" block><PlusOutlined /> Thêm</Button>}
                    </Form>
                </Card>
            </Col>
            <Col span={16}>
                <Table 
                    dataSource={routings} 
                    columns={routingColumns} 
                    rowKey="id" 
                    pagination={false} 
                    size="small" 
                    bordered 
                    summary={() => (
                        <Table.Summary.Row>
                            <Table.Summary.Cell index={0} colSpan={3}>
                                <Statistic 
                                    title="TỔNG CHI PHÍ GIA CÔNG (TÍNH VÀO GIÁ VỐN)" 
                                    value={totalRequiredCost} 
                                    precision={0} 
                                    valueStyle={{ color: '#cf1322' }} 
                                    prefix={<DollarOutlined />}
                                    suffix="₫"
                                />
                                {totalAllCost !== totalRequiredCost && (
                                    <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 4 }}>
                                        (Tổng toàn bộ công đoạn bao gồm tùy chọn: {totalAllCost.toLocaleString()} ₫)
                                    </div>
                                )}
                            </Table.Summary.Cell>
                            <Table.Summary.Cell index={1} colSpan={2} />
                        </Table.Summary.Row>
                    )}
                />
            </Col>
        </Row>
    );
}

export default ProductRoutingTab;
