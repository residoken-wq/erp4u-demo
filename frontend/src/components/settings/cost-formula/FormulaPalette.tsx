import React, { useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Button, Card, Divider, InputNumber, Space, Tag, Tooltip, Typography } from 'antd';
import { PlusOutlined, DragOutlined, FunctionOutlined, NumberOutlined, CalculatorOutlined } from '@ant-design/icons';
import type { FormulaChipInput } from './formulaConverter';
import type { CostFormulaBinaryOp, CostFormulaFunctionName, CostFormulaVariableDefinition } from './types';

const { Text } = Typography;

export interface PaletteDragData {
  source: 'palette';
  tokenInput: FormulaChipInput;
  label: string;
}

interface DraggablePaletteChipProps {
  dragId: string;
  dragData: PaletteDragData;
  onAdd: (input: FormulaChipInput) => void;
  color?: string;
  title?: string;
  children: React.ReactNode;
  disabled?: boolean;
}

const DraggablePaletteChip: React.FC<DraggablePaletteChipProps> = ({
  dragId,
  dragData,
  onAdd,
  color,
  title,
  children,
  disabled,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: dragId,
    data: dragData,
    disabled,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.5 : 1,
    display: 'inline-block',
  };

  const chip = (
    <span ref={setNodeRef} style={style}>
      <Tag
        color={color}
        style={{
          cursor: disabled ? 'not-allowed' : 'grab',
          userSelect: 'none',
          padding: '4px 10px',
          fontSize: 12,
          margin: 0,
          borderRadius: 6,
          display: 'inline-flex',
          maxWidth: '100%',
          whiteSpace: 'normal',
          alignItems: 'center',
          gap: 6,
        }}
        {...attributes}
        {...listeners}
        onClick={(e) => {
          if (disabled) return;
          e.stopPropagation();
          onAdd(dragData.tokenInput);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onAdd(dragData.tokenInput);
          }
        }}
      >
        <DragOutlined style={{ fontSize: 10, opacity: 0.6 }} />
        {children}
      </Tag>
    </span>
  );

  return title ? <Tooltip title={title}>{chip}</Tooltip> : chip;
};

interface FormulaPaletteProps {
  variables: readonly CostFormulaVariableDefinition[];
  onInsertToken: (input: FormulaChipInput) => void;
  disabled?: boolean;
}

const BINARY_OPERATORS: { op: CostFormulaBinaryOp; label: string; tip: string }[] = [
  { op: '+', label: '+', tip: 'Cộng (+)' },
  { op: '-', label: '-', tip: 'Trừ hoặc dấu âm (-)' },
  { op: '*', label: '×', tip: 'Nhân (×)' },
  { op: '/', label: '÷', tip: 'Chia (÷)' },
];

const FUNCTIONS: { fn: CostFormulaFunctionName; label: string; tip: string }[] = [
  { fn: 'min', label: 'min(', tip: 'Giá trị nhỏ nhất: min(a, b)' },
  { fn: 'max', label: 'max(', tip: 'Giá trị lớn nhất: max(a, b)' },
  { fn: 'round', label: 'round(', tip: 'Làm tròn số: round(a) hoặc round(a, 2)' },
  { fn: 'abs', label: 'abs(', tip: 'Giá trị tuyệt đối: abs(a)' },
];

