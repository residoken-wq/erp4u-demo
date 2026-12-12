import React from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Divider,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlayCircleOutlined, WarningOutlined, CheckCircleOutlined } from '@ant-design/icons';
import { formatCurrencyVND } from '../../../utils/alertsHelper';
import type {
  CostFormulaPreviewResult,
  CostFormulaVariableDefinition,
  RoundingMode,
  ZeroDivisionPolicy,
} from './types';

const { Text } = Typography;

interface FormulaPreviewPanelProps {
  variables: readonly CostFormulaVariableDefinition[];
  referencedVariables: readonly string[];
  sampleItemName: string;
  onSampleItemNameChange: (name: string) => void;
  sampleValues: Record<string, number>;
  onSampleValueChange: (code: string, value: number) => void;
  roundingMode: RoundingMode;
  onRoundingModeChange: (mode: RoundingMode) => void;
  zeroDivPolicy: ZeroDivisionPolicy;
  onZeroDivPolicyChange: (policy: ZeroDivisionPolicy) => void;
  canRunPreview: boolean;
  canPreviewPermission: boolean;
  previewLoading: boolean;
  previewResult: CostFormulaPreviewResult | null;
  previewError: string | null;
  onRunPreview: () => void;
}

export const FormulaPreviewPanel: React.FC<FormulaPreviewPanelProps> = ({
  variables,
  referencedVariables,
  sampleItemName,
  onSampleItemNameChange,
  sampleValues,
  onSampleValueChange,
  roundingMode,
  onRoundingModeChange,
  zeroDivPolicy,
  onZeroDivPolicyChange,
  canRunPreview,
  canPreviewPermission,
  previewLoading,
  previewResult,
  previewError,
  onRunPreview,
}) => {
  const referencedSet = new Set(referencedVariables);

  const formatResultValue = (value: number): string => {
    if (roundingMode === 'ROUND_VND') {
      return formatCurrencyVND(value);
    }
    return `${value.toLocaleString('vi-VN', { maximumFractionDigits: 4 })} đ`;
  };

  return (
    <Card
      size="small"
      title={
        <Space>
          <PlayCircleOutlined />
          <span>Xem trước kết quả với dữ liệu mẫu</span>
        </Space>
      }
      extra={
        <Button
          type="primary"
          icon={<PlayCircleOutlined />}
          loading={previewLoading}
          disabled={!canRunPreview || !canPreviewPermission}
          onClick={onRunPreview}
        >
          Chạy xem trước
        </Button>
      }
    >
      <Row gutter={[16, 12]}>
        <Col xs={24} md={8}>
          <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
            Tên mặt hàng mẫu
          </Text>
          <Input
            value={sampleItemName}
            onChange={(e) => onSampleItemNameChange(e.target.value)}
            placeholder="VD: NVL Demo 01"
          />
        </Col>
        <Col xs={24} md={8}>
          <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
            Quy tắc làm tròn
          </Text>
          <Select
            style={{ width: '100%' }}
            value={roundingMode}
            onChange={onRoundingModeChange}
            options={[
              { value: 'ROUND_VND', label: 'Làm tròn theo đồng VND (Math.round)' },
              { value: 'NONE', label: 'Không làm tròn (giữ thập phân)' },
            ]}
          />
        </Col>
        <Col xs={24} md={8}>
          <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
            Xử lý khi chia cho 0
          </Text>
          <Select
            style={{ width: '100%' }}
            value={zeroDivPolicy}
            onChange={onZeroDivPolicyChange}
            options={[
              { value: 'FALLBACK_CURRENT', label: 'Dùng giá vốn hiện tại (khuyến nghị)' },
              { value: 'ERROR', label: 'Báo lỗi và chặn xác nhận phiếu' },
            ]}
          />
        </Col>
      </Row>

      <Divider style={{ margin: '12px 0' }} />

      <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
        Dữ liệu biến đầu vào (mặt hàng mẫu: {sampleItemName || 'NVL Demo 01'})
      </Text>
      <Row gutter={[12, 10]}>
        {variables.map((v) => {
          const isUsed = referencedSet.has(v.code);
          const label = v.code === 'unit_price' ? 'Đơn giá nhập trước VAT' : v.label;
          return (
            <Col xs={24} sm={12} md={8} lg={6} key={v.code}>
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: `1px solid ${isUsed ? '#91caff' : '#f0f0f0'}`,
                  background: isUsed ? '#f0f7ff' : '#fafafa',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <Text style={{ fontSize: 12 }} strong={isUsed}>
                    {label}
                  </Text>
                  {isUsed && (
                    <Tag color="blue" style={{ margin: 0, fontSize: 10 }}>
                      Đang dùng
                    </Tag>
                  )}
                </div>
                <InputNumber
                  aria-label={label}
                  style={{ width: '100%' }}
                  size="small"
                  value={sampleValues[v.code] ?? 0}
                  addonAfter={v.unit}
                  onChange={(val) =>
                    onSampleValueChange(v.code, typeof val === 'number' && Number.isFinite(val) ? val : 0)
                  }
                />
              </div>
            </Col>
          );
        })}
      </Row>

      {previewError && (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          message="Lỗi xem trước công thức"
          description={previewError}
        />
      )}

      {previewResult && (
        <div style={{ marginTop: 16 }}>
          <Row gutter={[16, 12]} align="middle">
            <Col xs={24} md={8}>
              <Card size="small" style={{ background: '#f6ffed', borderColor: '#b7eb8f' }}>
                <Statistic
                  title={`Giá vốn dự kiến (${sampleItemName || 'NVL Demo 01'})`}
                  value={formatResultValue(previewResult.result)}
                  valueStyle={{ color: '#237804', fontWeight: 700 }}
                />
                {previewResult.fallback_used && (
                  <Tag color="warning" style={{ marginTop: 6 }}>
                    Đã dùng fallback giá vốn hiện tại (chia cho 0)
                  </Tag>
                )}
              </Card>
            </Col>
            <Col xs={24} md={16}>
              {previewResult.warnings.length > 0 ? (
                <Alert
                  type="warning"
                  showIcon
                  icon={<WarningOutlined />}
                  message="Cảnh báo kiểm thử biên"
                  description={
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {previewResult.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  }
                />
              ) : (
                <Alert
                  type="success"
                  showIcon
                  icon={<CheckCircleOutlined />}
                  message="Công thức vượt qua toàn bộ ca kiểm thử biên (tồn = 0, nhập = 0, tồn âm)."
                />
              )}
            </Col>
          </Row>

          {previewResult.steps.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
                Các bước tính trung gian
              </Text>
              <Table
                size="small"
                pagination={false}
                rowKey="step"
                dataSource={previewResult.steps}
                columns={[
                  { title: 'Bước', dataIndex: 'step', width: 70 },
                  {
                    title: 'Biểu thức con',
                    dataIndex: 'expression',
                    render: (expr: string) => <code>{expr}</code>,
                  },
                  {
                    title: 'Giá trị',
                    dataIndex: 'value',
                    align: 'right',
                    width: 160,
                    render: (val: number) => (
                      <strong>{Number(val).toLocaleString('vi-VN', { maximumFractionDigits: 4 })}</strong>
                    ),
                  },
                ]}
              />
            </div>
          )}

          {previewResult.dry_run_results.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
                Kiểm thử trường hợp biên tự động
              </Text>
              <Table
                size="small"
                pagination={false}
                rowKey="caseName"
                dataSource={previewResult.dry_run_results}
                columns={[
                  { title: 'Trường hợp', dataIndex: 'caseName' },
                  {
                    title: 'Trạng thái',
                    dataIndex: 'ok',
                    width: 110,
                    render: (ok: boolean) =>
                      ok ? <Tag color="success">Đạt</Tag> : <Tag color="warning">Cảnh báo</Tag>,
                  },
                  {
                    title: 'Kết quả / Ghi chú',
                    render: (_, row) =>
                      row.ok && row.result !== undefined
                        ? formatCurrencyVND(row.result)
                        : row.warning || '-',
                  },
                ]}
              />
            </div>
          )}
        </div>
      )}
    </Card>
  );
};
