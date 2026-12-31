import React, { useState } from 'react';
import { Table, Select, Input, InputNumber, Tag, Popover, Button, Space, Tooltip } from 'antd';
import { MenuOutlined, DeleteOutlined, GiftOutlined, TagsOutlined, FileTextOutlined, LockOutlined, SaveOutlined } from '@ant-design/icons';
import { DndContext, PointerSensor, useSensor, useSensors, DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { getGoogleDriveImageUrl } from '../../utils/googleDrive';
import { cleanComboDescription } from '../../utils/productDescription';
import { withCurrentCatalogOption } from '../../utils/catalogLifecycle';
import usePermission from '../../hooks/usePermission';
import {
    buildProductPickerStockDisplay,
    filterSalesProductOption,
    type ProductPickerOptionInput,
} from '../../utils/salesProductPicker';
import ImageLinkCell from './ImageLinkCell';
import { formatCurrencyVND } from '../../utils/alertsHelper';
import { vndInputProps } from './vndInputProps';
import './SalesOrderItemsTable.css';
import SafeHtml from '../common/SafeHtml';

interface RowProps extends React.HTMLAttributes<HTMLTableRowElement> {
    'data-row-key': string;
}

const DraggableRow = ({ children, ...props }: RowProps) => {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
        id: props['data-row-key'],
    });

    const style: React.CSSProperties = {
        ...props.style,
        transform: CSS.Transform.toString(transform && { ...transform, scaleY: 1 }),
        transition,
        cursor: 'move',
        ...(isDragging ? { position: 'relative', zIndex: 9999 } : {}),
    };

    return (
        <tr {...props} ref={setNodeRef} style={style} {...attributes}>
            {React.Children.map(children, (child) => {
                if ((child as React.ReactElement).key === 'sort') {
                    return React.cloneElement(child as React.ReactElement, {
                        children: (
                            <div {...listeners} style={{ touchAction: 'none', cursor: 'grab' }}>
                                <MenuOutlined style={{ color: '#999' }} />
                            </div>
                        ),
                    });
                }
                return child;
            })}
        </tr>
    );
};

interface OrderItem {
    key: string;
    sku?: string;
    unit_price?: number;
    quantity?: number;
    total_price?: number;
    vat_content?: string;
    image_url?: string;
    product?: {
        image_url?: string;
        product_type?: string;
        customer_description?: string;
        name?: string;
        is_active?: boolean | null;
        unit?: string | null;
        quantity_in_stock?: number | string | null;
        available_stock?: number | string | null;
        booking_stock?: number | string | null;
        approved_booking_stock?: number | string | null;
    };
    _description?: string;
    _type?: string;
    booking_status?: string;
    booked_quantity?: number;
    price_ranges?: { quantity: number; unit_price: number }[];
    customer_note?: string;
    internal_note?: string;
}

const PriceRangesEditor = ({ ranges, onChange }: { ranges?: { quantity: number; unit_price: number }[], onChange: (r: any[]) => void }) => {
    const [list, setList] = React.useState<any[]>(ranges || []);
    const [qty, setQty] = React.useState<number | null>(null);
    const [price, setPrice] = React.useState<number | null>(null);

    const handleAdd = () => {
        if (qty && qty > 0 && price !== null && price >= 0) {
            const newList = [...list, { quantity: qty, unit_price: price }].sort((a, b) => a.quantity - b.quantity);
            setList(newList);
            onChange(newList);
            setQty(null);
            setPrice(null);
        }
    };

    const handleRemove = (idx: number) => {
        const newList = list.filter((_, i) => i !== idx);
        setList(newList);
        onChange(newList);
    };

    return (
        <div style={{ width: 250 }}>
            <div style={{ marginBottom: 8, fontWeight: 600 }}>Tùy chọn giá theo số lượng</div>
            {list.map((r, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, alignItems: 'center', fontSize: 13 }}>
                    <span>{r.quantity} cái - {formatCurrencyVND(r.unit_price)}/cái</span>
                    <DeleteOutlined style={{ color: 'red', cursor: 'pointer' }} onClick={() => handleRemove(i)} />
                </div>
            ))}
            <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
                <InputNumber placeholder="SL" min={1} style={{ width: '40%' }} value={qty} onChange={(v) => setQty(Number(v))} />
                <InputNumber<number | string> placeholder="Giá" min={0} style={{ width: '60%' }} value={price} {...vndInputProps} onChange={(v) => setPrice(Number(v))} />
            </div>
            <Button type="dashed" block size="small" style={{ marginTop: 8 }} onClick={handleAdd}>Thêm mốc giá</Button>
        </div>
    );
};

