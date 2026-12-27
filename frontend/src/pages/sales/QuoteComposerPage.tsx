import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, Result, Spin } from 'antd';
import api from '../../utils/api';
import SalesOrderDetail from '../../components/SalesOrderDetail';
import { resolveQuoteComposerBack } from '../../utils/quoteComposerNav';
import { buildOrderWorkspacePath } from '../../utils/orderWorkspaceNav';

type LoadError = 'notfound' | 'forbidden' | 'error' | null;

const QuoteComposerPage: React.FC = () => {
    const { id } = useParams<{ id: string }>();
    return <QuoteEditor key={id ?? 'new'} id={id} />;
};

export function isCurrentLoad(id: string | undefined, turn: number, current: { id?: string; turn: number } | null) {
    return current !== null && current.id === id && current.turn === turn;
}

const QuoteEditor: React.FC<{ id?: string }> = ({ id }) => {
    const navigate = useNavigate();
    const active = useRef<{ id?: string; turn: number } | null>(null);
    const sequence = useRef(0);
    const [order, setOrder] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<LoadError>(null);
    const [products, setProducts] = useState<any[]>([]);
    const [customers, setCustomers] = useState<any[]>([]);
    const [users, setUsers] = useState<any[]>([]);

    const goBack = useCallback(() => {
        const target = resolveQuoteComposerBack((window.history.state as any)?.idx);
        if (target.kind === 'back') navigate(-1);
        else navigate(target.path);
    }, [navigate]);

    const loadOrder = useCallback(async (initial = false) => {
        // A save may finish after this editor has been unmounted.
        if (!initial && (!active.current || active.current.id !== id)) return false;
        const turn = ++sequence.current;
        active.current = { id, turn };
        const current = () => isCurrentLoad(id, turn, active.current);
        if (initial && current()) {
            setLoading(true);
            setOrder(null);
            setError(null);
        }
        try {
            if (id) {
                const res = await api.get(`/sales/${id}`, { timeout: 15000 });
                if (!current()) return false;
                if (!res.data) {
                    setError('notfound');
                    return false;
                }
                setOrder(res.data);
                setError(null);
            }
            if (!initial) return true;
            const [resProd, resCust, resUsers] = await Promise.all([
                api.get('/products').catch(() => ({ data: [] })),
                api.get('/customers').catch(() => ({ data: [] })),
                api.get('/lookups/users').catch(() => ({ data: [] })),
            ]);
            if (!current()) return false;
            if (Array.isArray(resProd.data)) {
                setProducts(resProd.data.map((p: any) => ({
                    label: p.name,
                    value: p.sku,
                    price: Number(p.base_price) || 0,
                    unit: p.unit,
                    description: p.customer_description,
                    vat_description: p.vat_description,
                    type: p.product_type,
                    image_url: p.image_url,
                    quantity_in_stock: p.quantity_in_stock,
                    booking_stock: p.booking_stock,
                    approved_booking_stock: p.approved_booking_stock,
                })));
            }
            setCustomers(Array.isArray(resCust.data) ? resCust.data : []);
            setUsers(Array.isArray(resUsers.data) ? resUsers.data : []);
            return true;
        } catch (e: any) {
            if (!current()) return false;
            const status = e?.response?.status;
            setError(status === 404 ? 'notfound' : status === 403 ? 'forbidden' : 'error');
            return false;
        } finally {
            if (current()) setLoading(false);
        }
    }, [id]);

    useLayoutEffect(() => {
        void loadOrder(true);
        return () => { active.current = null; };
    }, [loadOrder]);

    if (loading) return <div style={{ textAlign: 'center', padding: 48 }}><Spin /></div>;

    if (id && (error || !order)) {
        const text = {
            notfound: ['404', 'Không tìm thấy báo giá.'],
            forbidden: ['403', 'Bạn không có quyền xem báo giá này.'],
            error: ['error', 'Không tải được báo giá. Vui lòng thử lại.'],
        }[error || 'error'];
        return (
            <Result
                status={text[0] as any}
                title={text[1]}
                extra={<Button type="primary" onClick={() => navigate('/sales')}>Về danh sách báo giá</Button>}
            />
        );
    }

    // Báo giá đã chốt thành đơn: chỉ xem, dẫn sang trang đơn.
    const locked = Boolean(order && order.status !== 'QUOTATION');
    const orderPath = locked ? buildOrderWorkspacePath(order.id) : null;

    return (
        <>
            {locked && (
                <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="Báo giá này đã chốt thành đơn hàng nên không sửa tại chỗ."
                    action={orderPath ? <Button size="small" type="primary" onClick={() => navigate(orderPath)}>Mở đơn hàng</Button> : undefined}
                />
            )}
            <SalesOrderDetail
                variant="page"
                open
                onClose={goBack}
                onSuccess={async () => {
                    if (!(await loadOrder())) throw new Error('reload failed');
                }}
                initialData={order || undefined}
                customers={customers}
                products={products}
                users={users}
                isQuotation
                readOnly={locked}
            />
        </>
    );
};

export default QuoteComposerPage;
