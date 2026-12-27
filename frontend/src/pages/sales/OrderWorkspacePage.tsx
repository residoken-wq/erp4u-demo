import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, message, Result, Spin } from 'antd';
import api from '../../utils/api';
import { isCurrentRequest, matchesOrderRoute, orderLoadFailure } from '../../utils/requestGuard';
import SalesOrderDetail from '../../components/SalesOrderDetail';
import { resolveOrderWorkspaceBack } from '../../utils/orderWorkspaceNav';

type LoadError = 'notfound' | 'forbidden' | 'error' | null;

const catalogLabels = { products: 'sản phẩm', customers: 'khách hàng', users: 'nhân viên' };

function useCatalog(name: keyof typeof catalogLabels) {
    const [items, setItems] = useState<any[]>([]);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        const options = { timeout: 15000, signal: controller.signal };
        const request = name === 'products' ? api.get('/products', options)
            : name === 'customers' ? api.get('/customers', options)
            : api.get('/lookups/users', options);

        request.then(({ data }) => {
            if (controller.signal.aborted) return;
            if (!Array.isArray(data)) {
                setFailed(true);
                return;
            }
            setItems(name === 'products' ? mapProducts(data) : data);
        }).catch(() => {
            if (!controller.signal.aborted) setFailed(true);
        });
        return () => controller.abort();
    }, [name, attempt]);

    const retry = () => {
        setFailed(false);
        setAttempt(value => value + 1);
    };
    return { items, failed, retry, label: catalogLabels[name] };
}

function mapProducts(data: any[]) {
    return data.map((p: any) => ({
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
    }));
}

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
    const products = useCatalog('products');
    const customers = useCatalog('customers');
    const users = useCatalog('users');
    const failedCatalogs = [products, customers, users].filter(catalog => catalog.failed);

    const goBack = useCallback(() => {
        const target = resolveOrderWorkspaceBack((window.history.state as any)?.idx);
        if (target.kind === 'back') navigate(-1);
        else navigate(target.path);
    }, [navigate]);

    const loadOrder = useCallback(async (currentOrder: { id: number | string } | null): Promise<boolean> => {
        if (!active.current) return true;
        const turn = ++request.current;
        const reportFailure = (status?: number) => {
            const failure = orderLoadFailure(currentOrder, status);
            if (failure === 'message') {
                message.error('Không tải lại được đơn hàng, dữ liệu đang hiển thị có thể chưa mới nhất');
            } else {
                setError(failure);
            }
        };
        try {
            const res = await api.get(`/sales/${id}`, { timeout: 15000 });
            if (!isCurrentRequest(turn, request.current)) return true;
            if (!matchesOrderRoute(id, res.data)) {
                reportFailure(404);
                return false;
            }
            setOrder(res.data);
            setError(null);
            return true;
        } catch (e: any) {
            if (!isCurrentRequest(turn, request.current)) return true;
            reportFailure(e?.response?.status);
            return false;
        } finally {
            if (isCurrentRequest(turn, request.current)) setLoading(false);
        }
    }, [id]);

    React.useLayoutEffect(() => {
        active.current = true;
        void loadOrder(null);
        return () => { active.current = false; ++request.current; };
    }, [loadOrder]);

    const reloadOrder = useCallback(() => loadOrder(order), [loadOrder, order]);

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
        <>
            {failedCatalogs.length > 0 && (
                <Alert
                    type="warning"
                    showIcon
                    message={`Không tải được danh sách ${failedCatalogs.map(c => c.label).join(', ')}, ô chọn tương ứng có thể trống.`}
                    action={
                        <Button size="small" onClick={() => failedCatalogs.forEach(c => c.retry())}>
                            Thử lại
                        </Button>
                    }
                />
            )}
            <SalesOrderDetail
                variant="page"
                open
                onClose={goBack}
                onSuccess={async () => {
                    if (!(await reloadOrder())) throw new Error('reload failed');
                }}
                initialData={order}
                customers={customers.items}
                products={products.items}
                users={users.items}
                isQuotation={order.status === 'QUOTATION'}
            />
        </>
    );
};

export default OrderWorkspacePage;
