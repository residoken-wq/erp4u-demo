import { Button, Checkbox, Modal, Popconfirm, Tag, Tooltip, message } from 'antd';
import { CheckCircleOutlined, StopOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import {
  type CatalogResource,
  catalogActivePath,
  catalogDebtWarning,
  catalogDeleteErrorMessage,
  catalogStockWarning,
  isCatalogInUseError,
} from '../../utils/catalogLifecycle';

export function CatalogInactiveTag({ row }: { row: { is_active?: boolean | null } }) {
  if (row?.is_active !== false) return null;
  return (
    <Tag icon={<StopOutlined />} color="default" style={{ marginLeft: 6 }}>
      Ngừng sử dụng
    </Tag>
  );
}

/** Gọi API ngừng sử dụng / kích hoạt lại. */
export async function setCatalogActive(
  resource: CatalogResource,
  id: number,
  active: boolean,
  reason?: string,
): Promise<boolean> {
  try {
    await api.post(catalogActivePath(resource, id, active), reason ? { reason } : {});
    message.success(active ? 'Đã kích hoạt lại' : 'Đã chuyển sang ngừng sử dụng');
    return true;
  } catch (e: any) {
    message.error(catalogDeleteErrorMessage(e, active ? 'Không kích hoạt lại được' : 'Không ngừng sử dụng được'));
    return false;
  }
}

/**
 * Lỗi khi xoá: nếu 409 (đã phát sinh chứng từ) thì hỏi chuyển sang "Ngừng sử dụng" (khi có quyền cập nhật),
 * ngược lại hiện thông báo lỗi.
 */
export function handleCatalogDeleteError(
  err: any,
  opts: { resource: CatalogResource; id: number; canUpdate: boolean; onChanged?: () => void },
) {
  const text = catalogDeleteErrorMessage(err);
  if (!isCatalogInUseError(err)) {
    message.error(text);
    return;
  }
  if (!opts.canUpdate) {
    Modal.warning({ title: 'Không thể xoá', content: text });
    return;
  }
  Modal.confirm({
    title: 'Không thể xoá',
    content: text,
    okText: 'Ngừng sử dụng',
    cancelText: 'Đóng',
    onOk: async () => {
      const ok = await setCatalogActive(opts.resource, opts.id, false);
      if (ok) opts.onChanged?.();
    },
  });
}

export function CatalogActiveButton({
  resource,
  row,
  canUpdate,
  onChanged,
  stockQty,
  debt,
}: {
  resource: CatalogResource;
  row: { id: number; is_active?: boolean | null };
  canUpdate: boolean;
  onChanged?: () => void;
  /** Tồn kho hiện tại: khác 0 thì cảnh báo trong hộp xác nhận ngừng dùng (không chặn). */
  stockQty?: number | string | null;
  /** Công nợ hiện tại: khác 0 thì cảnh báo trong hộp xác nhận ngừng dùng (không chặn). */
  debt?: number | string | null;
}) {
  if (!canUpdate || !row?.id) return null;
  const warning = catalogStockWarning({ quantity_in_stock: stockQty }) ?? catalogDebtWarning(debt);
  const inactive = row.is_active === false;
  if (inactive) {
    return (
      <Tooltip title="Kích hoạt lại">
        <Button
          icon={<CheckCircleOutlined />}
          size="small"
          onClick={async () => {
            if (await setCatalogActive(resource, row.id, true)) onChanged?.();
          }}
        />
      </Tooltip>
    );
  }
  return (
    <Popconfirm
      title={
        <div style={{ maxWidth: 320 }}>
          Ngừng sử dụng bản ghi này? Bản ghi sẽ ẩn khỏi danh sách chọn nhưng chứng từ cũ vẫn giữ nguyên.
          {warning ? <div style={{ marginTop: 6, color: '#d46b08' }}>{warning}</div> : null}
        </div>
      }
      okText="Ngừng sử dụng"
      cancelText="Huỷ"
      onConfirm={async () => {
        if (await setCatalogActive(resource, row.id, false)) onChanged?.();
      }}
    >
      <Tooltip title="Ngừng sử dụng">
        <Button icon={<StopOutlined />} size="small" />
      </Tooltip>
    </Popconfirm>
  );
}

export function ShowInactiveSwitch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Checkbox checked={checked} onChange={(e) => onChange(e.target.checked)}>
      Hiện bản ghi ngừng dùng
    </Checkbox>
  );
}
