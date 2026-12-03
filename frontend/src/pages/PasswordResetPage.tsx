import { Alert, Button, Card, Form, Input, Typography } from 'antd';
import { isAxiosError } from 'axios';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import api from '../utils/api';
import { clearStoredSession } from '../utils/authSession';

type Values = { email?: string; password?: string; confirm?: string };

export default function PasswordResetPage({ mode }: { mode: 'forgot' | 'reset' }) {
  const { hash } = useLocation();
  const isReset = mode === 'reset';
  const [token, setToken] = useState(() => isReset ? new URLSearchParams(hash.slice(1)).get('token') : null);
  const [form] = Form.useForm<Values>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const hasToken = token !== null && /^[0-9a-f]{64}$/.test(token);

  useEffect(() => {
    if (isReset && window.location.hash) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
  }, [isReset]);

  async function submit(values: Values) {
    setLoading(true);
    setError('');
    try {
      const { data } = isReset
        ? await api.post<{ message: string }>('/auth/reset-password', { token, password: values.password })
        : await api.post<{ message: string }>('/auth/forgot-password', { email: values.email?.trim() });
      if (isReset) clearStoredSession();
      setResult(data.message);
      setToken(null);
      form.resetFields();
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 429) return;
      const message = isAxiosError(err) ? err.response?.data?.message : undefined;
      setError(typeof message === 'string' ? message : 'Không thể gửi yêu cầu. Vui lòng thử lại sau.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <Card style={{ width: '100%', maxWidth: 440 }}>
        <Typography.Title level={2}>{isReset ? 'Đặt lại mật khẩu' : 'Quên mật khẩu?'}</Typography.Title>
        {result ? <Alert type="success" showIcon message={result} /> : isReset && !hasToken ? (
          <Alert type="warning" showIcon message="Liên kết đặt lại mật khẩu không hợp lệ."
            description={<Link to="/forgot-password">Yêu cầu liên kết mới</Link>} />
        ) : (
          <Form form={form} layout="vertical" onFinish={submit} disabled={loading}>
            {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
            {isReset ? (
              <>
                <Form.Item name="password" label="Mật khẩu mới"
                  extra="Ít nhất 8 ký tự, tối đa 72 byte UTF-8."
                  rules={[
                    { required: true, message: 'Vui lòng nhập mật khẩu mới.' },
                    { min: 8, message: 'Mật khẩu mới phải có ít nhất 8 ký tự.' },
                    {
                      validator: (_, value: string | undefined) => !value || new TextEncoder().encode(value).length <= 72
                        ? Promise.resolve() : Promise.reject(new Error('Mật khẩu mới không được vượt quá 72 byte UTF-8.')),
                    },
                  ]}>
                  <Input.Password autoComplete="new-password" />
                </Form.Item>
                <Form.Item name="confirm" label="Nhập lại mật khẩu mới" dependencies={['password']}
                  rules={[
                    { required: true, message: 'Vui lòng nhập lại mật khẩu mới.' },
                    ({ getFieldValue }) => ({
                      validator: (_, value) => !value || value === getFieldValue('password')
                        ? Promise.resolve() : Promise.reject(new Error('Hai mật khẩu không trùng khớp.')),
                    }),
                  ]}>
                  <Input.Password autoComplete="new-password" />
                </Form.Item>
              </>
            ) : (
              <Form.Item name="email" label="Email tài khoản" rules={[
                { required: true, message: 'Vui lòng nhập email tài khoản.' },
                { type: 'email', max: 254, transform: (value: string | undefined) => value?.trim(), message: 'Email không hợp lệ.' },
              ]}>
                <Input type="email" autoComplete="email" />
              </Form.Item>
            )}
            <Button htmlType="submit" type="primary" block loading={loading}>
              {isReset ? 'Lưu mật khẩu mới' : 'Gửi yêu cầu'}
            </Button>
          </Form>
        )}
        <div style={{ marginTop: 16 }}><Link to="/login" reloadDocument>Quay lại đăng nhập</Link></div>
      </Card>
    </main>
  );
}
