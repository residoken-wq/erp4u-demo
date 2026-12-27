import { useCallback, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';
import { isCurrentRequest } from '../utils/requestGuard';
import api from '../utils/api';
import { isOrderRefundItem } from '../utils/orderPayment';
import { isActiveHistoryOrder } from '../utils/paymentCreditGuard';

export function useOrderPaymentHistory(orderCode?: string) {
    const [history, setHistory] = useState<any[]>([]);
    const [externalVouchers, setExternalVouchers] = useState<any[]>([]);
    const [refundHistory, setRefundHistory] = useState<any[]>([]);
    const [loadedCode, setLoadedCode] = useState<string>();
    const [failedCode, setFailedCode] = useState<string>();
    const request = useRef(0);
    const activeCode = useRef<string | undefined>(undefined);
    const fetchHistory = useCallback(async () => {
        if (!orderCode || activeCode.current !== orderCode) return;
        const id = ++request.current;
        setFailedCode(undefined);
        try {
            const res = await api.get(`/sales/${orderCode}/payment-history`);
            if (!isCurrentRequest(id, request.current)) return;
            if (!Array.isArray(res.data)) throw new Error('Invalid payment history');
            const rows: any[] = res.data.filter((item: any) => !item.is_external_order);
            setExternalVouchers(res.data.filter((item: any) => item.is_external_order));
            setHistory(rows.filter(item =>
                (item.type === 'INCOME' && item.reference_type !== 'SALES_RETURN_COGS_REVERSAL') || isOrderRefundItem(item),
            ));
            setRefundHistory(rows.filter(item =>
                item.type === 'EXPENSE' && item.reference_type === 'SALES_RETURN_REFUND',
            ));
            setLoadedCode(orderCode);
        } catch {
            if (!isCurrentRequest(id, request.current)) return;
            setLoadedCode(undefined);
            setHistory([]);
            setRefundHistory([]);
            setFailedCode(orderCode);
        }
    }, [orderCode]);

    const setOrderHistory = useCallback((next: SetStateAction<any[]>) => {
        if (!isActiveHistoryOrder(activeCode, orderCode)) return;
        setHistory(next);
    }, [orderCode]);

    useLayoutEffect(() => {
        setFailedCode(undefined);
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
    const failed = !!orderCode && failedCode === orderCode;
    return { loaded, failed, externalVouchers: loaded ? externalVouchers : [], history: loaded ? history : [], refundHistory: loaded ? refundHistory : [], setHistory: setOrderHistory, fetchHistory };
}
