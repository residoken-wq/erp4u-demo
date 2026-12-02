import React, { useState, useEffect } from 'react';
import {
  Card,
  Form,
  Switch,
  Radio,
  Button,
  Typography,
  message,
  Space,
  Alert,
  Modal,
  Tag,
  Divider,
} from 'antd';
import {
  AudioOutlined,
  FileSearchOutlined,
  SaveOutlined,
  ReloadOutlined,
  ExclamationCircleOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { brandColors } from '../../theme/brand.ts';
import {
  getAiAdminSettings,
  updateAiAdminSettings,
  AiAdminSettings,
} from '../copilot/voice/voiceApi.ts';
import {
  VoiceProvider,
  canAccessAiAdminSettings,
} from '../copilot/voice/voiceStateMachine.ts';
import { usePermission } from '../../hooks/usePermission';
import { useEntitlements } from '../../hooks/useEntitlements';
import { PackageKey } from '../../config/packages';

const { Text, Paragraph } = Typography;

interface AiVoiceAdminSettingsTabProps {
  prefetchedSettings?: AiAdminSettings | null;
}

export const AiVoiceAdminSettingsTab: React.FC<AiVoiceAdminSettingsTabProps> = ({
  prefetchedSettings,
}) => {
  const canUpdateSystem = usePermission('SYSTEM', 'update');
  const { isEnabled } = useEntitlements();
  const isAiPackageEnabled = isEnabled(PackageKey.AI);

  const [available, setAvailable] = useState<boolean>(
    prefetchedSettings ? prefetchedSettings.available : true,
  );
  const [ocrEnabled, setOcrEnabled] = useState<boolean>(
    prefetchedSettings?.ocrEnabled === true,
  );
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(
    prefetchedSettings?.voiceEnabled === true,
  );
  const [provider, setProvider] = useState<VoiceProvider>(
    prefetchedSettings?.voiceProvider === 'browser' ? 'browser' : 'gemini',
  );
  const [ocrConsentNotice, setOcrConsentNotice] = useState<string | undefined>(
    prefetchedSettings?.ocrConsentNotice,
  );
  const [voiceConsentNotice, setVoiceConsentNotice] = useState<string | undefined>(
    prefetchedSettings?.voiceConsentNotice,
  );
  const [loading, setLoading] = useState<boolean>(!prefetchedSettings);
  const [saving, setSaving] = useState<boolean>(false);

  const applySettings = (data: AiAdminSettings) => {
    setAvailable(data.available);
    setOcrEnabled(data.ocrEnabled === true);
    setVoiceEnabled(data.voiceEnabled === true);
    setProvider(data.voiceProvider === 'browser' ? 'browser' : 'gemini');
    setOcrConsentNotice(data.ocrConsentNotice);
    setVoiceConsentNotice(data.voiceConsentNotice);
  };

  const loadSettings = async () => {
    if (!canUpdateSystem || !isAiPackageEnabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await getAiAdminSettings();
      applySettings(data);
    } catch (err: any) {
      console.warn('[AiSettings] Could not load settings, using defaults:', err?.message);
      setOcrEnabled(false);
      setVoiceEnabled(false);
      setProvider('gemini');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (prefetchedSettings) {
      applySettings(prefetchedSettings);
      setLoading(false);
      return;
    }
    loadSettings();
  }, [prefetchedSettings, canUpdateSystem, isAiPackageEnabled]);

  if (!canAccessAiAdminSettings({ canUpdateSystem, isAiPackageEnabled, available })) {
    return null;
  }

  const handleProviderChange = (newProvider: VoiceProvider) => {
    if (newProvider === 'browser' && provider !== 'browser') {
      Modal.confirm({
        title: 'Cảnh báo tính bảo mật & tương thích khi dùng nhận dạng trình duyệt',
        icon: <ExclamationCircleOutlined style={{ color: '#faad14' }} />,
        content: (
          <div style={{ marginTop: 8 }}>
            <Paragraph style={{ fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
              Trình duyệt (Chrome/Edge) sẽ gửi âm thanh tới Google ngoài hợp đồng của ERP4U, và chỉ chạy trên Chrome/Edge. Trình duyệt không hỗ trợ sẽ tự động dùng Gemini.
            </Paragraph>
            <Text type="secondary" style={{ fontSize: 12 }}>
              Bạn có chắc chắn muốn chuyển sang nguồn nhận dạng này không?
            </Text>
          </div>
        ),
        okText: 'Xác nhận chuyển',
        cancelText: 'Giữ mặc định (Gemini)',
        okButtonProps: { style: { background: brandColors.navy, borderColor: brandColors.navy } },
        onOk: () => {
          setProvider('browser');
        },
      });
      return;
    }
    setProvider(newProvider);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await updateAiAdminSettings({
        ocrEnabled,
        voiceEnabled,
        voiceProvider: provider,
      });
      applySettings(res);
      message.success('Đã lưu cấu hình AI (OCR & Giọng nói) thành công!');
    } catch (err: any) {
      message.error(err.message || 'Lỗi khi lưu cấu hình AI');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ maxWidth: 900 }}>
      <div style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: '#1a1a1a' }}>
          <AudioOutlined style={{ marginRight: 8, color: brandColors.navy }} />
          Cấu Hình AI: OCR Chứng Từ & Giọng Nói
        </h3>
        <p style={{ color: '#888', margin: 0, fontSize: 13 }}>
          Quản lý quyền bật/tắt tính năng trích xuất chứng từ bằng AI (OCR ảnh/PDF), nhập liệu giọng nói (STT) và chính sách dữ liệu bên thứ ba cho toàn doanh nghiệp.
        </p>
      </div>

      <Card
        bordered
        style={{ borderRadius: 12, marginBottom: 20 }}
        bodyStyle={{ padding: 24 }}
        loading={loading}
      >
        <Form layout="vertical">
          {/* Bật/Tắt OCR Chứng Từ */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingBottom: 20,
              borderBottom: '1px solid #f1f5f9',
              gap: 16,
            }}
          >
            <div>
              <Text strong style={{ fontSize: 14, color: '#0f172a', display: 'block' }}>
                <FileSearchOutlined style={{ marginRight: 6, color: brandColors.navy }} />
                Bật OCR chứng từ (Ảnh/PDF qua AI)
              </Text>
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>
                {ocrConsentNotice ||
                  'Mặc định tắt. Khi bật, ảnh/PDF chứng từ sẽ được gửi tới dịch vụ AI bên thứ ba (Google Gemini) để trích xuất dữ liệu; khuyến cáo không tải lên giấy tờ tùy thân hoặc tài liệu nhạy cảm. File hoá đơn điện tử XML luôn xử lý cục bộ kể cả khi OCR tắt.'}
              </Text>
            </div>
            <Switch
              checked={ocrEnabled}
              onChange={(val) => setOcrEnabled(val)}
              checkedChildren="BẬT"
              unCheckedChildren="TẮT"
            />
          </div>

          {/* Bật/Tắt Micro */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: 20,
              paddingBottom: 20,
              borderBottom: '1px solid #f1f5f9',
              gap: 16,
            }}
          >
            <div>
              <Text strong style={{ fontSize: 14, color: '#0f172a', display: 'block' }}>
                <AudioOutlined style={{ marginRight: 6, color: brandColors.navy }} />
                Bật tính năng nhập giọng nói (Micro)
              </Text>
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>
                {voiceConsentNotice ||
                  'Mặc định tắt. Khi bật, người dùng sẽ thấy nút micro trong Copilot và Trợ lý hướng dẫn; âm thanh được gửi tới nhà cung cấp AI (Google Gemini — không lưu âm thanh) hoặc trình duyệt để chuyển thành chữ.'}
              </Text>
            </div>
            <Switch
              checked={voiceEnabled}
              onChange={(val) => setVoiceEnabled(val)}
              checkedChildren="BẬT"
              unCheckedChildren="TẮT"
            />
          </div>

          {/* Chọn nguồn nhận dạng */}
          <div style={{ marginTop: 20 }}>
            <Form.Item
              label={
                <span style={{ fontWeight: 600, fontSize: 14 }}>
                  Nguồn nhận dạng giọng nói (STT Provider):
                </span>
              }
              extra="Chọn dịch vụ AI xử lý và chuyển đổi âm thanh thành văn bản tiếng Việt"
            >
              <Radio.Group
                value={provider}
                onChange={(e) => handleProviderChange(e.target.value)}
                disabled={!voiceEnabled}
                style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}
              >
                <Radio
                  value="gemini"
                  style={{
                    padding: '12px 16px',
                    borderRadius: 8,
                    border: '1px solid #e2e8f0',
                    background: provider === 'gemini' ? '#f0fdf4' : '#ffffff',
                  }}
                >
                  <div>
                    <Space>
                      <Text strong style={{ fontSize: 13 }}>
                        Mặc định: Gemini qua máy chủ
                      </Text>
                      <Tag color="green">Khuyến nghị</Tag>
                    </Space>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>
                      Độ chính xác cao, nhận dạng chuẩn tiếng Việt, hỗ trợ tất cả thiết bị (Chrome, Safari iOS, Android). Tính vào hạn mức giây nhận dạng (<code>stt_seconds</code>) của gói AI.
                    </div>
                  </div>
                </Radio>

                <Radio
                  value="browser"
                  style={{
                    padding: '12px 16px',
                    borderRadius: 8,
                    border: '1px solid #e2e8f0',
                    background: provider === 'browser' ? '#f8fafc' : '#ffffff',
                  }}
                >
                  <div>
                    <Space>
                      <Text strong style={{ fontSize: 13 }}>
                        Nhận dạng của trình duyệt (Web Speech API)
                      </Text>
                      <Tag color="orange">Tiết kiệm hạn mức</Tag>
                    </Space>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>
                      Không gọi qua server ERP4U, không tốn hạn mức gói AI. Trình duyệt Chrome/Edge sẽ gửi âm thanh tới Google ngoài hợp đồng của ERP4U. Trình duyệt không hỗ trợ (Safari, Firefox) sẽ tự động dùng Gemini.
                    </div>
                  </div>
                </Radio>
              </Radio.Group>
            </Form.Item>
          </div>

          <Divider style={{ margin: '20px 0' }} />

          {/* Chính sách bảo mật & dữ liệu bên thứ ba */}
          <Alert
            type="info"
            showIcon
            icon={<SafetyCertificateOutlined style={{ color: '#0284c7' }} />}
            message="Thông báo xử lý dữ liệu AI bên thứ ba"
            description="Ảnh/PDF chứng từ (khi bật OCR) và âm thanh ghi âm (khi bật Giọng nói với Gemini hoặc trình duyệt) được chuyển qua dịch vụ nhận dạng bên thứ ba để trích xuất văn bản. Hệ thống không lưu lại file âm thanh; nội dung trích xuất luôn hiển thị để người dùng tự kiểm tra trước khi lưu hoặc gửi."
            style={{ borderRadius: 8, marginBottom: 20 }}
          />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button
              icon={<ReloadOutlined />}
              onClick={loadSettings}
              disabled={loading || saving}
            >
              Tải lại
            </Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              onClick={handleSave}
              loading={saving}
              style={{
                background: brandColors.navy,
                borderColor: brandColors.navy,
                minWidth: 140,
              }}
            >
              Lưu Cấu Hình
            </Button>
          </div>
        </Form>
      </Card>
    </div>
  );
};

export default AiVoiceAdminSettingsTab;
