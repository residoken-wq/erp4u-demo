import { useEffect, useRef, useState } from 'react';
import { Alert, Form, Modal, Select, Spin, message } from 'antd';
import api from '../../utils/api';
import { qcItemName } from '../../utils/qcInspection';
import type { QcReceiptInspection, QcSamplingConfig, QcScope } from '../../utils/qcInspection';
import SamplingPlanPreview from './SamplingPlanPreview';
import { qcApiError } from './qcApiError';

interface ReceiptItem {
    id: number;
    quantity: number | string;
    material_id: number | null;
    product_id: number | null;
    material?: { name: string } | null;
    product?: { name: string } | null;
}

interface ReceiptOption {
    id: number;
    code: string;
    actual_receive_date: string | null;
    purchase_order?: { supplier_id: number | null } | null;
    items: ReceiptItem[];
}

const scopes: { value: QcScope; label: string }[] = [
    { value: 'MATERIAL', label: 'Nguyên phụ liệu' },
    { value: 'PRODUCT', label: 'Thành phẩm' },
    { value: 'OUTSOURCING', label: 'Gia công' },
];

function ReceiptLinePreview({ scope, receipt, item }: { scope: QcScope; receipt: ReceiptOption; item: ReceiptItem }) {
    const [config, setConfig] = useState<QcSamplingConfig>();
    const [error, setError] = useState(false);
    const { material_id, product_id } = item;
    const supplier_id = receipt.purchase_order?.supplier_id;
    useEffect(() => {
        const controller = new AbortController();
        api.get<{ template: QcSamplingConfig; inspectionLevel: string }>('/qc/templates/resolve', {
            signal: controller.signal,
            params: { scope, material_id, product_id, supplier_id },
        }).then(({ data }) => {
            if (!controller.signal.aborted) setConfig({ ...data.template, inspection_level: data.inspectionLevel });
        }).catch(() => {
            if (!controller.signal.aborted) setError(true);
        });
        return () => controller.abort();
    }, [scope, material_id, product_id, supplier_id]);

    if (error) return <Alert type="error" showIcon message="Không thể tải cấu hình lấy mẫu của mặt hàng" />;
    return config ? <SamplingPlanPreview config={config} lotQty={Number(item.quantity)} /> : <Spin size="small" />;
}

export default function ReceiptInspectionCreate({ requestId, onClose, onCreated }: {
    requestId: string;
    onClose: () => void;
    onCreated: (inspection: QcReceiptInspection) => void;
}) {
    const [search, setSearch] = useState('');
    const [options, setOptions] = useState<ReceiptOption[]>([]);
    const [receipt, setReceipt] = useState<ReceiptOption>();
    const [scope, setScope] = useState<QcScope>();
    const [itemId, setItemId] = useState<number>();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const item = receipt?.items.find(entry => entry.id === itemId);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setLoadError(false);
        const timer = window.setTimeout(() => {
            api.get<ReceiptOption[]>('/qc/receipt-options', { params: { search }, signal: controller.signal })
                .then(({ data }) => { if (!controller.signal.aborted) setOptions(data); })
                .catch(() => { if (!controller.signal.aborted) { setOptions([]); setLoadError(true); } })
                .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        }, 250);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [search]);

    const create = async () => {
        if (!receipt || !scope || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        try {
            const { data } = await api.post<QcReceiptInspection>('/qc/inspections/from-receipt', {
                goods_receipt_id: receipt.id, scope, client_request_id: requestId,
            });
            message.success('Đã tạo phiếu QC');
            onCreated(data);
        } catch (error) {
            message.error(qcApiError(error, 'Không thể tạo phiếu QC'));
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    const displayedOptions = receipt && !options.some(option => option.id === receipt.id) ? [receipt, ...options] : options;
    return <Modal
        open title="Kiểm theo phiếu nhập" okText="Tạo phiếu QC" cancelText="Hủy"
        onCancel={() => { if (!savingRef.current) onClose(); }} onOk={create}
        confirmLoading={saving} okButtonProps={{ disabled: !receipt || !scope || !receipt.items.length }}
    >
        <Form layout="vertical" disabled={saving}>
            <Form.Item label="Phiếu nhập đã hoàn tất" htmlFor="qc-receipt-option" required>
                <Select id="qc-receipt-option" showSearch filterOption={false} onSearch={setSearch} loading={loading}
                    placeholder="Tìm theo mã phiếu nhập" value={receipt?.id}
                    notFoundContent={loading ? <Spin size="small" /> : 'Không tìm thấy phiếu nhập'}
                    options={displayedOptions.map(option => ({ value: option.id,
                        label: [option.code, option.actual_receive_date].filter(Boolean).join(' — '),
                    }))}
                    onChange={id => {
                        const selected = displayedOptions.find(option => option.id === id);
                        setReceipt(selected);
                        setItemId(selected?.items[0]?.id);
                    }} />
                {loadError && <Alert type="error" message="Không thể tải phiếu nhập. Hãy thử tìm lại." />}
            </Form.Item>
            <Form.Item label="Loại phiếu" htmlFor="qc-receipt-scope" required>
                <Select id="qc-receipt-scope" value={scope} onChange={setScope} options={scopes} placeholder="Chọn loại phiếu QC" />
            </Form.Item>
            {receipt && scope && <Form.Item label="Xem trước kế hoạch lấy mẫu" htmlFor="qc-receipt-line-preview">
                <Select id="qc-receipt-line-preview" value={itemId} onChange={setItemId} placeholder="Chọn mặt hàng"
                    options={receipt.items.map(entry => ({ value: entry.id,
                        label: `${qcItemName(scope, entry, entry.material?.name, entry.product?.name)} — SL ${Number(entry.quantity).toLocaleString('vi-VN')}`,
                    }))} />
                {item && <ReceiptLinePreview key={`${receipt.id}:${scope}:${item.id}`} receipt={receipt} scope={scope} item={item} />}
            </Form.Item>}
        </Form>
    </Modal>;
}
