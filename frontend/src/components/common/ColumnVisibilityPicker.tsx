import { useState } from 'react';
import { Button, Checkbox, Popover, Space } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import { hiddenColumns, readHiddenColumns, serializeHiddenColumns, type VisibilityColumn } from '../../utils/columnVisibility';

interface Column extends VisibilityColumn {
    title: string;
    pickerLabel?: string;
}

export function useColumnVisibility<T extends Column>(storageKey: string, columns: T[], defaultHiddenKeys: string[] = []) {
    const [hidden, setHidden] = useState(() => {
        let raw = null;
        try { raw = localStorage.getItem(storageKey); } catch { /* Storage may be disabled. */ }
        return readHiddenColumns(raw, columns, defaultHiddenKeys);
    });

    function save(keys: string[]) {
        setHidden(hiddenColumns(columns, keys));
        try { localStorage.setItem(storageKey, serializeHiddenColumns(columns, keys)); }
        catch { /* Keep the current selection in memory. */ }
    }

    return {
        visibleColumns: columns.filter(c => c.locked || !hidden.includes(c.key)),
        pickerProps: { columns, hidden, onChange: save, onReset: () => save(defaultHiddenKeys) },
    };
}

interface PickerProps {
    columns: Column[];
    hidden: string[];
    onChange: (keys: string[]) => void;
    onReset: () => void;
}

export default function ColumnVisibilityPicker({ columns, hidden, onChange, onReset }: PickerProps) {
    const title = 'Chọn cột hiển thị';
    const content = (
        <Space direction="vertical" size="small">
            {columns.map(c => (
                <Checkbox key={c.key} disabled={c.locked} checked={c.locked || !hidden.includes(c.key)}
                    onChange={e => onChange(e.target.checked ? hidden.filter(k => k !== c.key) : [...hidden, c.key])}>
                    {c.pickerLabel || c.title}
                </Checkbox>
            ))}
            <Button type="link" style={{ padding: 0 }} onClick={onReset}>Khôi phục mặc định</Button>
        </Space>
    );
    return (
        <Popover title={title} content={content} trigger="click" placement="bottomRight">
            <Button aria-label={title} title={title} icon={<SettingOutlined />} />
        </Popover>
    );
}