// Component Ghi chú Popup
const NotePopover = ({ title, placeholder, value, icon, onChange, color }: { title: string, placeholder: string, value?: string, icon: React.ReactNode, onChange: (val: string) => void, color?: string }) => {
    const [open, setOpen] = useState(false);
    const [tempValue, setTempValue] = useState(value || '');

    const handleSave = () => {
        onChange(tempValue);
        setOpen(false);
    };

    return (
        <Popover
            open={open}
            onOpenChange={(v) => {
                setOpen(v);
                if (v) setTempValue(value || '');
            }}
            trigger="click"
            title={title}
            content={
                <div style={{ width: 300 }}>
                    <Input.TextArea
                        rows={4}
                        placeholder={placeholder}
                        value={tempValue}
                        onChange={(e) => setTempValue(e.target.value)}
                        style={{ marginBottom: 10 }}
                    />
                    <div style={{ textAlign: 'right' }}>
                        <Button size="small" onClick={() => setOpen(false)} style={{ marginRight: 8 }}>Hủy</Button>
                        <Button size="small" type="primary" onClick={handleSave} icon={<SaveOutlined />}>Lưu</Button>
                    </div>
                </div>
            }
        >
            <Tooltip title={value ? value : title}>
                <Button size="small" style={{ fontSize: 10, color: value ? color || '#272F72' : '#999', borderColor: value ? color || '#272F72' : '#d9d9d9' }} icon={icon} />
            </Tooltip>
        </Popover>
    );
};

interface Product {
    value: string;
    label: string;
    price: number;
    description?: string;
    type?: string;
    unit?: string;
    image_url?: string;
    quantity_in_stock?: number | string | null;
    available_stock?: number | string | null;
    booking_stock?: number | string | null;
    approved_booking_stock?: number | string | null;
    combo_components?: Array<{ child_id?: number; quantity?: number }> | null;
    manage_stock?: boolean | null;
    track_inventory?: boolean | null;
    is_service?: boolean | null;
}

const PRODUCT_STOCK_READ_MODULES = ['SALES', 'INVENTORY', 'PRODUCT', 'PURCHASE', 'PRODUCTION'];

interface ProductPickerSelectProps {
    products: Product[];
    productsLoading?: boolean;
    productsError?: boolean;
    productHint?: React.ReactNode;
    record: OrderItem;
    canViewStock: boolean;
    isMobile: boolean;
    onChange: (value: string) => void;
}

