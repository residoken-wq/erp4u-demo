import React, { useRef, useState } from 'react';
import { Button, DatePicker, Modal, message } from 'antd';
import api from '../../utils/api';
import { vnCalendarDay } from '../../utils/dateUtils';

interface Props {
  record: { id: number; code: string; refund_amount?: string | number | null };
  canViewCost: boolean;
  onSuccess: () => void;
  small?: boolean;
}

const label = 'Chuyển sang cấn trừ công nợ';

export default function PurchaseReturnDebtOffsetButton({
  record, canViewCost, onSuccess, small,
}: Props) {
  const [date, setDate] = useState<ReturnType<typeof vnCalendarDay> | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);

  const convert = async () => {
    if (!date || pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      await api.post(`/inventory/purchase-returns/${record.id}/convert-to-debt-offset`, {
        date: date.format('YYYY-MM-DD'),
      });
    } catch (error: any) {
      const reason = error?.response?.data?.message;
      message.error(Array.isArray(reason) ? reason.join(', ') : reason || 'Không thể chuyển sang cấn trừ công nợ');
      return;
    } finally {
      pending.current = false;
      setSaving(false);
    }
    setDate(null);
    message.success(`Đã chuyển phiếu ${record.code} sang cấn trừ công nợ`);
    onSuccess();
  };

  return (
    <>
      <Button size={small ? 'small' : 'middle'} onClick={() => setDate(vnCalendarDay())}>
        {label}
      </Button>
      {date && (
        <Modal
          open
          title={label}
          okText="Xác nhận chuyển"
          cancelText="Hủy"
          confirmLoading={saving}
          cancelButtonProps={{ disabled: saving }}
          onCancel={() => { if (!pending.current) setDate(null); }}
          onOk={convert}
        >
          <p>Phiếu thu hoàn tiền nháp của phiếu trả hàng <strong>{record.code}</strong> sẽ bị hủy.</p>
          <p>
            Số tiền hoàn
            {canViewCost && Number(record.refund_amount) > 0 && (
              <strong> {Number(record.refund_amount).toLocaleString('vi-VN')} ₫</strong>
            )} sẽ được dùng để giảm công nợ hoặc ghi có cho nhà cung cấp.
            Bạn không thể tự chuyển ngược lại sang hoàn tiền.
          </p>
          <label>
            Ngày hạch toán{' '}
            <DatePicker
              value={date}
              format="DD/MM/YYYY"
              allowClear={false}
              disabled={saving}
              onChange={value => { if (value) setDate(value); }}
            />
          </label>
        </Modal>
      )}
    </>
  );
}
