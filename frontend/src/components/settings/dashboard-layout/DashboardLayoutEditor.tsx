import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Popconfirm, Select, Space, Spin, Switch, Tag, Typography, message } from 'antd';
import { DeleteOutlined, PlusOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import GridLayout, { WidthProvider } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-grid-layout/css/resizable.css';
import api from '../../../utils/api';
import { WIDGET_META, WIDGET_META_BY_KEY } from '../../../dashboard/widgetMeta';
import { FALLBACK_DASHBOARD_LAYOUT } from '../../../dashboard/defaultLayout';
import { DASHBOARD_GRID_MARGIN, DASHBOARD_ROW_HEIGHT } from '../../../dashboard/resolveLayout';
import {
    DASHBOARD_PERIODS, MAX_DASHBOARD_ITEMS, addWidgetToLayout, applyGridPositions, removeWidgetFromLayout,
    splitByRolePermissions, updateItemParams, validateDashboardLayout,
} from '../../../dashboard/layoutValidation';
import type { DashboardLayout, DashboardLayoutResponse } from '../../../dashboard/types';

const Grid = WidthProvider(GridLayout);
const { Text } = Typography;
const WIDGET_KEYS = WIDGET_META.map((m) => m.key);
const PERIOD_LABELS: Record<string, string> = { '7d': '7 ngày', '30d': '30 ngày', month: 'Tháng này', quarter: 'Quý này', year: 'Năm nay' };

interface RoleRow { id: number; name: string; permissions?: { module_code: string; can_view?: boolean }[] }

const DashboardLayoutEditor: React.FC = () => {
    const [roles, setRoles] = useState<RoleRow[]>([]);
    const [roleId, setRoleId] = useState<number | null>(null);
    const [layout, setLayout] = useState<DashboardLayout>(FALLBACK_DASHBOARD_LAYOUT);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [preview, setPreview] = useState(false);
    const [selected, setSelected] = useState<string | null>(null);

    useEffect(() => {
        api.get<RoleRow[]>('/users/groups')
            .then((res) => setRoles(Array.isArray(res.data) ? res.data : []))
            .catch(() => message.error('Không tải được danh sách vai trò'));
    }, []);

    const role = roles.find((r) => r.id === roleId);
    const roleCanView = useCallback(
        (code: string) => !!role?.permissions?.some((p) => p.module_code === code && p.can_view),
        [role],
    );

    const loadRole = useCallback(async (id: number) => {
        setLoading(true);
        try {
            const res = await api.get<DashboardLayoutResponse>(`/system/dashboard-layouts/role/${id}`);
            setLayout(res.data?.layout ?? FALLBACK_DASHBOARD_LAYOUT);
            setSelected(null);
        } catch {
            message.error('Không tải được bố cục của vai trò');
        }
        setLoading(false);
    }, []);

    useEffect(() => { if (roleId) void loadRole(roleId); }, [roleId, loadRole]);

    const { visible, hidden } = useMemo(
        () => splitByRolePermissions(layout, WIDGET_META_BY_KEY, roleCanView),
        [layout, roleCanView],
    );
    const hiddenIds = useMemo(() => new Set(hidden.map((h) => h.item.i)), [hidden]);
    const shown = preview ? visible : layout.items;
    const selectedItem = layout.items.find((x) => x.i === selected);
    const selectedMeta = selectedItem ? WIDGET_META_BY_KEY[selectedItem.widget] : undefined;

    const save = async () => {
        if (!roleId) return;
        const errs = validateDashboardLayout(layout, WIDGET_KEYS);
        if (errs.length) { message.error(errs[0]); return; }
        setSaving(true);
        try {
            await api.put(`/system/dashboard-layouts/${roleId}`, { layout });
            message.success('Đã lưu bố cục dashboard');
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Không lưu được bố cục (cần gói Studio)');
        }
        setSaving(false);
    };

    return (
        <Card title="Bố cục dashboard theo vai trò">
            <Space wrap style={{ marginBottom: 16 }}>
                <Select
                    style={{ width: 260 }} placeholder="Chọn vai trò" value={roleId ?? undefined}
                    onChange={(v) => setRoleId(v)} options={roles.map((r) => ({ value: r.id, label: r.name }))}
                />
                <Switch checked={preview} onChange={setPreview} disabled={!roleId} />
                <Text>Xem trước theo quyền của vai trò</Text>
                <Popconfirm title="Khôi phục bố cục mặc định? (chưa lưu cho tới khi bấm Lưu)" onConfirm={() => setLayout(FALLBACK_DASHBOARD_LAYOUT)} disabled={!roleId}>
                    <Button icon={<ReloadOutlined />} disabled={!roleId}>Khôi phục mặc định</Button>
                </Popconfirm>
                <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!roleId} onClick={save}>Lưu</Button>
            </Space>

            {!roleId ? <Empty description="Chọn một vai trò để chỉnh bố cục" /> : (
                <Spin spinning={loading}>
                    {hidden.length > 0 && (
                        <Alert
                            type="warning" showIcon style={{ marginBottom: 12 }}
                            message={`${hidden.length} widget sẽ bị ẩn vì vai trò "${role?.name}" không có quyền xem`}
                            description={hidden.map((h) => `${WIDGET_META_BY_KEY[h.item.widget]?.title ?? h.item.widget} (${h.missing.join(', ')})`).join('; ')}
                        />
                    )}
                    <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                        <Card size="small" title={`Widget (${layout.items.length}/${MAX_DASHBOARD_ITEMS})`} style={{ width: 240, flexShrink: 0 }}>
                            <Space direction="vertical" style={{ width: '100%' }}>
                                {WIDGET_META.map((m) => (
                                    <Button
                                        key={m.key} block size="small" icon={<PlusOutlined />} style={{ textAlign: 'left' }}
                                        disabled={layout.items.length >= MAX_DASHBOARD_ITEMS}
                                        onClick={() => setLayout((l) => addWidgetToLayout(l, m))}
                                    >{m.title}</Button>
                                ))}
                            </Space>
                        </Card>
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <Grid
                                cols={12} rowHeight={DASHBOARD_ROW_HEIGHT} margin={[DASHBOARD_GRID_MARGIN, DASHBOARD_GRID_MARGIN]}
                                layout={shown.map((it) => {
                                    const meta = WIDGET_META_BY_KEY[it.widget];
                                    return { i: it.i, x: it.x, y: it.y, w: it.w, h: it.h, minW: meta?.size.minW, minH: meta?.size.minH };
                                })}
                                onLayoutChange={(pos: { i: string; x: number; y: number; w: number; h: number }[]) => { if (!preview) setLayout((l) => applyGridPositions(l, pos)); }}
                                isDraggable={!preview} isResizable={!preview} draggableCancel=".no-drag"
                            >
                                {shown.map((it) => (
                                    <div key={it.i} onClick={() => setSelected(it.i)}
                                        style={{ border: `1px solid ${selected === it.i ? '#1677ff' : '#d9d9d9'}`, borderRadius: 6, background: hiddenIds.has(it.i) ? '#fffbe6' : '#fff', padding: 6, overflow: 'hidden' }}>
                                        <Text strong ellipsis>{WIDGET_META_BY_KEY[it.widget]?.title ?? it.widget}</Text>
                                        {hiddenIds.has(it.i) && <Tag color="warning" style={{ marginLeft: 4 }}>Bị ẩn</Tag>}
                                        {!preview && (
                                            <Button className="no-drag" type="text" size="small" danger icon={<DeleteOutlined />}
                                                style={{ float: 'right' }}
                                                onClick={(e) => { e.stopPropagation(); setLayout((l) => removeWidgetFromLayout(l, it.i)); }} />
                                        )}
                                    </div>
                                ))}
                            </Grid>
                        </div>
                    </div>
                    {selectedItem && selectedMeta && (
                        <Card size="small" style={{ marginTop: 12 }} title={`Cấu hình: ${selectedMeta.title}`}>
                            {!selectedMeta.params?.length ? <Text type="secondary">Widget này không có tham số.</Text> : (
                                <Space wrap>
                                    {selectedMeta.params.includes('period') && (
                                        <Select
                                            style={{ width: 160 }} allowClear placeholder="Kỳ" value={selectedItem.params?.period}
                                            options={DASHBOARD_PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))}
                                            onChange={(v) => setLayout((l) => updateItemParams(l, selectedItem.i, { ...selectedItem.params, period: v }))}
                                        />
                                    )}
                                    {selectedMeta.params.includes('warehouse') && (
                                        <Select
                                            mode="tags" maxCount={1} style={{ width: 200 }} placeholder="Mã kho (tuỳ chọn)"
                                            value={selectedItem.params?.warehouse ? [selectedItem.params.warehouse] : []}
                                            onChange={(v: string[]) => setLayout((l) => updateItemParams(l, selectedItem.i, { ...selectedItem.params, warehouse: v[0] }))}
                                        />
                                    )}
                                </Space>
                            )}
                        </Card>
                    )}
                </Spin>
            )}
        </Card>
    );
};

export default DashboardLayoutEditor;
