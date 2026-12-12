import { useCallback, useEffect, useState } from 'react';
import { message } from 'antd';
import PayslipTab from '../hr/PayslipTab';
import api from '../../utils/api';

export default function PayrollPaymentsTab({ onPaid }: { onPaid?: () => void }) {
    const [payslips, setPayslips] = useState([]);
    const loadPayslips = useCallback(async () => {
        try {
            const response = await api.get('/hr/payslips/approved');
            setPayslips(response.data);
        } catch {
            message.error('Không tải được phiếu lương đã duyệt.');
        }
    }, []);

    useEffect(() => { void loadPayslips(); }, [loadPayslips]);

    return (
        <PayslipTab paymentOnly employees={[]} payslips={payslips} onRefresh={() => {
            void loadPayslips();
            onPaid?.();
        }} />
    );
}
