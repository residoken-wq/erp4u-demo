import React from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Alert, Button, Card, InputNumber, Space, Tag, Tooltip, Typography } from 'antd';
import {
  CheckCircleOutlined,
  ClearOutlined,
  CloseOutlined,
  DragOutlined,
  ExclamationCircleOutlined,
  LeftOutlined,
  RightOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import {
  formatBinaryOpDisplay,
  type FormulaChipToken,
  type TokenToAstResult,
} from './formulaConverter';

const { Text } = Typography;

export const FORMULA_CANVAS_DROPPABLE_ID = 'cost-formula-canvas';

interface SortableChipProps {
  token: FormulaChipToken;
  index: number;
  total: number;
  varLabels: Record<string, string>;
  hasError?: boolean;
  disabled?: boolean;
  onRemove: (id: string) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onUpdateNumber: (id: string, value: number) => void;
}

const SortableFormulaChip: React.FC<SortableChipProps> = ({
  token,
  index,
  total,
  varLabels,
  hasError,
  disabled,
  onRemove,
  onMove,
  onUpdateNumber,
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: token.id,
    data: { source: 'canvas', token, index },
    disabled,
  });

  const colorMap: Record<FormulaChipToken['kind'], string | undefined> = {
    var: 'blue',
    number: 'gold',
    op: 'purple',
    fn: 'cyan',
    paren: undefined,
    comma: undefined,
  };

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : 1,
    display: 'inline-flex',
    alignItems: 'center',
  };

  const renderContent = () => {
    if (token.kind === 'var') {
      return <span>{varLabels[token.code] || token.code}</span>;
    }
    if (token.kind === 'number') {
      return (
        <span onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <InputNumber
            size="small"
            aria-label={`Hằng số tại vị trí ${index + 1}`}
            value={token.value}
            disabled={disabled}
            onChange={(v) => {
              if (typeof v === 'number' && Number.isFinite(v)) {
                onUpdateNumber(token.id, v);
              }
            }}
            style={{ width: 72 }}
          />
        </span>
      );
    }
    if (token.kind === 'op') {
      return <strong>{formatBinaryOpDisplay(token.op)}</strong>;
    }
    if (token.kind === 'fn') {
      return <code>{token.fn}(</code>;
    }
    if (token.kind === 'paren') {
      return <strong>{token.value}</strong>;
    }
    return <strong>,</strong>;
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.altKey && e.key === 'ArrowLeft' && index > 0) {
          e.preventDefault();
          onMove(index, -1);
        } else if (e.altKey && e.key === 'ArrowRight' && index < total - 1) {
          e.preventDefault();
          onMove(index, 1);
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          const targetTag = (e.target as HTMLElement)?.tagName;
          if (targetTag !== 'INPUT') {
            e.preventDefault();
            onRemove(token.id);
          }
        }
      }}
    >
      <Tag
        color={hasError ? 'red' : colorMap[token.kind]}
        style={{
          margin: 0,
          padding: '4px 8px',
          borderRadius: 6,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          fontSize: 13,
          borderStyle: hasError ? 'dashed' : undefined,
        }}
      >
        <span
          {...attributes}
          {...listeners}
          aria-label={`Kéo chip vị trí ${index + 1}`}
          style={{ cursor: disabled ? 'default' : 'grab', display: 'inline-flex', alignItems: 'center' }}
        >
          <DragOutlined style={{ fontSize: 11, opacity: 0.65 }} />
        </span>
        {renderContent()}
        {!disabled && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, marginLeft: 2 }}>
            {index > 0 && (
              <Tooltip title="Dịch trái (Alt + mũi tên trái)">
                <Button
                  type="text"
                  size="small"
                  aria-label={`Dịch trái vị trí ${index + 1}`}
                  icon={<LeftOutlined style={{ fontSize: 10 }} />}
                  onClick={() => onMove(index, -1)}
                  style={{ width: 18, height: 18, padding: 0 }}
                />
              </Tooltip>
            )}
            {index < total - 1 && (
              <Tooltip title="Dịch phải (Alt + mũi tên phải)">
                <Button
                  type="text"
                  size="small"
                  aria-label={`Dịch phải vị trí ${index + 1}`}
                  icon={<RightOutlined style={{ fontSize: 10 }} />}
                  onClick={() => onMove(index, 1)}
                  style={{ width: 18, height: 18, padding: 0 }}
                />
              </Tooltip>
            )}
            <Tooltip title="Xoá thành phần">
              <Button
                type="text"
                size="small"
                danger
                aria-label={`Xoá vị trí ${index + 1}`}
                icon={<CloseOutlined style={{ fontSize: 10 }} />}
                onClick={() => onRemove(token.id)}
                style={{ width: 18, height: 18, padding: 0 }}
              />
            </Tooltip>
          </span>
        )}
      </Tag>
    </div>
  );
};