export const FormulaPalette: React.FC<FormulaPaletteProps> = ({
  variables,
  onInsertToken,
  disabled,
}) => {
  const [customConst, setCustomConst] = useState<number>(0);

  return (
    <Card
      size="small"
      title={
        <Space size={6}>
          <CalculatorOutlined />
          <span>Bảng thành phần công thức</span>
        </Space>
      }
      style={{ height: '100%', background: '#fafafa' }}
    >
      <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
        Kéo thả vào vùng lắp bên phải hoặc nhấn trực tiếp vào chip để thêm nhanh.
      </Text>

      <div style={{ marginBottom: 10 }}>
        <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
          Thông số lấy từ phiếu & kho
        </Text>
        <Space size={[6, 6]} wrap>
          {variables.map((v) => {
            const plainSource = v.source
              .replace(/\bvat_rate\b/g, 'thuế suất VAT')
              .replace(/\bsnapshot\b/gi, 'dữ liệu lưu lúc nhập');
            return (
              <DraggablePaletteChip
                key={v.code}
                dragId={`palette-var-${v.code}`}
                dragData={{
                  source: 'palette',
                  tokenInput: { kind: 'var', code: v.code },
                  label: v.label,
                }}
                onAdd={onInsertToken}
                color="blue"
                disabled={disabled}
                title={`${v.label} (${v.unit}) — ${plainSource}`}
              >
                <span>{v.label}</span>
                <span style={{ opacity: 0.7, fontSize: 11 }}>({v.unit})</span>
                {v.availability === 'ALLOCATED' && (
                  <Tag color="orange" style={{ margin: 0, fontSize: 10, lineHeight: '14px', padding: '0 4px' }}>
                    Phân bổ
                  </Tag>
                )}
              </DraggablePaletteChip>
            );
          })}
        </Space>
      </div>

      <Divider style={{ margin: '10px 0' }} />

      <div style={{ marginBottom: 10 }}>
        <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
          Toán tử & Dấu ngoặc
        </Text>
        <Space size={[6, 6]} wrap>
          {BINARY_OPERATORS.map((item) => (
            <DraggablePaletteChip
              key={item.op}
              dragId={`palette-op-${item.op}`}
              dragData={{
                source: 'palette',
                tokenInput: { kind: 'op', op: item.op },
                label: item.label,
              }}
              onAdd={onInsertToken}
              color="purple"
              disabled={disabled}
              title={item.tip}
            >
              <strong>{item.label}</strong>
            </DraggablePaletteChip>
          ))}
          <DraggablePaletteChip
            dragId="palette-paren-open"
            dragData={{
              source: 'palette',
              tokenInput: { kind: 'paren', value: '(' },
              label: '(',
            }}
            onAdd={onInsertToken}
            disabled={disabled}
            title="Mở ngoặc ("
          >
            <strong>(</strong>
          </DraggablePaletteChip>
          <DraggablePaletteChip
            dragId="palette-paren-close"
            dragData={{
              source: 'palette',
              tokenInput: { kind: 'paren', value: ')' },
              label: ')',
            }}
            onAdd={onInsertToken}
            disabled={disabled}
            title="Đóng ngoặc )"
          >
            <strong>)</strong>
          </DraggablePaletteChip>
          <DraggablePaletteChip
            dragId="palette-comma"
            dragData={{
              source: 'palette',
              tokenInput: { kind: 'comma' },
              label: ',',
            }}
            onAdd={onInsertToken}
            disabled={disabled}
            title="Dấu phẩy ngăn cách tham số hàm min/max/round"
          >
            <strong>,</strong>
          </DraggablePaletteChip>
        </Space>
      </div>

      <Divider style={{ margin: '10px 0' }} />

      <div style={{ marginBottom: 10 }}>
        <Space size={4} style={{ marginBottom: 6 }}>
          <FunctionOutlined />
          <Text strong style={{ fontSize: 12 }}>Hàm tính toán</Text>
        </Space>
        <div>
          <Space size={[6, 6]} wrap>
            {FUNCTIONS.map((item) => (
              <DraggablePaletteChip
                key={item.fn}
                dragId={`palette-fn-${item.fn}`}
                dragData={{
                  source: 'palette',
                  tokenInput: { kind: 'fn', fn: item.fn },
                  label: item.label,
                }}
                onAdd={onInsertToken}
                color="cyan"
                disabled={disabled}
                title={item.tip}
              >
                <code>{item.label}</code>
              </DraggablePaletteChip>
            ))}
          </Space>
        </div>
      </div>

      <Divider style={{ margin: '10px 0' }} />

      <div>
        <Space size={4} style={{ marginBottom: 6 }}>
          <NumberOutlined />
          <Text strong style={{ fontSize: 12 }}>Hằng số</Text>
        </Space>
        <Space size={[6, 6]} wrap style={{ marginBottom: 8 }}>
          {[0, 1, 100].map((num) => (
            <DraggablePaletteChip
              key={num}
              dragId={`palette-num-${num}`}
              dragData={{
                source: 'palette',
                tokenInput: { kind: 'number', value: num },
                label: String(num),
              }}
              onAdd={onInsertToken}
              color="gold"
              disabled={disabled}
              title={`Chèn hằng số ${num}`}
            >
              <strong>{num}</strong>
            </DraggablePaletteChip>
          ))}
        </Space>
        <Space.Compact size="small" style={{ width: '100%' }}>
          <InputNumber
            aria-label="Giá trị hằng số"
            value={customConst}
            onChange={(val) => setCustomConst(typeof val === 'number' && Number.isFinite(val) ? val : 0)}
            disabled={disabled}
            style={{ width: '100%' }}
            placeholder="Nhập số..."
          />
          <Button
            type="default"
            icon={<PlusOutlined />}
            disabled={disabled}
            onClick={() => onInsertToken({ kind: 'number', value: customConst })}
          >
            Chèn số
          </Button>
        </Space.Compact>
      </div>
    </Card>
  );
};
