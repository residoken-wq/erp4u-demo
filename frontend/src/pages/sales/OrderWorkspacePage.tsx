import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Result, Spin } from 'antd';
import api from '../../utils/api';
import { isCurrentRequest, matchesOrderRoute } from '../../utils/requestGuard';
import SalesOrderDetail from '../../components/SalesOrderDetail';
import { resolveOrderWorkspaceBack } from '../../utils/orderWorkspaceNav';

type LoadError = 'notfound' | 'forbidden' | 'error' | null;

const OrderWorkspacePage: React.FC = () => {
    const { id } = useParams<{ id: string }>();
    return <OrderWorkspace key={id} id={id ?? ''} />;
};

const OrderWorkspace: React.FC<{ id: string }> = ({ id }) => {
    const request = React.useRef(0);
    const active = React.useRef(false);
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
        if (!active.current) return;
        const turn = ++request.current;
        try {
            const res = await api.get(`/sales/${id}`);
            if (!isCurrentRequest(turn, request.current)) return;
            if (!matchesOrderRoute(id, res.data)) {
                setError('notfound');
                return;
            }
            setOrder(res.data);
            setError(null);
        } catch (e: any) {
            if (!isCurrentRequest(turn, request.current)) return;
            const status = e?.response?.status;
            setError(status === 404 ? 'notfound' : status === 403 ? 'forbidden' : 'error');
        } finally {
            if (isCurrentRequest(turn, request.current)) setLoading(false);
        }
    }, [id]);

    React.useLayoutEffect(() => {
        active.current = true;
        void loadOrder();
        return () => { active.current = false; ++request.current; };
    }, [loadOrder]);

    useEffect(() => {
        const controller = new AbortController();
        const options = { timeout: 15000, signal: controller.signal };
        api.get('/products', options).then(({ data }) => {
            if (!controller.signal.aborted && Array.isArray(data)) {
                setProducts(data.map((p: any) => ({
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
        }).catch(() => {});
        api.get('/customers', options).then(({ data }) => {
            if (!controller.signal.aborted && Array.isArray(data)) setCustomers(data);
        }).catch(() => {});
        api.get('/lookups/users', options).then(({ data }) => {
            if (!controller.signal.aborted && Array.isArray(data)) setUsers(data);
        }).catch(() => {});
        return () => controller.abort();
    }, []);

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
            onSuccess={loadOrder}
            initialData={order}
            customers={customers}
            products={products}
            users={users}
            isQuotation={order.status === 'QUOTATION'}
        />
    );
};

export default OrderWorkspacePage;
