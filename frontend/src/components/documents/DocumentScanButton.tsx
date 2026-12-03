import React, { useEffect, useRef, useState } from 'react';
import { Button, Progress, Modal, Tooltip, message, Typography, theme } from 'antd';
import { ScanOutlined, LoadingOutlined } from '@ant-design/icons';
import { useEntitlements } from '../../hooks/useEntitlements';
import { usePermission } from '../../hooks/usePermission';
import useMobile from '../../hooks/useMobile';
import { PackageKey } from '../../config/packages';
import {
  uploadScanDocument,
  getDocumentOcrConfig,
  DocumentScanResponse,
  DocumentOcrConfig,
} from './documentScanApi';
import {
  validateScanFile,
  resolveDocumentScanState,
  evaluateSelectedScanFile,
  hasUserGivenOcrConsent,
} from './documentScanTransformers';
import OcrConsentModal from './OcrConsentModal';

const { Text } = Typography;

export interface DocumentScanButtonProps {
  kind: 'supplier_quote' | 'delivery_note' | 'expense_invoice' | 'auto';
  moduleCode: 'PURCHASE' | 'INVENTORY' | 'FINANCE';
  onSuccess: (scan: DocumentScanResponse) => void;
  buttonText?: string;
  buttonType?: 'primary' | 'default' | 'dashed';
  icon?: React.ReactNode;
  style?: React.CSSProperties;
}

export const DocumentScanButton: React.FC<DocumentScanButtonProps> = ({
  kind,
  moduleCode,
  onSuccess,
  buttonText = 'Đọc từ chứng từ',
  buttonType = 'default',
  icon = <ScanOutlined />,
  style,
}) => {
  const { token } = theme.useToken();
  const { isEnabled } = useEntitlements();
  const perms = usePermission(moduleCode);
  const isMobile = useMobile();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploading, setUploading] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [ocrConfig, setOcrConfig] = useState<DocumentOcrConfig | null>(null);
  const [configLoading, setConfigLoading] = useState<boolean>(true);
  const [consentModalOpen, setConsentModalOpen] = useState<boolean>(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  const canRender = isEnabled(PackageKey.AI) && perms.canCreate;

  useEffect(() => {
    if (!canRender) {
      setConfigLoading(false);
      return;
    }
    let active = true;
    setConfigLoading(true);
    getDocumentOcrConfig()
      .then((cfg) => {
        if (active) setOcrConfig(cfg);
      })
      .catch(() => {
        if (active) setOcrConfig({ enabled: false, xml_local_enabled: false, available: false });
      })
      .finally(() => {
        if (active) setConfigLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canRender]);

  // Chỉ hiện khi gói AI bật, user có quyền create module đó và backend có gói AI (không 404)
  const scanState = resolveDocumentScanState(ocrConfig, {
    loading: configLoading,
    isMobile,
  });

  if (!canRender || !scanState.visible) {
    return null;
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset input so same file can be picked again if needed
    e.target.value = '';

    await processFile(file);
  };

  const uploadValidatedFile = async (file: File) => {
    setUploading(true);
    setProgress(0);

    try {
      const scanResult = await uploadScanDocument(file, kind, (percent) => {
        setProgress(percent);
      });

      message.success('Đọc và trích xuất chứng từ thành công!');
      onSuccess(scanResult);
    } catch (err: any) {
      message.error(err.message || 'Lỗi khi tải lên và đọc chứng từ');
    } finally {
      setUploading(false);
      setProgress(0);
    }
  };

  const processFile = async (file: File) => {
    // 1. Kiểm tra kích thước và loại file client-side (≤ 10 MB, ảnh/PDF/XML)
    const validation = validateScanFile(file);
    if (!validation.valid) {
      message.error(validation.error);
      return;
    }

    // 2. Kiểm tra cờ OCR của tenant và xác nhận đồng ý trước khi gửi ảnh/PDF
    const decision = evaluateSelectedScanFile(file, ocrConfig, hasUserGivenOcrConsent());
    if (decision.action === 'block') {
      message.warning(decision.message || 'Tính năng đọc ảnh/PDF bằng AI (OCR) đang tắt.');
      return;
    }
    if (decision.action === 'require_consent') {
      setPendingFile(file);
      setConsentModalOpen(true);
      return;
    }

    await uploadValidatedFile(file);
  };

  const buttonNode = (
    <Button
      type={buttonType}
      icon={uploading ? <LoadingOutlined /> : icon}
      loading={uploading}
      disabled={scanState.disabled || uploading}
      onClick={() => fileInputRef.current?.click()}
      style={{
        borderRadius: 8,
        borderColor: scanState.disabled ? undefined : token.colorPrimary,
        color: scanState.disabled || buttonType === 'primary' ? undefined : token.colorPrimary,
        ...style,
      }}
    >
      {uploading ? `Đang đọc (${progress}%)` : buttonText}
    </Button>
  );

  return (
    <>
      <input
        type="file"
        ref={fileInputRef}
        style={{ display: 'none' }}
        accept={scanState.accept}
        capture={scanState.capture}
        onChange={handleFileChange}
      />

      {!scanState.ocrEnabled ? (
        <Tooltip title={scanState.tooltip}>
          <span style={{ display: 'inline-block' }}>{buttonNode}</span>
        </Tooltip>
      ) : (
        buttonNode
      )}

      <OcrConsentModal
        open={consentModalOpen}
        consentNotice={scanState.consentNotice}
        onConsent={() => {
          setConsentModalOpen(false);
          const fileToUpload = pendingFile;
          setPendingFile(null);
          if (fileToUpload) {
            uploadValidatedFile(fileToUpload);
          }
        }}
        onCancel={() => {
          setConsentModalOpen(false);
          setPendingFile(null);
        }}
      />

      {/* Uploading progress modal */}
      <Modal
        open={uploading}
        title="Đang phân tích chứng từ bằng AI"
        footer={null}
        closable={false}
        centered
        width={400}
      >
        <div style={{ textAlign: 'center', padding: '20px 0' }}>
          <Progress type="circle" percent={progress} size={80} status={progress === 100 ? 'normal' : 'active'} />
          <div style={{ marginTop: 16 }}>
            <Text type="secondary">
              Đang tải file lên và trích xuất dữ liệu tự động...
            </Text>
          </div>
        </div>
      </Modal>
    </>
  );
};

export default DocumentScanButton;
