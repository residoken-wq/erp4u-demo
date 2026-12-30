import React from 'react';
import { Button, Drawer, Space, Table, Tag, Typography } from 'antd';
import { HistoryOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import useResponsiveModalWidth from '../../../hooks/useResponsiveModalWidth';
import type { CostFormulaDefinitionItem, CostFormulaVersionItem, CostFormulaVersionStatus } from './types';

const { Text } = Typography;

interface FormulaHistoryDrawerProps {
  open: boolean;
  loading: boolean;
  formula: CostFormulaDefinitionItem | null;
  versions: CostFormulaVersionItem[];
  onClose: () => void;
  onLoadVersionAst: (version: CostFormulaVersionItem) => void;
}

const STATUS_TAG: Record<CostFormulaVersionStatus, { color: string; label: string }> = {
  DRAFT: { color: 'gold', label: 'Nháp' },
  ACTIVE: { color: 'green', label: 'Đang áp dụng' },
  ARCHIVED: { color: 'default', label: 'Lưu trữ' },
};

export const FormulaHistoryDrawer: React.FC<FormulaHistoryDrawerProps> = ({
  open,
  loading,
  formula,
  versions,
  onClose,
  onLoadVersionAst,
}) => {
  const drawerWidth = useResponsiveModalWidth(760);

  return (
    <Drawer
      width={drawerWidth}
      open={open}
      onClose={onClose}
      title={
        <Space>
          <HistoryOutlined />
          <span>
            Lịch sử phiên bản: {formula ? formula.name : ''}
          </span>
        </Space>
      }
    >
      <Table
        loading={loading}
        rowKey="id"
        size="small"
        pagination={{ pageSize: 10 }}
        dataSource={versions}
        columns={[
          {
            title: 'Phiên bản',
            dataIndex: 'version_no',
            width: 90,
            render: (v: number) => <strong>v{v}</strong>,
          },
          {
            title: 'Trạng thái',
            dataIndex: 'status',
            width: 120,
            render: (status: CostFormulaVersionStatus) => {
              const cfg = STATUS_TAG[status] || { color: 'default', label: status };
              return <Tag color={cfg.color}>{cfg.label}</Tag>;
            },
          },
          {
            title: 'Ngày hiệu lực',
            dataIndex: 'effective_from',
            width: 145,
            render: (val: string | null) =>
              val ? dayjs(val).format('DD/MM/YYYY HH:mm') : <Text type="secondary">Chưa áp dụng</Text>,
          },
          {
            title: 'Công thức',
            dataIndex: 'expression_text',
            render: (expr: string) => (
              <code style={{ fontSize: 12, wordBreak: 'break-all' }}>{expr}</code>
            ),
          },
          {
            title: 'Người tạo',
            dataIndex: 'created_by',
            width: 120,
            render: (val: string | null) => val || '-',
          },
          {
            title: 'Thao tác',
            width: 120,
            render: (_, ver) => (
              <Button
                size="small"
                onClick={() => {
                  onLoadVersionAst(ver);
                  onClose();
                }}
              >
                Nạp vào lắp
              </Button>
            ),
          },
        ]}
      />
    </Drawer>
  );
};