const SalesProductSelect: React.FC<ProductPickerSelectProps> = ({
    products,
    productsLoading = false,
    productsError = false,
    productHint,
    record,
    canViewStock,
    isMobile,
    onChange,
}) => {
    const catalogUnavailable = productsLoading || (productsError && products.length === 0);
    return (
    <Select
        showSearch
        loading={productsLoading}
        disabled={catalogUnavailable}
        placeholder={productsLoading ? 'Đang tải danh mục sản phẩm...' : 'Chọn SP (Tìm tên hoặc mã SKU)'}
        notFoundContent={productsLoading ? 'Đang tải danh mục sản phẩm...' : productHint ?? undefined}
        filterOption={filterSalesProductOption}
        popupMatchSelectWidth={false}
        style={{ width: '100%' }}
        value={record.sku}
        onChange={onChange}
        options={withCurrentCatalogOption(products, record.sku, record.product)}
        optionRender={(option) => {
            const optionData = (option.data ?? {}) as ProductPickerOptionInput;
            const fallbackProduct =
                option.value === record.sku &&
                optionData.quantity_in_stock === undefined &&
                record.product
                    ? record.product
                    : undefined;
            const stockSource: ProductPickerOptionInput = fallbackProduct
                ? {
                    label: option.label,
                    value: option.value,
                    unit: fallbackProduct.unit,
                    product_type: fallbackProduct.product_type,
                    quantity_in_stock: fallbackProduct.quantity_in_stock,
                    available_stock: fallbackProduct.available_stock,
                    booking_stock: fallbackProduct.booking_stock,
                    approved_booking_stock: fallbackProduct.approved_booking_stock,
                }
                : {
                    ...optionData,
                    label: option.label,
                    value: option.value,
                };
            const stock = buildProductPickerStockDisplay(stockSource, { canViewStock });
            const stockTextNode = stock.visible ? (
                <span
                    style={{
                        flexShrink: 0,
                        fontSize: 12,
                        color: stock.isLowOrEmpty ? '#ff4d4f' : '#8c8c8c',
                        fontWeight: stock.isLowOrEmpty ? 500 : 400,
                        whiteSpace: 'nowrap',
                    }}
                >
                    {stock.text}
                </span>
            ) : null;
            const renderedStock =
                stockTextNode && stock.tooltip ? (
                    <Tooltip title={stock.tooltip}>{stockTextNode}</Tooltip>
                ) : (
                    stockTextNode
                );

            return (
                <div
                    style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        minWidth: isMobile ? undefined : 240,
                    }}
                >
                    <span
                        style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {option.label}
                    </span>
                    {renderedStock}
                </div>
            );
        }}
    />
    );
};

interface Props {
    items: OrderItem[];
    products: Product[];
    productsLoading?: boolean;
    productsError?: boolean;
    productHint?: React.ReactNode;
    isMobile: boolean;
    onItemChange: (index: number, field: string, value: any) => void;
    onRemoveItem: (index: number) => void;
    onReorder: (items: OrderItem[]) => void;
}

