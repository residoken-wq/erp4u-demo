import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Result, Spin } from 'antd';
import api from '../../utils/api';
import SalesOrderDetail from '../../components/SalesOrderDetail';
import { resolveOrderWorkspaceBack } from '../../utils/orderWorkspaceNav';

type LoadError = 'notfound' | 'forbidden' | 'error' | null;

const OrderWorkspacePage: React.FC = () => {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [order, setOrder] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<LoadError>(null);
    const [products, setProducts] = useState<any[]>([]);
    const [customers, setCustomers] = useState<any[]>([]);
    const [users, setUsers] = useState<any[]>([]);

    const goBack = useCallback(() => {
        const target = resolveOrderWorkspaceBack((window.history.state as any)?.idx);
        if (target.kind === 'back') navigate(-1);
        else navigate(target.path);
    }, [navigate]);

    const loadOrder = useCallback(async () => {
        try {
            const res = await api.get(`/sales/${id}`);
            if (res.data) { setOrder(res.data); setError(null); return true; }
            setError('notfound');
            return false;
        } catch (e: any) {
            const status = e?.response?.status;
            setError(status === 404 ? 'notfound' : status === 403 ? 'forbidden' : 'error');
            return false;
        }
    }, [id]);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        (async () => {
            const ok = await loadOrder();
            if (!alive) return;
            if (!ok) { setLoading(false); return; }
            const [resProd, resCust, resUsers] = await Promise.all([
                api.get('/products').catch(() => ({ data: [] })),
                api.get('/customers').catch(() => ({ data: [] })),
                api.get('/lookups/users').catch(() => ({ data: [] })),
            ]);
            if (!alive) return;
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
            setLoading(false);
        })();
        return () => { alive = false; };
    }, [loadOrder]);

    if (loading) return <div style={{ textAlign: 'center', padding: 48 }}><Spin /></div>;

    if (error || !order) {
        const text = {
            notfound: ['404', 'Không tìm thấy đơn hàng.'],
            forbidden: ['403', 'Bạn không có quyền xem đơn hàng này.'],
            error: ['error', 'Không tải được đơn hàng. Vui lòng thử lại.'],
        }[error || 'error'];
        return (
            <Result
                status={text[0] as any}
                title={text[1]}
                extra={<Button type="primary" onClick={() => navigate('/orders')}>Về danh sách đơn hàng</Button>}
            />
        );
    }

    return (
        <SalesOrderDetail
            variant="page"
            open
            onClose={goBack}
            onSuccess={() => { loadOrder(); }}
            initialData={order}
            customers={customers}
            products={products}
            users={users}
            isQuotation={order.status === 'QUOTATION'}
        />
    );
};

export default OrderWorkspacePage;
