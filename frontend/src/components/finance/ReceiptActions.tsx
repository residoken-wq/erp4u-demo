import { useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Radio, Space, message } from 'antd';
import api from '../../utils/api';
import useMobile from '../../hooks/useMobile';
import CashAccountSelect, { type AccountState } from './CashAccountSelect';
import type { CashAccountOption } from '../../utils/cashAccountHelpers';
import { isMissingRequiredBankAccount, MISSING_BANK_ACCOUNT_MESSAGE, resolveApprovalAccountState } from '../../utils/orderPayment';

export default function ReceiptActions({ row, accounts, accountState, onSuccess }: {
    row: {
        id: number;
        amount: number;
        cash_account_id?: number;
        payment_method?: string | null;
        pos_shift_id?: number | string | null;
        cash_account?: { id?: number; type?: string | null; is_system?: boolean } | null;
    };
    accounts: CashAccountOption[];
    accountState?: AccountState;
    onSuccess: () => void;
}) {
    const [action, setAction] = useState<'approve' | 'return'>();
    const [reason, setReason] = useState('');
    const [account, setAccount] = useState<number>();
    const [overpaidExcess, setOverpaidExcess] = useState<number>();
    const [overpaidChoice, setOverpaidChoice] = useState<'CREDIT' | 'RETURN'>();
    const [busy, setBusy] = useState(false);
    const lock = useRef(false);
    const approve = action === 'approve';
    const isReturnStep = !approve || overpaidChoice === 'RETURN';
    const approvalAccountState = useMemo(
        () => resolveApprovalAccountState(row, accounts),
        [row, accounts],
    );
    const missingBankAccount = isMissingRequiredBankAccount(approvalAccountState);

    const closeModal = () => {
        if (busy) return;
        setAction(undefined);
        setOverpaidExcess(undefined);
        setOverpaidChoice(undefined);
    };

    const submit = async () => {
        if (!action || lock.current) return;
        if (approve && !isReturnStep && missingBankAccount) return;
        if (approve && overpaidExcess != null) {
            if (!overpaidChoice) return message.warning('Chọn cách xử lý phần tiền vượt');
            if (overpaidChoice === 'CREDIT' && !account) return message.warning('Chọn tài khoản nhận tiền');
            if (overpaidChoice === 'RETURN' && !reason.trim()) return message.warning('Nhập lý do trả lại');
        } else {
            if (approve && !account) return message.warning('Chọn tài khoản nhận tiền');
            if (!approve && !reason.trim()) return message.warning('Nhập lý do trả lại');
        }
        lock.current = true;
        setBusy(true);
        try {
            const doReturn = !approve || overpaidChoice === 'RETURN';
            const result = doReturn
                ? await api.put(`/finance/transactions/${row.id}/return`, { reason: reason.trim() })
                : await api.put(`/finance/transactions/${row.id}/approve`, {
                    cash_account_id: account,
                    ...(overpaidChoice === 'CREDIT' ? { overpayment_to_credit: true } : {}),
                });
            if (result.data?.success === false) return message.error(result.data.message);
            message.success(
                doReturn
                    ? 'Đã trả lại cho kinh doanh'
                    : overpaidChoice === 'CREDIT'
                        ? 'Đã ghi nhận khoản thu và tạo Credit cho khách hàng'
                        : 'Đã ghi nhận khoản thu',
            );
            setAction(undefined);
            setOverpaidExcess(undefined);
            setOverpaidChoice(undefined);
            onSuccess();
        } catch (error: any) {
            const errData = error?.response?.data;
            if (approve && errData?.code === 'RECEIPT_OVERPAID' && Number(errData.excess) > 0) {
                setOverpaidExcess(Number(errData.excess));
                setOverpaidChoice(undefined);
                setReason('');
                return;
            }
            message.error(errData?.message || 'Không thể xử lý khoản thu');
        } finally {
            lock.current = false;
            setBusy(false);
        }
    };
    const isMobile = useMobile();
    return <Space wrap size={isMobile ? 10 : 8}>
        <Button size="small" style={isMobile ? { minHeight: 36 } : undefined} type="primary" onClick={() => { setAccount(approvalAccountState.initialAccountId); setOverpaidExcess(undefined); setOverpaidChoice(undefined); setAction('approve'); }}>Đã nhận tiền</Button>
        <Button size="small" style={isMobile ? { minHeight: 36 } : undefined} danger onClick={() => { setReason(''); setOverpaidExcess(undefined); setOverpaidChoice(undefined); setAction('return'); }}>Chưa nhận được tiền</Button>
        <Modal open={!!action} title={approve ? 'Đã nhận tiền' : 'Chưa nhận được tiền'}
            okText={isReturnStep ? 'Trả lại' : 'Xác nhận'} cancelText="Hủy" confirmLoading={busy}
            okButtonProps={{ disabled: approve && !isReturnStep && missingBankAccount }}
            onCancel={closeModal} onOk={submit}>
            <p>Phiếu #{row.id} · {Number(row.amount).toLocaleString('vi-VN')} đ</p>
            {approve ? (
                <Space direction="vertical" style={{ width: '100%' }} size={12}>
                    {missingBankAccount && !accountState?.error && !accountState?.loading && (
                        <Alert type="warning" showIcon message={MISSING_BANK_ACCOUNT_MESSAGE} />
                    )}
                    <CashAccountSelect
                        accounts={approvalAccountState.accounts}
                        accountState={accountState}
                        value={account}
                        onChange={setAccount}
                        autoSelectDefault={false}
                        disabled={missingBankAccount}
                    />
                    {overpaidExcess != null && (
                        <>
                            <Alert
                                type="warning"
                                showIcon
                                message={`Số tiền thu vượt phần còn phải thu: ${Number(overpaidExcess).toLocaleString('vi-VN')} đ`}
                            />
                            <Radio.Group value={overpaidChoice} onChange={e => setOverpaidChoice(e.target.value)}>
                                <Space direction="vertical">
                                    <Radio value="CREDIT">Ghi phần dư thành Credit của khách</Radio>
                                    <Radio value="RETURN">Trả lại để sửa số tiền</Radio>
                                </Space>
                            </Radio.Group>
                            {overpaidChoice === 'RETURN' && (
                                <Input.TextArea value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do trả lại (bắt buộc)" />
                            )}
                        </>
                    )}
                </Space>
            ) : (
                <Input.TextArea value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do trả lại (bắt buộc)" />
            )}
        </Modal>
    </Space>;
}