const SalesOrderItemsTable: React.FC<Props> = ({
    items,
    products,
    productsLoading = false,
    productsError = false,
    productHint,
    isMobile,
    onItemChange,
    onRemoveItem,
    onReorder,
}) => {
    const canViewStock = usePermission(PRODUCT_STOCK_READ_MODULES, 'view');
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 1 } })
    );

    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (active.id !== over?.id) {
            const activeIndex = items.findIndex((i) => i.key === active.id);
            const overIndex = items.findIndex((i) => i.key === over?.id);
            const newItems = arrayMove(items, activeIndex, overIndex);
            onReorder(newItems);
        }
    };

    const itemColumns = [
        {
            key: 'sort',
            width: 30,
            render: () => <MenuOutlined style={{ cursor: 'grab', color: '#999' }} />,
        },
        {
            title: '#',
            dataIndex: 'position',
            width: 36,
            render: (_: any, __: any, index: number) => index + 1,
        },
        {
            title: 'Sản phẩm', minWidth: 182,
            render: (_: any, record: any, index: number) => {
                const prodInfo = products.find(p => p.value === record.sku);
                const isCombo = prodInfo?.type === 'COMBO' || record.product?.product_type === 'COMBO';
                const rawDesc = prodInfo?.description || record.product?.customer_description || '';
                const displayDesc = isCombo ? cleanComboDescription(rawDesc) : rawDesc;
                const link = record.image_url;
                const finalLink = link || (record.product ? record.product.image_url : null) || (prodInfo ? prodInfo.image_url : null);
                const src = getGoogleDriveImageUrl(finalLink || '');

                return (
                    <div>
                        <SalesProductSelect
                            products={products}
                            productsLoading={productsLoading}
                            productsError={productsError}
                            productHint={productHint}
                            record={record}
                            canViewStock={canViewStock}
                            isMobile={false}
                            onChange={(val) => onItemChange(index, 'sku', val)}
                        />
                        {(prodInfo || record.product) && (
                            <div style={{ marginTop: 4, lineHeight: '1.4' }}>
                                {isCombo && <Tag color="purple" style={{ fontSize: 10, marginRight: 4 }}><GiftOutlined /> Combo</Tag>}
                                <div style={{
                                    fontSize: 11,
                                    color: '#666',
                                    fontStyle: 'italic',
                                    whiteSpace: 'pre-wrap',  // Support newlines in description
                                    marginTop: isCombo ? 4 : 0
                                }}>
                                    {displayDesc ? (
                                        <SafeHtml profile="rich" html={displayDesc} />
                                    ) : (
                                        'Chưa có mô tả'
                                    )}
                                </div>
                            </div>
                        )}
                        <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                            {finalLink && (
                                <div style={{ position: 'relative' }}>
                                    <img
                                        src={src || ''}
                                        alt="img"
                                        style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 4, cursor: 'pointer', border: '1px solid #ddd' }}
                                        onClick={() => window.open(finalLink, '_blank')}
                                    />
                                </div>
                            )}
                            <ImageLinkCell
                                value={finalLink || ''}
                                onChange={(newVal) => onItemChange(index, 'image_url', newVal)}
                            />
                            
                            <NotePopover 
                                title="Ghi chú KH (Hiển thị Báo giá)" 
                                placeholder="Nhập ghi chú cho Khách hàng thấy..." 
                                value={record.customer_note} 
                                icon={<FileTextOutlined />} 
                                onChange={(v) => onItemChange(index, 'customer_note', v)} 
                                color="#fa8c16"
                            />
                            <NotePopover 
                                title="Ghi chú Nội bộ (Gửi Xưởng GC)" 
                                placeholder="Nhập ghi chú gửi xưởng (không hiện báo giá)..." 
                                value={record.internal_note} 
                                icon={<LockOutlined />} 
                                onChange={(v) => onItemChange(index, 'internal_note', v)} 
                                color="#cf1322"
                            />
                        </div>
                    </div>
                );
            }
        },
        {
            title: 'Đơn giá', dataIndex: 'unit_price', width: 138,
            render: (text: any, record: any, index: number) => {
                const prod = products.find(p => p.value === record.sku);
                const basePrice = prod ? prod.price : 0;
                return (
                    <div>
                        {prod && (
                            <div style={{ fontSize: 10, color: '#999', marginBottom: 2, textAlign: 'right' }}>
                                Gốc: {formatCurrencyVND(basePrice)}
                            </div>
                        )}
                        <InputNumber
                            min={0}
                            style={{ width: '100%' }}
                            value={text}
                            {...vndInputProps}
                            onChange={(val) => onItemChange(index, 'unit_price', val)}
                        />
                        <div style={{ marginTop: 4, textAlign: 'right' }}>
                            <Popover 
                                content={<PriceRangesEditor ranges={record.price_ranges} onChange={(r) => onItemChange(index, 'price_ranges', r)} />} 
                                title="Báo giá sỉ" 
                                trigger="click"
                                placement="bottomRight"
                            >
                                <Button size="small" type="dashed" style={{ fontSize: 10, padding: '0 4px', height: 20, borderColor: record.price_ranges && record.price_ranges.length > 0 ? '#272F72' : '#d9d9d9', color: record.price_ranges && record.price_ranges.length > 0 ? '#272F72' : '#666' }}>
                                    <TagsOutlined /> {record.price_ranges && record.price_ranges.length > 0 ? `${record.price_ranges.length} mốc giá` : 'Mốc giá'}
                                </Button>
                            </Popover>
                        </div>
                    </div>
                );
            }
        },
        {
            title: 'SL', dataIndex: 'quantity', width: 98, minWidth: 98,
            render: (text: any, _: any, index: number) => (
                <InputNumber min={1} value={text} onChange={(val) => onItemChange(index, 'quantity', val)} style={{ width: '100%', minWidth: 80 }} />
            )
        },
        {
            title: 'Mô tả VAT',
            dataIndex: 'vat_content',
            width: 126,
            ellipsis: true,
            render: (text: any, _: any, index: number) => (
                <Input.TextArea
                    rows={2}
                    placeholder="Mô tả HĐ..."
                    value={text}
                    onChange={(e) => onItemChange(index, 'vat_content', e.target.value)}
                />
            )
        },
        {
            title: 'Booking', width: 78, align: 'center' as const,
            render: (_: any, record: any) => {
                const status = record.booking_status;
                const qty = record.booked_quantity || 0;
                if (!status || status === 'NONE') return <span style={{ color: '#ccc', fontSize: 11 }}>Chưa book</span>;
                if (status === 'TEMPORARY') return <div><Tag color="orange" style={{ margin: 0, fontSize: 10 }}>Giữ chỗ</Tag><div style={{ fontSize: 11, marginTop: 2 }}>{qty} SP</div></div>;
                if (status === 'CONFIRMED') return <div><Tag color="green" style={{ margin: 0, fontSize: 10 }}>Đã duyệt</Tag><div style={{ fontSize: 11, marginTop: 2, color: 'green' }}>{qty} SP</div></div>;
                if (status === 'EXPIRED') return <div><Tag color="red" style={{ margin: 0, fontSize: 10 }}>Hết hạn</Tag></div>;
                return <Tag>{status}</Tag>;
            }
        },
        {
            title: 'Tiền', dataIndex: 'total_price', align: 'right' as const, width: 134, fixed: 'right' as const,
            render: (val: any) => <b style={{ whiteSpace: 'nowrap' }}>{formatCurrencyVND(val)}</b>
        },
        {
            title: '', width: 36, fixed: 'right' as const, align: 'center' as const,
            render: (_: any, __: any, index: number) => <DeleteOutlined onClick={() => onRemoveItem(index)} style={{ color: 'red', cursor: 'pointer' }} />
        }
    ];

    if (isMobile) {
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {items.map((record, index) => {
                    const prodInfo = products.find(p => p.value === record.sku);
                    const isCombo = prodInfo?.type === 'COMBO' || record.product?.product_type === 'COMBO';
                    const rawDesc = prodInfo?.description || record.product?.customer_description || '';
                    const displayDesc = isCombo ? cleanComboDescription(rawDesc) : rawDesc;
                    const finalLink = record.image_url || (record.product ? record.product.image_url : null) || (prodInfo ? prodInfo.image_url : null);
                    const src = getGoogleDriveImageUrl(finalLink || '');
                    const basePrice = prodInfo ? prodInfo.price : 0;
                    
                    return (
                        <div key={record.key} style={{ border: '1px solid #e8e8e8', borderRadius: 8, padding: 12, background: '#fff' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, alignItems: 'flex-start' }}>
                                <div style={{ flex: 1, marginRight: 8 }}>
                                    <SalesProductSelect
                                        products={products}
                                        productsLoading={productsLoading}
                                        productsError={productsError}
                                        productHint={productHint}
                                        record={record}
                                        canViewStock={canViewStock}
                                        isMobile={true}
                                        onChange={(val) => onItemChange(index, 'sku', val)}
                                    />
                                    {(prodInfo || record.product) && (
                                        <div style={{ marginTop: 4, lineHeight: '1.4' }}>
                                            {isCombo && <Tag color="purple" style={{ fontSize: 10, marginRight: 4, marginBottom: 4 }}><GiftOutlined /> Combo</Tag>}
                                            <div style={{ fontSize: 11, color: '#666', fontStyle: 'italic', whiteSpace: 'pre-wrap', marginTop: isCombo ? 4 : 0 }}>
                                                {displayDesc ? (
                                                    <SafeHtml profile="rich" html={displayDesc} />
                                                ) : null}
                                            </div>
                                        </div>
                                    )}
                                </div>
                                <Button danger type="text" icon={<DeleteOutlined />} onClick={() => onRemoveItem(index)} />
                            </div>

                            <div style={{ display: 'flex', gap: 12, marginBottom: 8 }}>
                                {finalLink && (
                                    <img
                                        src={src || ''}
                                        alt="img"
                                        style={{ width: 60, height: 60, objectFit: 'cover', borderRadius: 4, border: '1px solid #ddd' }}
                                        onClick={() => window.open(finalLink, '_blank')}
                                    />
                                )}
                                <div style={{ flex: 1 }}>
                                    <Input.TextArea
                                        rows={2}
                                        placeholder="Mô tả / VAT..."
                                        value={record.vat_content}
                                        onChange={(e) => onItemChange(index, 'vat_content', e.target.value)}
                                    />
                                </div>
                            </div>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
                                <div style={{ flex: 2 }}>
                                    <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>Đơn giá {basePrice ? `(Gốc: ${formatCurrencyVND(basePrice)})` : ''}</div>
                                    <InputNumber<number | string>
                                        min={0}
                                        style={{ width: '100%' }}
                                        value={record.unit_price}
                                        {...vndInputProps}
                                        onChange={(val) => onItemChange(index, 'unit_price', val)}
                                    />
                                </div>
                                <div style={{ flex: 1, minWidth: 80 }}>
                                    <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>SL</div>
                                    <InputNumber min={1} value={record.quantity} onChange={(val) => onItemChange(index, 'quantity', val)} style={{ width: '100%', minWidth: 80 }} />
                                </div>
                                <div style={{ flex: 2, textAlign: 'right' }}>
                                    <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>Thành tiền</div>
                                    <div style={{ fontWeight: 600, fontSize: 14, color: '#272F72', lineHeight: '32px' }}>
                                        {formatCurrencyVND(record.total_price)}
                                    </div>
                                </div>
                            </div>
                            <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                                <Popover 
                                    content={<PriceRangesEditor ranges={record.price_ranges} onChange={(r) => onItemChange(index, 'price_ranges', r)} />} 
                                    title="Báo giá sỉ" 
                                    trigger="click"
                                >
                                    <Button size="small" type="dashed" style={{ fontSize: 11, borderColor: record.price_ranges && record.price_ranges.length > 0 ? '#272F72' : '#d9d9d9', color: record.price_ranges && record.price_ranges.length > 0 ? '#272F72' : '#666' }}>
                                        <TagsOutlined /> {record.price_ranges && record.price_ranges.length > 0 ? `${record.price_ranges.length} mốc giá` : 'Mốc giá'}
                                    </Button>
                                </Popover>
                                <Space wrap>
                                    <NotePopover 
                                        title="Ghi chú KH (Hiển thị Báo giá)" 
                                        placeholder="Nhập ghi chú cho Khách hàng thấy..." 
                                        value={record.customer_note} 
                                        icon={<FileTextOutlined />} 
                                        onChange={(v) => onItemChange(index, 'customer_note', v)} 
                                        color="#fa8c16"
                                    />
                                    <NotePopover 
                                        title="Ghi chú Nội bộ (Gửi Xưởng GC)" 
                                        placeholder="Nhập ghi chú gửi xưởng (không hiện báo giá)..." 
                                        value={record.internal_note} 
                                        icon={<LockOutlined />} 
                                        onChange={(v) => onItemChange(index, 'internal_note', v)} 
                                        color="#cf1322"
                                    />
                                    <ImageLinkCell value={finalLink || ''} onChange={(newVal) => onItemChange(index, 'image_url', newVal)} />
                                </Space>
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    }

    return (
        <DndContext sensors={sensors} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
            <SortableContext items={items.map((i) => i.key)} strategy={verticalListSortingStrategy}>
                <Table
                    components={{
                        body: {
                            row: DraggableRow,
                        },
                    }}
                    dataSource={items}
                    columns={itemColumns}
                    pagination={false}
                    rowKey="key"
                    size="small"
                    bordered
                    className="sales-order-items"
                    tableLayout="fixed"
                    scroll={{ x: 858 }}
                />
            </SortableContext>
        </DndContext>
    );
};

export default SalesOrderItemsTable;