interface FormulaCanvasProps {
  tokens: readonly FormulaChipToken[];
  varLabels: Record<string, string>;
  parseResult: TokenToAstResult;
  disabled?: boolean;
  onRemoveToken: (id: string) => void;
  onMoveToken: (index: number, delta: -1 | 1) => void;
  onUpdateNumberToken: (id: string, value: number) => void;
  onClearTokens: () => void;
}

export const FormulaCanvas: React.FC<FormulaCanvasProps> = ({
  tokens,
  varLabels,
  parseResult,
  disabled,
  onRemoveToken,
  onMoveToken,
  onUpdateNumberToken,
  onClearTokens,
}) => {
  const { isOver, setNodeRef } = useDroppable({
    id: FORMULA_CANVAS_DROPPABLE_ID,
  });

  const errorTokenIndices = new Set(parseResult.errors.map((e) => e.tokenIndex));

  return (
    <Card
      size="small"
      title={
        <Space>
          <span>Vùng lắp ghép công thức</span>
          {parseResult.valid ? (
            <Tag color="success" icon={<CheckCircleOutlined />}>
              Hợp lệ ({parseResult.nodeCount} thành phần · {parseResult.maxDepth} lớp)
            </Tag>
          ) : (
            <Tag color="error" icon={<ExclamationCircleOutlined />}>
              Chưa hợp lệ
            </Tag>
          )}
        </Space>
      }
      extra={
        <Button
          size="small"
          icon={<ClearOutlined />}
          disabled={disabled || tokens.length === 0}
          onClick={onClearTokens}
        >
          Xoá hết
        </Button>
      }
    >
      <div
        ref={setNodeRef}
        data-testid="formula-drop-zone"
        style={{
          minHeight: 140,
          padding: 12,
          borderRadius: 8,
          border: `2px dashed ${isOver ? '#1677ff' : parseResult.valid ? '#d9d9d9' : '#ffccc7'}`,
          background: isOver ? '#e6f4ff' : '#ffffff',
          transition: 'border-color 0.2s, background 0.2s',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          alignContent: 'flex-start',
          gap: 8,
        }}
      >
        {tokens.length === 0 ? (
          <Text type="secondary" style={{ fontSize: 13 }}>
            Kéo chip biến, toán tử, hàm hoặc chọn mẫu dựng sẵn để lắp ghép công thức tại đây.
            (Hỗ trợ phím Space/Enter để nhấc và phím mũi tên để di chuyển chip.)
          </Text>
        ) : (
          <SortableContext
            items={tokens.map((t) => t.id)}
            strategy={rectSortingStrategy}
          >
            {tokens.map((token, idx) => (
              <SortableFormulaChip
                key={token.id}
                token={token}
                index={idx}
                total={tokens.length}
                varLabels={varLabels}
                hasError={!parseResult.valid && errorTokenIndices.has(idx)}
                disabled={disabled}
                onRemove={onRemoveToken}
                onMove={onMoveToken}
                onUpdateNumber={onUpdateNumberToken}
              />
            ))}
          </SortableContext>
        )}
      </div>

      <div style={{ marginTop: 12 }}>
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 6,
            background: '#f5f7fa',
            border: '1px solid #e8eef5',
            marginBottom: 8,
          }}
        >
          <Text type="secondary" style={{ fontSize: 11, display: 'block', marginBottom: 4 }}>
            Công thức đọc được:
          </Text>
          <Text strong style={{ fontSize: 13, wordBreak: 'break-word' }}>
            {parseResult.readableText || '(Chưa có nội dung)'}
          </Text>
          {parseResult.expressionText && (
            <div style={{ marginTop: 6 }}>
              <Text type="secondary" style={{ fontSize: 11 }}>
                Biểu thức chuẩn:{' '}
              </Text>
              <code style={{ fontSize: 12 }}>{parseResult.expressionText}</code>
            </div>
          )}
        </div>

        {!parseResult.valid && parseResult.errors.length > 0 && (
          <Alert
            type="error"
            showIcon
            icon={<ExclamationCircleOutlined />}
            message="Lỗi cú pháp công thức"
            description={
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {parseResult.errors.map((err, i) => (
                  <li key={`${err.code}-${i}`}>{err.message}</li>
                ))}
              </ul>
            }
          />
        )}

        {parseResult.valid && parseResult.warnings.length > 0 && (
          <Alert
            type="warning"
            showIcon
            icon={<WarningOutlined />}
            message={parseResult.warnings.join(' ')}
          />
        )}
      </div>
    </Card>
  );
};
