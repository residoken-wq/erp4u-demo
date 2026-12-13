import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, InputNumber, List, Modal, Space, Typography } from 'antd';
import { BarcodeOutlined, PrinterOutlined } from '@ant-design/icons';
import { isAxiosError } from 'axios';
import api from '../../utils/api';
import { formatCurrencyVND } from '../../utils/alertsHelper';
import { generatePosShiftRequestKey } from '../../utils/posShiftHelpers';
import {
  getPosReturnAttempt, readPosReturnDraft, reconcilePosReturnSelection, writePosReturnDraft,
  type PosReturnPreview, type PosReturnRequest, type PosReturnResult,
} from '../../utils/posReturn';

const reasons: Record<string, string> = {
  ORDER_NOT_COMPLETED: 'Đơn bán chưa hoàn tất.',
  NO_RETURNABLE_ITEMS: 'Đơn không còn hàng có thể trả.',
  STOCK_REVIEW_REQUIRED: 'Dòng hàng cần kiểm tra nguồn xuất hoặc kho nhận.',
  RETURN_WINDOW_EXPIRED: 'Đơn đã quá thời hạn trả hàng.',
  VAT_INVOICE: 'Đơn có hóa đơn VAT cần xử lý.',
  NO_OPEN_SHIFT: 'Cần mở ca thu ngân trong ngày.',
  INSUFFICIENT_SHIFT_CASH: 'Tiền mặt trong ca không đủ để hoàn.',
  INELIGIBLE_CASH_RECEIPT: 'Khoản thu tiền mặt của đơn không đủ điều kiện hoàn.',
  NO_REFUND_AMOUNT: 'Số tiền hoàn phải lớn hơn 0.',
  ACCOUNTING_PERIOD_CLOSED: 'Kỳ kế toán đã khóa.',
};

const retryNotice = 'Chưa nhận được kết quả. Thử lại yêu cầu này trước khi chi tiền.';

function errorMessage(error: unknown, fallback: string) {
  const detail = isAxiosError(error) ? error.response?.data?.message : undefined;
  return typeof detail === 'string' && /\s/.test(detail) ? detail : fallback;
}

function replayMessage(result: PosReturnResult) {
  return `Phiếu đã được ghi trước đó (${result.return_code}, ${formatCurrencyVND(result.refund_amount)}) — đối chiếu tiền đã giao trước khi chi`;
}

function printReceipt(result: PosReturnResult) {
  const receipt = window.open('', '_blank', 'popup,width=420,height=450');
  if (!receipt) return false;
  receipt.opener = null;
  receipt.document.title = result.return_code;
  receipt.document.body.style.fontFamily = 'sans-serif';
  const heading = receipt.document.createElement('h2');
  heading.textContent = 'Biên nhận trả hàng tại quầy';
  receipt.document.body.append(heading);
  for (const line of [
    `Phiếu trả hàng: ${result.return_code}`,
    `Đơn POS: ${result.order_code}`,
    result.replayed ? replayMessage(result) : `Tiền mặt đã hoàn: ${formatCurrencyVND(result.refund_amount)}`,
  ]) {
    const row = receipt.document.createElement('p');
    row.textContent = line;
    receipt.document.body.append(row);
  }
  receipt.focus();
  receipt.print();
  return true;
}

interface Props {
  shiftId?: number;
  draftKey?: string;
  onClose: () => void;
  onRefreshShift: () => Promise<unknown>;
}

