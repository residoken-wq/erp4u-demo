import { useEffect, useState } from 'react';
import { Alert, Descriptions, Spin, Table } from 'antd';
import api from '../../utils/api';
import { formatAcRe, QC_SEVERITIES, QC_SEVERITY_LABELS } from '../../utils/qcInspection';
import type { QcSamplingConfig, QcSamplingPlan } from '../../utils/qcInspection';

export default function SamplingPlanPreview({ config, lotQty }: { config: QcSamplingConfig; lotQty: number }) {
    const [plan, setPlan] = useState<QcSamplingPlan>();
    const [error, setError] = useState(false);
    const { sampling_method, inspection_level, aql_critical, aql_major, aql_minor, fixed_percent } = config;

    useEffect(() => {
        setPlan(undefined);
        setError(false);
        if (!Number.isFinite(lotQty) || lotQty <= 0) return;

        const controller = new AbortController();
        api.get<QcSamplingPlan>('/qc/templates/plan-preview', {
            signal: controller.signal,
            params: { lot_qty: lotQty, sampling_method, inspection_level, aql_critical, aql_major, aql_minor, fixed_percent },
        }).then(({ data }) => {
            if (!controller.signal.aborted) setPlan(data);
        }).catch(() => {
            if (!controller.signal.aborted) setError(true);
        });
        return () => controller.abort();
    }, [lotQty, sampling_method, inspection_level, aql_critical, aql_major, aql_minor, fixed_percent]);

    if (!Number.isFinite(lotQty) || lotQty <= 0) return <Alert type="warning" message="Cỡ lô phải lớn hơn 0" />;
    if (error) return <Alert type="error" showIcon message="Không thể xem trước kế hoạch lấy mẫu" />;
    if (!plan) return <Spin size="small" />;

    return <>
        <Descriptions size="small" column={2}>
            <Descriptions.Item label="Chữ mã">{plan.codeLetter ?? '—'}</Descriptions.Item>
            <Descriptions.Item label="Cỡ mẫu">{plan.sampleSize}</Descriptions.Item>
        </Descriptions>
        <Table
            size="small"
            pagination={false}
            rowKey="severity"
            dataSource={QC_SEVERITIES.map(severity => ({ severity, ...plan.plans[severity] }))}
            columns={[
                { title: 'Mức lỗi', render: (_, row) => QC_SEVERITY_LABELS[row.severity] },
                { title: 'Cỡ mẫu', dataIndex: 'sampleSize', align: 'right' },
                { title: 'Ac/Re', align: 'right', render: (_, row) => formatAcRe(row) },
            ]}
        />
    </>;
}
