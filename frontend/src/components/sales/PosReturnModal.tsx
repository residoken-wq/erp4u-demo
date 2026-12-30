import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, InputNumber, List, Modal, Space, Typography } from 'antd';
import { BarcodeOutlined, PrinterOutlined } from '@ant-design/icons';
import { isAxiosError } from 'axios';
import api from '../../utils/api';
import { formatCurrencyVND } from '../../utils/alertsHelper';
import { generatePosShiftRequestKey } from '../../utils/posShiftHelpers';
import {
  getPosReturnAttempt, readPosReturnDraft, reconcilePosReturnSelection, writePosReturnDraft,
  type PosReturnPending, type PosReturnPreview, type PosReturnRequest, type PosReturnResult,
} from '../../utils/posReturn';

type Confirmation = PosReturnRequest & { request_key: string; confirm_duplicate?: boolean };

async function fetchPending(requestKey?: string) {
  const { data } = await api.get<PosReturnPending[]>('/sales/pos-returns/pending', {
    params: requestKey ? { request_key: requestKey } : undefined,
  });
  return data;
}

const reasons: Record<string, string> = {
  ORDER_NOT_COMPLETED: 'Đơn bán chưa hoàn tất.',
  NO_RETURNABLE_ITEMS: 'Đơn không còn hàng có thể trả.',
  STOCK_REVIEW_REQUIRED: 'Dòng hàng cần kiểm tra nguồn xuất hoặc kho nhận.',
  RETURN_WINDOW_EXPIRED: 'Đơn đã quá thời hạn trả hàng.',
  VAT_INVOICE: 'Đơn có hóa đơn VAT cần xử lý.',
  NO_OPEN_SHIFT: 'Cần mở ca thu ngân trong ngày.',
  INSUFFICIENT_SHIFT_CASH: 'Tiền mặt trong ca không đủ để hoàn.',
  PENDING_TRANSFER: 'Vui lòng yêu cầu kế toán xử lý khoản chuyển khoản chờ xác nhận trước khi trả hàng.',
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
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ data: PosReturnPreview; shiftId: number }>();
  const [result, setResult] = useState<PosReturnResult>();
  const [error, setError] = useState(draft?.request_key ? retryNotice : '');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const attempt = useRef<ReturnType<typeof getPosReturnAttempt> | null>(null);
  const [retry, setRetry] = useState<Confirmation>();
  const [pendingKey, setPendingKey] = useState(draft?.request_key);
  const [checkedKey, setCheckedKey] = useState<string>();
  const [recent, setRecent] = useState<PosReturnPending[]>();
  const [recentError, setRecentError] = useState(false);
  const [reloadRecent, setReloadRecent] = useState(0);
  const [duplicate, setDuplicate] = useState<PosReturnResult>();
  const waiting = !!pendingKey && pendingKey !== checkedKey;
  const items = reconcilePosReturnSelection(order?.items ?? [], quantities);
  const displayed = preview?.data ?? order;
  const canConfirm = !!(shiftId && preview?.shiftId === shiftId && preview.data.eligible && reason.trim());

  useEffect(() => {
    if (draftKey && !result && !pendingKey) writePosReturnDraft(localStorage, draftKey, { receipt, quantities });
  }, [draftKey, receipt, quantities, pendingKey, result]);

  useEffect(() => {
    let active = true;
    setRecentError(false);
    fetchPending().then(data => {
      if (active) setRecent(data);
    }).catch(() => {
      if (active) setRecentError(true);
    });
    return () => { active = false; };
  }, [reloadRecent]);

  useEffect(() => {
    if (!draftKey) return;
    const sync = (event: StorageEvent) => {
      if ((event.key === 'token' || event.key === 'user') && event.newValue === null) {
        onClose();
        return;
      }
      if (event.key !== draftKey) return;
      const current = readPosReturnDraft(localStorage, draftKey);
      if (current?.request_key) {
        setPendingKey(current.request_key);
        setCheckedKey(undefined);
        setError(retryNotice);
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [draftKey, onClose]);

  const close = () => {
    if (draftKey && !pendingKey) writePosReturnDraft(localStorage, draftKey);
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
    setDuplicate(undefined);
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

  const getRecorded = async (key: string) => {
    const data = await fetchPending(key);
    return data.find(row => row.request_key === key && row.recorded)?.result;
  };

  const finish = (key: string, data: PosReturnResult) => {
    if (draftKey) writePosReturnDraft(localStorage, draftKey, undefined, Date.now(), key);
    setRetry(undefined);
    setPendingKey(undefined);
    setResult(data);
    void onRefreshShift();
  };

  const recover = (key: string, current: boolean) => run(async () => {
    try {
      const data = await getRecorded(key);
      if (data) {
        if (current) finish(key, data);
        else setResult(data);
      } else {
        if (current) setCheckedKey(key);
        setError('Chưa thấy phiếu đã ghi nhận. Kiểm tra lại thông tin trước khi xác nhận hoàn tiền.');
      }
    } catch {
      setError(retryNotice);
    }
  });

  const confirm = (confirmDuplicate = false) => run(async () => {
    if (!recent || waiting) return;
    const current = draftKey ? readPosReturnDraft(localStorage, draftKey) : undefined;
    if (current?.request_key && current.request_key !== pendingKey) {
      setPendingKey(current.request_key);
      setCheckedKey(undefined);
      setError(retryNotice);
      return;
    }
    let payload = retry;
    if (!payload) {
      if (!order || !canConfirm || !shiftId || !preview) return;
      const request = {
        order_id: order.order_id, pos_shift_id: shiftId,
        expected_refund_amount: preview.data.refund_amount, reason: reason.trim(), items,
      };
      attempt.current = getPosReturnAttempt(request, attempt.current, () => generatePosShiftRequestKey('pos-return'));
      const sameSelection = current?.receipt === receipt && items.length ===
        Object.values(current.quantities).filter(quantity => quantity > 0).length &&
        items.every(item => current.quantities[item.order_item_id] === item.quantity);
      payload = {
        ...request,
        request_key: (sameSelection ? checkedKey : undefined) ?? attempt.current.request_key,
        ...(confirmDuplicate ? { confirm_duplicate: true } : {}),
      };
    }
    if (draftKey && !writePosReturnDraft(
      localStorage, draftKey, { receipt, quantities, request_key: payload.request_key },
      Date.now(), current?.request_key,
    )) {
      setPendingKey(readPosReturnDraft(localStorage, draftKey)?.request_key);
      setCheckedKey(undefined);
      setError(retryNotice);
      return;
    }
    setPendingKey(payload.request_key);
    setCheckedKey(undefined);
    try {
      const { data } = await api.post<PosReturnResult>('/sales/pos/returns', payload, { timeout: 20000 });
      finish(payload.request_key, data);
    } catch (err) {
      const status = isAxiosError(err) ? err.response?.status : undefined;
      if (!status || status >= 500) {
        setRetry(payload);
        setError(retryNotice);
        return;
      }
      setRetry(undefined);
      setPendingKey(undefined);
      if (draftKey) writePosReturnDraft(localStorage, draftKey, { receipt, quantities }, Date.now(), payload.request_key);
      const detail = isAxiosError(err) ? err.response?.data : undefined;
      if (status === 409 && detail?.message === 'POS_RETURN_DUPLICATE_INTENT' && typeof detail.request_key === 'string') {
        try {
          const result = await getRecorded(detail.request_key);
          if (result) setDuplicate(result);
          else setError(retryNotice);
        } catch {
          setError(retryNotice);
        }
      } else if (status === 400 || status === 409) {
        await refreshSelection(order?.order_code ?? receipt, 'Yêu cầu hoàn chưa được thực hiện. Kiểm tra ca, số lượng và tính lại tiền hoàn.');
      } else {
        setError(errorMessage(err, 'Không thể xác nhận trả hàng.'));
      }
    }
  });

  const resetPreview = () => {
    setPreview(undefined);
    setDuplicate(undefined);
  };
  return (
    <Modal
      title="Trả hàng tại quầy"
      open
      onCancel={() => { if (!running.current) close(); }}
      closable={!busy}
      maskClosable={false}
      keyboard={!busy}
      footer={result ? [
        <Button key="close" onClick={close}>Đóng</Button>,
        <Button key="print" icon={<PrinterOutlined />} type="primary" onClick={() => {
          if (!printReceipt(result)) setError('Hãy cho phép mở cửa sổ in rồi thử lại.');
        }}>In lại biên nhận</Button>,
      ] : [
        <Button key="close" disabled={busy} onClick={close}>Đóng</Button>,
        <Button key="preview" disabled={busy || waiting || !!retry || !shiftId || !items.length} onClick={calculate}>Tính tiền hoàn</Button>,
        <Button key="confirm" type="primary" loading={busy}
          disabled={waiting ? false : !recent || (!retry && !canConfirm)}
          onClick={() => waiting ? recover(pendingKey!, true) : confirm(!!duplicate)}>
          {waiting ? 'Đối soát yêu cầu' : retry ? 'Thử lại xác nhận' : duplicate ? 'Xác nhận hoàn thêm lần nữa' : 'Xác nhận hoàn tiền'}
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
            {recentError && <Alert type="error" message="Không tải được yêu cầu hoàn gần đây."
              action={<Button onClick={() => setReloadRecent(value => value + 1)}>Tải lại</Button>} />}
            {duplicate && <Alert type="warning" showIcon
              message={replayMessage(duplicate)}
              description="Đã có yêu cầu cùng đơn và số lượng. Kiểm tra phiếu trước khi xác nhận hoàn thêm." />}
            {!!recent?.length && <List size="small" header="Phiếu hoàn gần đây" dataSource={recent}
              rowKey="request_key" renderItem={row => <List.Item actions={[
                <Button key="recover" disabled={busy || waiting} onClick={() => recover(row.request_key, false)}>Đối soát</Button>,
              ]}>{row.result?.return_code} · {row.result?.order_code}</List.Item>} />}
            {!shiftId && <Alert type="warning" showIcon message="Vui lòng mở ca thu ngân trong ngày để hoàn tiền." />}
            {draft && !order && !retry && receipt === draft.receipt && (
              <Alert type="info" showIcon message="Đã khôi phục bản nháp. Tra biên nhận để cập nhật số lượng có thể trả." />
            )}
            <Input.Search
              autoFocus prefix={<BarcodeOutlined />} aria-label="Mã đơn hoặc QR POS"
              placeholder="Quét QR hoặc nhập mã đơn POS" maxLength={120}
              value={receipt} disabled={busy || waiting || !!retry} enterButton="Tra biên nhận"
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
                      disabled={busy || waiting || !!retry || line.returnable_quantity <= 0}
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
                  value={reason} disabled={busy || waiting || !!retry} onChange={event => setReason(event.target.value)} />
              </>
            )}
            {displayed && !displayed.eligible && (
              <Alert type="warning" showIcon message="Chưa đủ điều kiện hoàn nhanh"
                description={<>
                  <ul>{displayed.blocking_reasons.map(code => <li key={code}>{reasons[code] ?? code}</li>)}</ul>
                  {!displayed.blocking_reasons.includes('PENDING_TRANSFER') && 'Nếu không thể xử lý tại quầy, mở đơn gốc trong Đơn hàng và chọn Trả hàng.'}
                </>} />
            )}
            {preview?.data.eligible && <Typography.Text strong>Tiền mặt hoàn khách {formatCurrencyVND(preview.data.refund_amount)}</Typography.Text>}
          </>
        )}
      </Space>
    </Modal>
  );
}
