import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import api from '../utils/api';
import { isOrderRefundItem } from '../utils/orderPayment';
import { isActiveHistoryOrder } from '../utils/paymentCreditGuard';

export function useOrderPaymentHistory(orderCode?: string) {
    const [history, setHistory] = useState<any[]>([]);
    const [refundHistory, setRefundHistory] = useState<any[]>([]);
    const [loadedCode, setLoadedCode] = useState<string>();
    const request = useRef(0);
    const activeCode = useRef<string | undefined>(undefined);
    const fetchHistory = useCallback(async () => {
        if (!orderCode || activeCode.current !== orderCode) return;
        const id = ++request.current;
        try {
            const res = await api.get(`/sales/${orderCode}/payment-history`);
            if (id !== request.current) return;
            const rows: any[] = Array.isArray(res.data) ? res.data : [];
            setHistory(rows.filter(item =>
                (item.type === 'INCOME' && item.reference_type !== 'SALES_RETURN_COGS_REVERSAL') || isOrderRefundItem(item),
            ));
            setRefundHistory(rows.filter(item =>
                item.type === 'EXPENSE' && item.reference_type === 'SALES_RETURN_REFUND',
            ));
            setLoadedCode(orderCode);
        } catch (error) {
            if (id === request.current) setLoadedCode(undefined);
            console.error(error);
        }
    }, [orderCode]);

    const setOrderHistory = useCallback((next: SetStateAction<any[]>) => {
        if (!isActiveHistoryOrder(activeCode, orderCode)) return;
        setHistory(next);
    }, [orderCode]);

    useEffect(() => {
        setLoadedCode(undefined);
        setHistory([]);
        setRefundHistory([]);
        activeCode.current = orderCode;
        void fetchHistory();
        return () => {
            activeCode.current = undefined;
            request.current++;
        };
    }, [fetchHistory, orderCode]);

    const loaded = !!orderCode && loadedCode === orderCode;
    return { loaded, history: loaded ? history : [], refundHistory: loaded ? refundHistory : [], setHistory: setOrderHistory, fetchHistory };
}
