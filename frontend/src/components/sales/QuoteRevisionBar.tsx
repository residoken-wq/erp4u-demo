import React, { useMemo, useState } from 'react';
import { Button, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import { diffQuoteRevisions, formatQuoteRevisionDate, type QuoteItemChange } from '../../utils/quoteRevisionDiff';
import { buildCompareSelectOptions, pickDefaultComparePair, resolveCompareSelection } from '../../utils/quoteRevisionCompare';
import { formatRevisionCreator } from '../../utils/revisionCreator';

interface Props {
    revisions: any[];
    products: any[];
}

const money = (v?: number) => (v === undefined ? '—' : `${Number(v).toLocaleString('vi-VN')} ₫`);
const KIND_LABEL: Record<QuoteItemChange['kind'], { text: string; color: string }> = {
    added: { text: 'Thêm', color: 'green' },
    removed: { text: 'Bớt', color: 'red' },
    qty: { text: 'Đổi số lượng', color: 'blue' },
    price: { text: 'Đổi giá', color: 'orange' },
    qty_price: { text: 'Đổi SL và giá', color: 'purple' },
};

const QuoteRevisionBar: React.FC<Props> = ({ revisions, products }) => {
    const sorted = useMemo(
        () => [...revisions].sort((a, b) => (Number(a.version_number) || 0) - (Number(b.version_number) || 0)),
        [revisions],
    );
    const [viewId, setViewId] = useState<number | undefined>();
    const [open, setOpen] = useState(false);
    const [aId, setAId] = useState<number | undefined>();
    const [bId, setBId] = useState<number | undefined>();

    if (sorted.length === 0) return null;
    const options = sorted.map(r => ({
        value: r.id,
        label: `Phiên bản ${r.version_number} — ${formatQuoteRevisionDate(r.created_at)}`,
    }));
    const latest = sorted[sorted.length - 1];
    const viewed = sorted.find(r => r.id === viewId) || latest;
    const snap = viewed.data_snapshot || {};

    const openCompare = () => {
        const pair = pickDefaultComparePair(sorted, viewed.id);
        if (!pair) return;
        setAId(pair.aId);
        setBId(pair.bId);
        setOpen(true);
    };

    const ra = sorted.find(r => r.id === aId);
    const rb = sorted.find(r => r.id === bId);
    const diff = ra && rb ? diffQuoteRevisions(ra, rb) : null;
    const nameOf = (sku: string) => products.find((p: any) => p.value === sku)?.label || '';

    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <span style={{ color: '#595959' }}>Phiên bản</span>
            <Select
                size="small"
                style={{ minWidth: 240, maxWidth: '100%' }}
                value={viewed.id}
                options={options}
                onChange={setViewId}
            />
            <Tag>{formatRevisionCreator(viewed.created_by)}</Tag>
            <Tag>{`${(snap.items || []).length} dòng`}</Tag>
            <Tag>{money(Number(snap.total_amount) || 0)}</Tag>
            <Button size="small" icon={<SwapOutlined />} disabled={sorted.length < 2} onClick={openCompare}>So sánh</Button>
            <Modal
                open={open}
                onCancel={() => setOpen(false)}
                footer={null}
                title="So sánh phiên bản báo giá"
                width={Math.min(860, typeof window !== 'undefined' ? window.innerWidth - 24 : 860)}
                destroyOnClose
            >
                <Space wrap style={{ marginBottom: 12 }}>
                    <Select
                        size="small"
                        style={{ minWidth: 220 }}
                        value={aId}
                        options={buildCompareSelectOptions(options, bId)}
                        onChange={(next) => {
                            const resolved = resolveCompareSelection('a', next, aId, bId);
                            setAId(resolved.aId);
                            setBId(resolved.bId);
                        }}
                    />
                    <SwapOutlined />
                    <Select
                        size="small"
                        style={{ minWidth: 220 }}
                        value={bId}
                        options={buildCompareSelectOptions(options, aId)}
                        onChange={(next) => {
                            const resolved = resolveCompareSelection('b', next, aId, bId);
                            setAId(resolved.aId);
                            setBId(resolved.bId);
                        }}
                    />
                </Space>
                {diff && (
                    <div>
                        {!diff.hasChanges && <Typography.Text type="secondary">Hai phiên bản không có khác biệt.</Typography.Text>}
                        <Table
                            size="small"
                            pagination={false}
                            scroll={{ x: 'max-content' }}
                            dataSource={diff.items.map((c, i) => ({ ...c, key: i }))}
                            locale={{ emptyText: 'Sản phẩm không đổi' }}
                            columns={[
                                { title: 'Sản phẩm', dataIndex: 'sku', render: (sku: string) => <span><b>{sku}</b> {nameOf(sku)}</span> },
                                { title: 'Thay đổi', dataIndex: 'kind', render: (k: QuoteItemChange['kind']) => <Tag color={KIND_LABEL[k].color}>{KIND_LABEL[k].text}</Tag> },
                                { title: 'Số lượng', align: 'right' as const, render: (_: any, c: QuoteItemChange) => `${c.qtyBefore ?? '—'} → ${c.qtyAfter ?? '—'}` },
                                { title: 'Đơn giá', align: 'right' as const, render: (_: any, c: QuoteItemChange) => `${money(c.priceBefore)} → ${money(c.priceAfter)}` },
                            ]}
                        />
                        <Table
                            size="small"
                            pagination={false}
                            style={{ marginTop: 12 }}
                            scroll={{ x: 'max-content' }}
                            rowKey="label"
                            dataSource={[
                                { label: 'Điều khoản', before: '', after: '', changed: diff.termsChanged, text: diff.termsChanged ? 'Có thay đổi' : 'Không đổi' },
                                { label: 'Tổng tiền', changed: diff.total.changed, text: `${money(diff.total.before)} → ${money(diff.total.after)}` },
                                { label: 'Người tạo', changed: diff.creator.changed, text: `${diff.creator.before} → ${diff.creator.after}` },
                                { label: 'Ngày', changed: diff.date.changed, text: `${diff.date.before} → ${diff.date.after}` },
                            ]}
                            columns={[
                                { title: 'Mục', dataIndex: 'label', width: 120 },
                                { title: 'Khác biệt', dataIndex: 'text', render: (t: string, r: any) => (r.changed ? <b>{t}</b> : <span style={{ color: '#8c8c8c' }}>{r.label === 'Điều khoản' ? t : 'Không đổi'}</span>) },
                            ]}
                        />
                    </div>
                )}
            </Modal>
        </div>
    );
};

export default QuoteRevisionBar;
