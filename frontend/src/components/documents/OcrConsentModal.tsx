import React from 'react';
import { Modal, Typography, Space } from 'antd';
import { FileSearchOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { saveUserOcrConsent } from './documentScanTransformers.ts';
import { brandColors } from '../../theme/brand.ts';

const { Text, Paragraph } = Typography;

export const DEFAULT_OCR_CONSENT_NOTICE =
  'Ảnh hoặc file PDF chứng từ sẽ được gửi tới dịch vụ AI bên thứ ba (Google Gemini) để trích xuất dữ liệu. Vui lòng không tải lên giấy tờ tùy thân (CCCD/CMND, hộ chiếu) hoặc tài liệu nhạy cảm nếu không cần thiết. File hoá đơn điện tử XML luôn được xử lý cục bộ.';

interface OcrConsentModalProps {
  open: boolean;
  consentNotice?: string;
  onConsent: () => void;
  onCancel: () => void;
}

export const OcrConsentModal: React.FC<OcrConsentModalProps> = ({
  open,
  consentNotice,
  onConsent,
  onCancel,
}) => {
  const trimmedNotice = typeof consentNotice === 'string' ? consentNotice.trim() : '';
  const explanationText = trimmedNotice || DEFAULT_OCR_CONSENT_NOTICE;

  const handleOk = () => {
    saveUserOcrConsent();
    onConsent();
  };

  return (
    <Modal
      open={open}
      title={
        <Space>
          <FileSearchOutlined style={{ color: brandColors.navy }} />
          <span>Xác nhận gửi chứng từ qua AI (OCR)</span>
        </Space>
      }
      onOk={handleOk}
      onCancel={onCancel}
      okText="Tôi đồng ý & Tiếp tục"
      cancelText="Hủy"
      okButtonProps={{
        style: { background: brandColors.navy, borderColor: brandColors.navy },
      }}
      destroyOnClose
      centered
      width={480}
    >
      <div style={{ marginTop: 12 }}>
        <Paragraph style={{ fontSize: 13, lineHeight: 1.6, color: '#334155' }}>
          {explanationText}
        </Paragraph>
        <div
          style={{
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: 8,
            padding: '10px 14px',
            marginTop: 12,
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
          }}
        >
          <SafetyCertificateOutlined style={{ color: '#059669', fontSize: 16, marginTop: 2 }} />
          <Text style={{ fontSize: 12, color: '#475569' }}>
            Dữ liệu trích xuất sẽ được điền sẵn vào biểu mẫu để bạn kiểm tra và đối chiếu trước khi lưu chứng từ.
          </Text>
        </div>
      </div>
    </Modal>
  );
};

export default OcrConsentModal;
