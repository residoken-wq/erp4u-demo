import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Select, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { EditOutlined, EyeOutlined, PlusOutlined } from '@ant-design/icons';
import usePermission from '../hooks/usePermission';
import api from '../utils/api';
import { formatQcNumber, qcErrorMessage, qcOptions, QC_METHODS, QC_SCOPES } from '../utils/qcTemplate';
import type { QcScope, QcTemplate } from '../utils/qcTemplate';
import QcTemplateDrawer from './QcTemplateDrawer';

export default function QcTemplatesTab() {
    const { canView, canUpdate } = usePermission('PRODUCTION');
    const [templates, setTemplates] = useState<QcTemplate[]>([]);
    const [scope, setScope] = useState<QcScope>();
    const [selected, setSelected] = useState<QcTemplate | null>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const request = useRef<AbortController>();

    const load = useCallback(async () => {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        setLoading(true);
        setError('');
        try {
            const { data } = await api.get<QcTemplate[]>('/qc/templates', { signal });
            if (!signal.aborted) setTemplates(data);
        } catch (err) {
            if (!signal.aborted) setError(qcErrorMessage(err, 'Không tải được danh sách bộ tiêu chí QC.'));
        } finally {
            if (!signal.aborted) setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!canView) return;
        void load();
        return () => request.current?.abort();
    }, [canView, load]);

    if (!canView) return null;

    const columns: ColumnsType<QcTemplate> = [
        { title: 'Mã', dataIndex: 'code' },
        { title: 'Tên', dataIndex: 'name' },
        { title: 'Loại phiếu', render: (_, row) => QC_SCOPES[row.scope] },
        {
            title: 'Phương pháp',
            render: (_, row) => row.fixed_percent != null && row.sampling_method === 'FIXED_PERCENT'
                ? `${QC_METHODS[row.sampling_method]} (${formatQcNumber(row.fixed_percent)}%)`
                : QC_METHODS[row.sampling_method],
        },
        { title: 'Mức kiểm', dataIndex: 'inspection_level' },
        { title: 'AQL nghiêm trọng', dataIndex: 'aql_critical', render: formatQcNumber },
        { title: 'AQL nặng', dataIndex: 'aql_major', render: formatQcNumber },
        { title: 'AQL nhẹ', dataIndex: 'aql_minor', render: formatQcNumber },
        { title: 'Mặc định', render: (_, row) => row.is_default ? <Tag color="blue">Có</Tag> : '—' },
        {
            title: 'Trạng thái',
            render: (_, row) => row.is_active ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng dùng</Tag>,
        },
        {
            title: 'Thao tác',
            render: (_, row) => (
                <Button type="link" icon={canUpdate ? <EditOutlined /> : <EyeOutlined />} onClick={() => setSelected(row)}>
                    {canUpdate ? 'Sửa' : 'Xem'}
                </Button>
            ),
        },
    ];

    return (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Space wrap>
                <Select<QcScope> aria-label="Lọc theo loại phiếu" allowClear placeholder="Tất cả loại phiếu"
                    style={{ minWidth: 190 }} options={qcOptions(QC_SCOPES)} value={scope} onChange={setScope} />
                {canUpdate && <Button type="primary" icon={<PlusOutlined />} onClick={() => setSelected(null)}>Tạo bộ tiêu chí</Button>}
            </Space>
            {error && (
                <Alert type="error" showIcon message={error}
                    action={<Button size="small" onClick={() => void load()}>Tải lại</Button>} />
            )}
            <Table rowKey="id" columns={columns} loading={loading} scroll={{ x: 'max-content' }}
                dataSource={scope ? templates.filter(row => row.scope === scope) : templates}
                locale={{ emptyText: 'Chưa có bộ tiêu chí QC' }} />
            {selected !== undefined && (selected !== null || canUpdate) && (
                <QcTemplateDrawer template={selected ?? undefined} canUpdate={canUpdate}
                    onClose={() => setSelected(undefined)} onSaved={() => void load()} />
            )}
        </Space>
    );
}
