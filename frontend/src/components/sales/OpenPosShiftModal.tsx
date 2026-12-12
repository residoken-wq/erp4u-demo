import React, { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, Modal, message } from 'antd';
import { ShopOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import CashAccountSelect from '../finance/CashAccountSelect';
import { CashAccountOption, pickDefaultCashAccountId } from '../../utils/cashAccountHelpers';
import { PosShiftSummary } from '../../utils/posShiftHelpers';

interface Props {
  open: boolean;
  cashAccounts: CashAccountOption[];
  canCreate?: boolean;
  onClose: () => void;
  onSuccess: (summary: PosShiftSummary) => void;
}

const OpenPosShiftModal: React.FC<Props> = ({
  open,
  cashAccounts,
  canCreate = true,
  onClose,
  onSuccess,
}) => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cashOnlyAccounts = cashAccounts.filter(
    (a) => a.is_active !== false && !a.is_system && a.type === 'CASH',
  );

  useEffect(() => {
    if (!open) {
      setErrorMsg(null);
      return;
    }
    const defaultCashId = pickDefaultCashAccountId(cashOnlyAccounts, undefined, 'CASH');
    form.setFieldsValue({
      register_code: 'QUAY-01',
      cash_account_id: defaultCashId,
      opening_cash: 0,
      opening_note: '',
    });
  }, [open, cashAccounts]);

  const handleSubmit = async () => {
    if (!canCreate) {
      message.error('Bạn không có quyền mở ca thu ngân (POS_SHIFT:create)');
      return;
    }
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      setErrorMsg(null);
      const res = await api.post('/sales/pos/shifts/open', {
        register_code: String(values.register_code || 'QUAY-01').trim() || 'QUAY-01',
        cash_account_id: values.cash_account_id || undefined,
        opening_cash: Number(values.opening_cash ?? 0),
        opening_note: values.opening_note ? String(values.opening_note).trim() : undefined,
      });
      message.success('Mở ca thu ngân thành công');
      onSuccess(res.data);
      onClose();
    } catch (err: any) {
      if (err?.errorFields) return;
      const msg = err?.response?.data?.message || err?.message || 'Không thể mở ca thu ngân';
      setErrorMsg(Array.isArray(msg) ? msg.join(', ') : String(msg));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={
        <span>
          <ShopOutlined style={{ marginRight: 8 }} />
          Mở ca thu ngân POS
        </span>
      }
      open={open}
      onCancel={() => !submitting && onClose()}
      footer={[
        <Button key="cancel" disabled={submitting} onClick={onClose}>
          Hủy
        </Button>,
        <Button
          key="submit"
          type="primary"
          loading={submitting}
          disabled={!canCreate}
          onClick={handleSubmit}
        >
          Xác nhận mở ca
        </Button>,
      ]}
      destroyOnClose
    >
      {!canCreate && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Bạn chưa có quyền mở ca thu ngân (POS_SHIFT:create)"
        />
      )}
      {errorMsg && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={errorMsg}
        />
      )}
      <Form form={form} layout="vertical" disabled={submitting || !canCreate}>
        <Form.Item
          name="register_code"
          label="Quầy thu ngân"
          rules={[
            { required: true, message: 'Vui lòng nhập mã quầy' },
            { max: 50, message: 'Mã quầy tối đa 50 ký tự' },
          ]}
        >
          <Input placeholder="VD: QUAY-01" maxLength={50} />
        </Form.Item>

        <Form.Item
          name="cash_account_id"
          label="Quỹ tiền mặt"
          rules={[{ required: true, message: 'Vui lòng chọn quỹ tiền mặt' }]}
        >
          <CashAccountSelect
            accounts={cashOnlyAccounts}
            channel="CASH"
            autoSelectDefault
            placeholder="Chọn quỹ tiền mặt..."
          />
        </Form.Item>

        <Form.Item
          name="opening_cash"
          label="Tiền mặt đầu ca (VNĐ)"
          rules={[
            { required: true, message: 'Vui lòng nhập tiền đầu ca' },
            {
              validator: (_, value) =>
                value === undefined || value === null || Number(value) >= 0
                  ? Promise.resolve()
                  : Promise.reject(new Error('Tiền đầu ca phải lớn hơn hoặc bằng 0')),
            },
          ]}
        >
          <InputNumber
            style={{ width: '100%' }}
            min={0}
            precision={0}
            formatter={(value) => `${value ?? 0}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
            parser={(value) => Number((value || '0').replace(/[^\d]/g, '')) as any}
            addonAfter="₫"
          />
        </Form.Item>

        <Form.Item
          name="opening_note"
          label="Ghi chú mở ca"
          rules={[{ max: 1000, message: 'Ghi chú tối đa 1000 ký tự' }]}
        >
          <Input.TextArea rows={2} maxLength={1000} placeholder="Ghi chú bàn giao đầu ca (tuỳ chọn)..." />
        </Form.Item>
      </Form>
    </Modal>
  );
};

export default OpenPosShiftModal;