export default function PosReturnModal({ shiftId, draftKey, onClose, onRefreshShift }: Props) {
  const [draft] = useState(() => draftKey ? readPosReturnDraft(localStorage, draftKey) : undefined);
  const [receipt, setReceipt] = useState(draft?.receipt ?? '');
  const [order, setOrder] = useState<PosReturnPreview>();
  const [quantities, setQuantities] = useState<Record<number, number>>(draft?.quantities ?? {});
  const [reason, setReason] = useState(draft?.reason ?? '');
  const [preview, setPreview] = useState<{ data: PosReturnPreview; shiftId: number }>();
  const [result, setResult] = useState<PosReturnResult>();
  const [error, setError] = useState(draft?.retry ? retryNotice : '');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const attempt = useRef<ReturnType<typeof getPosReturnAttempt> | null>(null);
  const [retry, setRetry] = useState<(PosReturnRequest & { request_key: string }) | undefined>(draft?.retry);
  const items = reconcilePosReturnSelection(order?.items ?? [], quantities);
  const displayed = preview?.data ?? order;
  const canConfirm = !!(shiftId && preview?.shiftId === shiftId && preview.data.eligible && reason.trim());

  useEffect(() => {
    if (draftKey && !result) writePosReturnDraft(localStorage, draftKey, { receipt, quantities, reason, retry });
  }, [draftKey, receipt, quantities, reason, retry, result]);

  const close = () => {
    if (draftKey) writePosReturnDraft(localStorage, draftKey);
    onClose();
  };

  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const lookup = async (code: string) => {
    const { data } = await api.get<PosReturnPreview>('/sales/pos/returns/lookup', {
      params: { receipt: code },
    });
    setOrder(data);
    const selection = reconcilePosReturnSelection(data.items, quantities);
    setQuantities(Object.fromEntries(selection.map(item => [item.order_item_id, item.quantity])));
  };

  const findReceipt = () => run(async () => {
    if (!receipt.trim()) return;
    setOrder(undefined);
    setPreview(undefined);
    try {
      await lookup(receipt.trim());
    } catch (err) {
      setError(errorMessage(err, 'Không tra được biên nhận POS.'));
    }
  });

  const refreshSelection = async (code: string, notice: string) => {
    setPreview(undefined);
    const [, refreshed] = await Promise.allSettled([onRefreshShift(), lookup(code)]);
    setError(refreshed.status === 'fulfilled' ? notice : `${notice} Tra lại biên nhận để cập nhật số lượng.`);
  };

  const calculate = () => run(async () => {
    if (!order || !shiftId || !items.length) return;
    setPreview(undefined);
    try {
      const { data } = await api.post<PosReturnPreview>('/sales/pos/returns/preview', {
        receipt: order.order_code, items,
      });
      setPreview({ data, shiftId });
    } catch (err) {
      await refreshSelection(order.order_code, errorMessage(err, 'Không tính được tiền hoàn. Vui lòng kiểm tra lại.'));
    }
  });

  const confirm = () => run(async () => {
    let payload = retry;
    if (!payload) {
      if (!order || !canConfirm || !shiftId || !preview) return;
      const request = {
        order_id: order.order_id, pos_shift_id: shiftId,
        expected_refund_amount: preview.data.refund_amount, reason: reason.trim(), items,
      };
      attempt.current = getPosReturnAttempt(request, attempt.current, () => generatePosShiftRequestKey('pos-return'));
      payload = { ...request, request_key: attempt.current.request_key };
    }
    if (draftKey) writePosReturnDraft(localStorage, draftKey, { receipt, quantities, reason, retry: payload });
    try {
      const { data } = await api.post<PosReturnResult>('/sales/pos/returns', payload, { timeout: 20000 });
      if (draftKey) writePosReturnDraft(localStorage, draftKey);
      setRetry(undefined);
      setResult(data);
      void onRefreshShift();
    } catch (err) {
      const status = isAxiosError(err) ? err.response?.status : undefined;
      if (status === 400 || status === 409) {
        setRetry(undefined);
        if (draftKey) writePosReturnDraft(localStorage, draftKey, { receipt, quantities, reason });
        await refreshSelection(order?.order_code ?? receipt, 'Yêu cầu hoàn chưa được thực hiện. Kiểm tra ca, số lượng và tính lại tiền hoàn.');
      } else if (!status || status >= 500) {
        setRetry(payload);
        setError(retryNotice);
      } else {
        setRetry(undefined);
        if (draftKey) writePosReturnDraft(localStorage, draftKey, { receipt, quantities, reason });
        setError(errorMessage(err, 'Không thể xác nhận trả hàng.'));
      }
    }
  });

  const resetPreview = () => setPreview(undefined);
  return (
    <Modal
      title="Trả hàng tại quầy"
      open
      onCancel={() => { if (!running.current && !retry) close(); }}
      closable={!busy && !retry}
      maskClosable={false}
      keyboard={!busy && !retry}
      footer={result ? [
        <Button key="close" onClick={close}>Đóng</Button>,
        <Button key="print" icon={<PrinterOutlined />} type="primary" onClick={() => {
          if (!printReceipt(result)) setError('Hãy cho phép mở cửa sổ in rồi thử lại.');
        }}>In lại biên nhận</Button>,
      ] : [
        <Button key="close" disabled={busy || !!retry} onClick={close}>Đóng</Button>,
        <Button key="preview" disabled={busy || !!retry || !shiftId || !items.length} onClick={calculate}>Tính tiền hoàn</Button>,
        <Button key="confirm" type="primary" loading={busy} disabled={!retry && !canConfirm} onClick={confirm}>
          {retry ? 'Thử lại xác nhận' : 'Xác nhận hoàn tiền'}
        </Button>,
      ]}
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        {error && <Alert type="error" showIcon message={error} />}
        {result ? (
          <Alert type={result.replayed ? 'warning' : 'success'} showIcon
            message={result.replayed ? replayMessage(result) : `Đã hoàn ${formatCurrencyVND(result.refund_amount)}`}
            description={`Phiếu ${result.return_code} · Đơn ${result.order_code}`} />
        ) : (
          <>
            {!shiftId && <Alert type="warning" showIcon message="Vui lòng mở ca thu ngân trong ngày để hoàn tiền." />}
            {draft && !order && !retry && receipt === draft.receipt && (
              <Alert type="info" showIcon message="Đã khôi phục bản nháp. Tra biên nhận để cập nhật số lượng có thể trả." />
            )}
            <Input.Search
              autoFocus prefix={<BarcodeOutlined />} aria-label="Mã đơn hoặc QR POS"
              placeholder="Quét QR hoặc nhập mã đơn POS" maxLength={120}
              value={receipt} disabled={busy || !!retry} enterButton="Tra biên nhận"
              onChange={event => {
                setReceipt(event.target.value);
                setOrder(undefined);
                setQuantities({});
                setReason('');
                resetPreview();
              }}
              onSearch={findReceipt}
            />
            {order && (
              <>
                <Typography.Text strong>Đơn {order.order_code}</Typography.Text>
                <List size="small" dataSource={order.items} rowKey="order_item_id" renderItem={line => (
                  <List.Item actions={[
                    <InputNumber key="quantity" aria-label={`Số lượng trả ${line.sku}`}
                      min={0} max={line.returnable_quantity} precision={2} step={1}
                      disabled={busy || !!retry || line.returnable_quantity <= 0}
                      value={quantities[line.order_item_id] ?? 0}
                      onChange={value => {
                        setQuantities(previous => ({ ...previous, [line.order_item_id]: value ?? 0 }));
                        resetPreview();
                      }} />,
                  ]}>
                    <List.Item.Meta title={line.sku} description={`Còn trả ${line.returnable_quantity}`} />
                  </List.Item>
                )} />
                <Input.TextArea aria-label="Lý do trả hàng" placeholder="Lý do trả hàng" maxLength={1000}
                  value={reason} disabled={busy || !!retry} onChange={event => setReason(event.target.value)} />
              </>
            )}
            {displayed && !displayed.eligible && (
              <Alert type="warning" showIcon message="Chưa đủ điều kiện hoàn nhanh"
                description={<>
                  <ul>{displayed.blocking_reasons.map(code => <li key={code}>{reasons[code] ?? code}</li>)}</ul>
                  Nếu không thể xử lý tại quầy, mở đơn gốc trong Đơn Hàng (SO) và chọn Trả hàng theo quy trình B2B.
                </>} />
            )}
            {preview && <Typography.Text strong>Tiền mặt hoàn khách {formatCurrencyVND(preview.data.refund_amount)}</Typography.Text>}
          </>
        )}
      </Space>
    </Modal>
  );
}
