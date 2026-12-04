import React, { useState, useEffect, useRef } from 'react';
import { Form, Input, Button, Card, Typography, Alert, message, Layout, Result } from 'antd';
import {
  LockOutlined,
  KeyOutlined,
  SafetyCertificateOutlined,
  ArrowLeftOutlined,
  CheckCircleOutlined,
} from '@ant-design/icons';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import api from '../utils/api';
import { brandColors } from '../theme/brand';
import {
  extractTokenFromQuery,
  clearTokenFromUrl,
  mapActivationApiError,
} from '../utils/activateLogic';

const { Title, Text, Paragraph } = Typography;

const ActivatePage: React.FC = () => {
  const [form] = Form.useForm();
  const navigate = useNavigate();
  const location = useLocation();

  const [token, setToken] = useState<string | null>(null);
  const [hasCheckedToken, setHasCheckedToken] = useState(false);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Read token from URL query string on mount and immediately remove it from URL
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    const rawToken = extractTokenFromQuery(location.search);
    if (rawToken) {
      setToken(rawToken);
      clearTokenFromUrl(window);
    }
    setHasCheckedToken(true);
  }, [location.search]);

  const onFinish = async (values: any) => {
    if (!token) {
      setErrorMessage('Không tìm thấy mã kích hoạt hợp lệ. Vui lòng kiểm tra lại liên kết từ email.');
      return;
    }

    setLoading(true);
    setErrorMessage(null);

    try {
      const res = await api.post('/auth/activate', {
        token,
        password: values.password,
      });

      setSuccess(true);
      message.success('Kích hoạt tài khoản thành công! Đang chuyển hướng đến trang đăng nhập...');

      const prefilledEmail = res.data?.email || res.data?.admin_email;

      setTimeout(() => {
        navigate('/login', {
          state: prefilledEmail ? { email: prefilledEmail } : undefined,
          replace: true,
        });
      }, 1800);
    } catch (err: any) {
      const mappedError = mapActivationApiError(
        err?.response?.status,
        err?.response?.data,
      );
      setErrorMessage(mappedError);
      message.error(mappedError);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Layout
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(135deg, #FFF5E1 0%, #FAF8F5 100%)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          minHeight: '100vh',
          padding: '24px 16px',
        }}
      >
        <Card
          style={{
            width: '100%',
            maxWidth: 460,
            borderRadius: 16,
            boxShadow: '0 8px 32px rgba(39, 47, 114, 0.08)',
            border: '1px solid #F2E8D5',
            background: '#FFFFFF',
          }}
          bordered={false}
        >
          <div style={{ textAlign: 'center', marginBottom: 24 }}>
            <div
              style={{
                fontSize: 42,
                color: brandColors.navy,
                marginBottom: 8,
              }}
            >
              <SafetyCertificateOutlined />
            </div>
            <Title level={3} style={{ color: brandColors.navy, margin: 0 }}>
              ERP4U
            </Title>
            <div
              style={{
                width: 36,
                height: 3,
                background: brandColors.orange,
                margin: '8px auto 10px',
                borderRadius: 2,
              }}
            />
            <Text type="secondary" style={{ fontSize: 14 }}>
              Kích hoạt tài khoản Quản trị Doanh nghiệp
            </Text>
          </div>

          {success ? (
            <Result
              status="success"
              icon={<CheckCircleOutlined style={{ color: '#52c41a' }} />}
              title="Kích hoạt thành công!"
              subTitle="Mật khẩu quản trị đã được thiết lập. Hệ thống đang tự động chuyển hướng đến trang đăng nhập..."
              extra={[
                <Button
                  key="login-btn"
                  type="primary"
                  onClick={() => navigate('/login', { replace: true })}
                  style={{
                    borderRadius: 8,
                    background: brandColors.navy,
                    borderColor: brandColors.navy,
                  }}
                >
                  Đến trang đăng nhập ngay
                </Button>,
              ]}
            />
          ) : hasCheckedToken && !token ? (
            <div>
              <Alert
                type="warning"
                showIcon
                message="Liên kết kích hoạt không hợp lệ"
                description="Không tìm thấy mã kích hoạt (token) trong liên kết. Vui lòng kiểm tra lại liên kết được gửi trong email kích hoạt hoặc liên hệ quản trị viên để được hỗ trợ."
                style={{ borderRadius: 8, marginBottom: 20 }}
              />
              <Button
                type="default"
                block
                icon={<ArrowLeftOutlined />}
                onClick={() => navigate('/login')}
                style={{ height: 42, borderRadius: 8 }}
              >
                Về trang đăng nhập
              </Button>
            </div>
          ) : (
            <div>
              <Paragraph style={{ color: '#595959', marginBottom: 20, fontSize: 13 }}>
                Để hoàn tất kích hoạt tài khoản quản trị cho tổ chức của bạn, vui lòng thiết lập mật khẩu đăng nhập mới (tối thiểu 10 ký tự).
              </Paragraph>

              {errorMessage && (
                <Alert
                  type="error"
                  showIcon
                  closable
                  onClose={() => setErrorMessage(null)}
                  message={errorMessage}
                  style={{ marginBottom: 16, borderRadius: 8 }}
                />
              )}

              <Form
                form={form}
                name="activate_form"
                layout="vertical"
                size="large"
                onFinish={onFinish}
              >
                <Form.Item
                  name="password"
                  label={<span style={{ fontWeight: 500 }}>Mật khẩu mới</span>}
                  rules={[
                    { required: true, message: 'Vui lòng nhập mật khẩu mới' },
                    { min: 10, message: 'Mật khẩu phải có ít nhất 10 ký tự' },
                  ]}
                  hasFeedback
                >
                  <Input.Password
                    prefix={<LockOutlined style={{ color: brandColors.navy }} />}
                    placeholder="Mật khẩu mới (tối thiểu 10 ký tự)"
                    autoComplete="new-password"
                  />
                </Form.Item>

                <Form.Item
                  name="confirmPassword"
                  label={<span style={{ fontWeight: 500 }}>Nhập lại mật khẩu mới</span>}
                  dependencies={['password']}
                  hasFeedback
                  rules={[
                    { required: true, message: 'Vui lòng xác nhận mật khẩu mới' },
                    ({ getFieldValue }) => ({
                      validator(_, value) {
                        if (!value || getFieldValue('password') === value) {
                          return Promise.resolve();
                        }
                        return Promise.reject(new Error('Mật khẩu xác nhận không khớp'));
                      },
                    }),
                  ]}
                >
                  <Input.Password
                    prefix={<KeyOutlined style={{ color: brandColors.navy }} />}
                    placeholder="Xác nhận lại mật khẩu mới"
                    autoComplete="new-password"
                  />
                </Form.Item>

                <Form.Item style={{ marginTop: 24, marginBottom: 12 }}>
                  <Button
                    type="primary"
                    htmlType="submit"
                    block
                    loading={loading}
                    style={{
                      height: 46,
                      fontWeight: 'bold',
                      borderRadius: 8,
                      background: brandColors.navy,
                      borderColor: brandColors.navy,
                    }}
                  >
                    KÍCH HOẠT TÀI KHOẢN
                  </Button>
                </Form.Item>
              </Form>

              <div style={{ textAlign: 'center', marginTop: 12 }}>
                <Link to="/login" style={{ color: brandColors.navy, fontSize: 13 }}>
                  <ArrowLeftOutlined style={{ marginRight: 4 }} /> Quay lại trang đăng nhập
                </Link>
              </div>
            </div>
          )}
        </Card>
      </div>
    </Layout>
  );
};

export default ActivatePage;
