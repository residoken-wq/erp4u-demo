import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Drawer, Table, Tag, Tooltip, message } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../utils/api';
import {
    PostCreateAttentionItem,
    isPostCreateRetryable,
    normalizeAttentionResponse,
    postCreateStatusLabel,
    shortenPostCreateError,
    shouldShowAttentionAlert,
} from './postCreateAttention';

type Props = {
    canRetry: boolean;
    onRetried?: () => void;
};

/**
 * Cảnh báo đơn hàng có bước xử lý sau tạo đơn (checklist, nhật ký, thông báo người phụ trách) bị lỗi.
 * Ẩn khi không có đơn nào hoặc người dùng không có quyền xem (403).
 */
const PostCreateAttentionAlert: React.FC<Props> = ({ canRetry, onRetried }) => {
    const [items, setItems] = useState<PostCreateAttentionItem[]>([]);
    const [total, setTotal] = useState(0);
    const [errorStatus, setErrorStatus] = useState<number | null>(null);
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [retryingId, setRetryingId] = useState<number | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await api.get('/sales/post-create/attention');
            const data = normalizeAttentionResponse(res.data);
            setItems(data.items);
            setTotal(data.total);
            setErrorStatus(null);
        } catch (e: any) {
            setErrorStatus(Number(e?.response?.status) || 500);
            setItems([]);
            setTotal(0);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const retry = async (row: PostCreateAttentionItem) => {
        setRetryingId(row.id);
        try {
            const res = await api.post(`/sales/${row.id}/post-create/retry`);
            const status = res.data?.post_create_status;
            if (status === 'COMPLETED') {
                message.success(`Đã chạy lại thành công cho đơn ${row.order_code}`);
            } else {
                message.warning(`Đơn ${row.order_code} vẫn lỗi, hệ thống sẽ tự thử lại sau`);
            }
            onRetried?.();
        } catch (e: any) {
            message.error(e?.response?.data?.message || `Không chạy lại được đơn ${row.order_code}`);
        } finally {
            setRetryingId(null);
            load();
        }
    };

    if (!shouldShowAttentionAlert(total, errorStatus)) return null;

    const columns = [
        { title: 'Mã đơn', dataIndex: 'order_code', key: 'order_code', width: 140 },
        {
            title: 'Trạng thái xử lý',
            dataIndex: 'post_create_status',
            key: 'post_create_status',
            width: 170,
            render: (s: string) => {
                const { label, color } = postCreateStatusLabel(s);
                return <Tag color={color}>{label}</Tag>;
            },
        },
        { title: 'Số lần chạy', dataIndex: 'post_create_attempts', key: 'attempts', width: 100 },
        {
            title: 'Lần chạy gần nhất',
            dataIndex: 'post_create_last_attempt_at',
            key: 'last',
            width: 150,
            render: (v: string | null) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm') : '-'),
        },
        {
            title: 'Lỗi',
            dataIndex: 'post_create_error',
            key: 'error',
            render: (v: string | null) => (
                <Tooltip title={v || undefined}>
                    <span>{shortenPostCreateError(v)}</span>
                </Tooltip>
            ),
        },
        {
            title: 'Ngày tạo đơn',
            dataIndex: 'order_date',
            key: 'order_date',
            width: 120,
            render: (v: string | null) => (v ? dayjs(v).format('DD/MM/YYYY') : '-'),
        },
        ...(canRetry
            ? [
                  {
                      title: '',
                      key: 'action',
                      width: 110,
                      render: (_: unknown, r: PostCreateAttentionItem) => (
                          <Button
                              size="small"
                              icon={<ReloadOutlined />}
                              loading={retryingId === r.id}
                              disabled={!isPostCreateRetryable(r.post_create_status) || (retryingId !== null && retryingId !== r.id)}
                              onClick={() => retry(r)}
                          >
                              Chạy lại
                          </Button>
                      ),
                  },
              ]
            : []),
    ];

    return (
        <>
            <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message={`${total} đơn hàng chưa hoàn tất bước xử lý sau tạo đơn (checklist, nhật ký, thông báo người phụ trách)`}
                action={
                    <Button size="small" onClick={() => setOpen(true)}>
                        Xem danh sách
                    </Button>
                }
            />
            <Drawer
                title="Đơn hàng lỗi bước xử lý sau tạo đơn"
                open={open}
                onClose={() => setOpen(false)}
                width={960}
                extra={
                    <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
                        Làm mới
                    </Button>
                }
            >
                {total > items.length && (
                    <Alert type="info" style={{ marginBottom: 12 }} message={`Đang hiển thị ${items.length}/${total} đơn mới nhất`} />
                )}
                <Table
                    rowKey="id"
                    size="small"
                    dataSource={items}
                    columns={columns as any}
                    loading={loading}
                    pagination={{ pageSize: 20 }}
                />
            </Drawer>
        </>
    );
};

export default PostCreateAttentionAlert;
