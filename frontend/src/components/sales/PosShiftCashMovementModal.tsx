import React, { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, Modal, Radio, Typography, message } from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import {
  PosShiftRecord,
  PosShiftSummary,
  generatePosShiftRequestKey,
} from '../../utils/posShiftHelpers';

const { Text } = Typography;

interface Props {
  open: boolean;
  shift: PosShiftRecord | null;
  canCreate?: boolean;
  onClose: () => void;
  onSuccess: (summary: PosShiftSummary) => void;
}

const PosShiftCashMovementModal: React.FC<Props> = ({
  open,
  shift,
  canCreate = true,
  onClose,
  onSuccess,
}) => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [requestKey, setRequestKey] = useState<string>('');

  useEffect(() => {
    if (!open) {
      setErrorMsg(null);
      setRequestKey('');
      return;
    }
    setRequestKey(generatePosShiftRequestKey('cash-mov'));
    form.setFieldsValue({
      type: 'CASH_IN',
      amount: undefined,
      reason: '',
    });
  }, [open, shift?.id]);

  const handleSubmit = async () => {
    if (!shift) return;
    if (!canCreate) {
      message.error('Bạn không có quyền nộp/rút tiền giữa ca (POS_SHIFT:create)');
      return;
    }
    try {
      const values = await form.validateFields();
      const key = requestKey || generatePosShiftRequestKey('cash-mov');
      if (!requestKey) setRequestKey(key);

      setSubmitting(true);
      setErrorMsg(null);
      const res = await api.post(`/sales/pos/shifts/${shift.id}/cash-movements`, {
        type: values.type,
        amount: Number(values.amount),
        reason: String(values.reason || '').trim(),
        request_key: key,
      });

      const label = values.type === 'CASH_IN' ? 'Nộp tiền vào quầy' : 'Rút tiền khỏi quầy';
      message.success(`${label} thành công`);
      if (res.data?.summary) {
        onSuccess(res.data.summary);
      }
      onClose();
    } catch (err: any) {
      if (err?.errorFields) return;
      const msg = err?.response?.data?.message || err?.message || 'Không thể ghi nhận nộp/rút tiền';
      setErrorMsg(Array.isArray(msg) ? msg.join(', ') : String(msg));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={
        <span>
          <SwapOutlined style={{ marginRight: 8 }} />
          Nộp / Rút tiền giữa ca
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
          disabled={!canCreate || !shift || shift.status !== 'OPEN'}
          onClick={handleSubmit}
        >
          Xác nhận
        </Button>,
      ]}
      destroyOnClose
    >
      {shift && (
        <div style={{ marginBottom: 12 }}>
          <Text type="secondary">
            Ca: <Text strong>{shift.shift_code}</Text> • Quầy <Text strong>{shift.register_code}</Text>
          </Text>
        </div>
      )}
      {!canCreate && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Bạn chưa có quyền thực hiện nộp/rút tiền giữa ca (POS_SHIFT:create)"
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
          name="type"
          label="Loại giao dịch"
          rules={[{ required: true, message: 'Vui lòng chọn loại giao dịch' }]}
        >
          <Radio.Group optionType="button" buttonStyle="solid">
            <Radio.Button value="CASH_IN">Nộp tiền vào quầy</Radio.Button>
            <Radio.Button value="CASH_OUT">Rút tiền khỏi quầy</Radio.Button>
          </Radio.Group>
        </Form.Item>

        <Form.Item
          name="amount"
          label="Số tiền (VNĐ)"
          rules={[
            { required: true, message: 'Vui lòng nhập số tiền' },
            {
              validator: (_, value) =>
                value !== undefined && value !== null && Number(value) > 0
                  ? Promise.resolve()
                  : Promise.reject(new Error('Số tiền phải lớn hơn 0')),
            },
          ]}
        >
          <InputNumber
            style={{ width: '100%' }}
            min={1}
            precision={0}
            placeholder="Nhập số tiền..."
            formatter={(value) => (value !== undefined && value !== null && `${value}` !== '' ? `${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : '')}
            parser={(value) => Number((value || '').replace(/[^\d]/g, '')) as any}
            addonAfter="₫"
          />
        </Form.Item>

        <Form.Item
          name="reason"
          label="Lý do nộp / rút"
          rules={[
            { required: true, message: 'Vui lòng nhập lý do nộp/rút tiền' },
            {
              validator: (_, value) =>
                String(value || '').trim().length > 0
                  ? Promise.resolve()
                  : Promise.reject(new Error('Vui lòng nhập lý do nộp/rút tiền')),
            },
            { max: 1000, message: 'Lý do tối đa 1000 ký tự' },
          ]}
        >
          <Input.TextArea
            rows={3}
            maxLength={1000}
            placeholder="VD: Tiếp quỹ tiền lẻ đầu buổi / Nộp bớt tiền mặt về két chính..."
          />
        </Form.Item>
      </Form>
    </Modal>
  );
};

export default PosShiftCashMovementModal;
