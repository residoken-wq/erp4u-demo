import { useEffect, useState } from 'react';
import { Button, Input, Pagination, Select } from 'antd';
import { useOrderSearch } from '../../hooks/useOrderSearch';
import api from '../../utils/api';
import { pickerLabel, pickerOrders, type PickerMode } from '../../utils/orderLookup';

interface Props {
    mode: PickerMode;
    customerId?: number | null;
    enabled?: boolean;
    value?: number | string | null;
    onChange?: (value?: number | string | null) => void;
    onSelectOrder?: (order: any) => void;
}

export default function OrderPicker({ mode, customerId, enabled = true, value, onChange, onSelectOrder }: Props) {
    const lookup = mode === 'lookup';
    const design = mode === 'design';
    const active = enabled && (mode !== 'sample' || !!customerId);
    const search = useOrderSearch(active, lookup ? 50 : 20, mode === 'sample' ? customerId! : undefined,
        undefined, lookup ? 'lookup' : 'sales');
    const id = Number(value) || undefined;
    const [selected, setSelected] = useState<any>();
    const [failure, setFailure] = useState<any>();
    const [attempt, setAttempt] = useState(0);
    const { choices, current, saved } = pickerOrders(search.items, mode, customerId, id, selected);

    useEffect(() => {
        setFailure(undefined);
        if (!enabled || !id || saved) return;
        if (current) {
            setSelected(current);
            return;
        }
        if (lookup) return;
        const controller = new AbortController();
        const { signal } = controller;
        api.get(`/sales/${id}`, { signal }).then(({ data }) => {
            if (!signal.aborted) setSelected(data);
        }).catch(error => {
            if (!signal.aborted) setFailure(error);
        });
        return () => controller.abort();
    }, [enabled, id, saved, current, lookup, attempt]);

    const error = search.error || failure;
    const errorText = design ? 'Không thể tải danh sách đơn/báo giá'
        : !lookup && error?.response?.status === 403 ? 'Cần quyền SALES:view để liên kết báo giá hoặc SO.'
        : 'Lỗi tải báo giá và SO.';
    return <>
        {design && search.error ? (
            <Input value={value ?? ''} onChange={e => onChange?.(e.target.value)} placeholder="Nhập ID đơn bán" />
        ) : (
            <Select style={{ width: '100%' }} showSearch allowClear filterOption={false}
                placeholder={design ? 'Chọn đơn bán theo mã đơn hoặc tên khách' : 'Chọn đơn hàng tham chiếu'}
                value={id} loading={search.loading} onSearch={search.search}
                onDropdownVisibleChange={open => { if (!open) search.search(''); }}
                notFoundContent={error ? errorText : search.loading ? 'Đang tải...' : undefined}
                options={choices.map(o => ({ value: o.id, label: pickerLabel(o, mode) }))}
                labelRender={({ label }) => label ?? (saved ? pickerLabel(saved, mode) : `#${id}`)}
                onChange={next => {
                    const order = choices.find(o => o.id === next);
                    setSelected(order);
                    onChange?.(next ?? (design ? null : undefined));
                    onSelectOrder?.(order);
                    search.search('');
                }}
                popupRender={menu => <>{menu}{search.total > search.pageSize &&
                    <div onMouseDown={e => e.preventDefault()}>
                        <Pagination simple current={search.page} pageSize={search.pageSize}
                            total={search.total} onChange={search.setPage} />
                    </div>}</>}
            />
        )}
        {error && <div role="alert">{errorText}
            <Button type="link" size="small" onClick={() => {
                if (search.error) search.reload();
                if (failure) setAttempt(n => n + 1);
            }}>Thử lại</Button>
        </div>}
    </>;
}
