export type ShippingCarrierKey = 'GHTK' | 'LALAMOVE';

export interface CarrierUiOptions {
    carrier: ShippingCarrierKey;
    isDemo: boolean;
    canUseShippingConfig: boolean;
    isConfigured?: boolean | null;
    isSandbox?: boolean | null;
}

export interface CarrierAutoPushState {
    canAutoPush: boolean;
    disabled: boolean;
    label: string;
}

export interface GhtkPushConfirmState {
    allowDemoFallback: boolean;
    showDemoNote: boolean;
    okText: string;
    cancelText: string;
}

export interface CarrierTagState {
    color: string;
    text: string;
}

const DEFAULT_AUTO_PUSH_LABEL: Record<ShippingCarrierKey, string> = {
    GHTK: 'Tự động đẩy đơn sang GHTK khi lưu phiếu',
    LALAMOVE: 'Tự động đặt cuốc Lalamove khi lưu phiếu',
};

const UNCONFIGURED_AUTO_PUSH_LABEL: Record<ShippingCarrierKey, string> = {
    GHTK: 'Chưa cấu hình GHTK nên chưa tự đẩy đơn',
    LALAMOVE: 'Chưa cấu hình Lalamove nên chưa tự đặt cuốc',
};

/**
 * Quyết định trạng thái cho phép, disabled và nhãn của checkbox tự đẩy đơn GHTK/Lalamove.
 * Khi người dùng không có quyền xem cấu hình (`canUseShippingConfig = false`),
 * không kết luận là chưa cấu hình để giữ nguyên luồng đẩy đơn bình thường.
 */
export function getCarrierAutoPushState(options: CarrierUiOptions): CarrierAutoPushState {
    const { carrier, isDemo, canUseShippingConfig, isConfigured } = options;

    if (isDemo) {
        return {
            canAutoPush: true,
            disabled: false,
            label:
                carrier === 'GHTK' && !isConfigured
                    ? 'Tự động tạo vận đơn Demo khi lưu phiếu'
                    : DEFAULT_AUTO_PUSH_LABEL[carrier],
        };
    }

    // Chưa tải được cấu hình (null/undefined) thì chưa biết: vẫn cho đẩy, backend sẽ báo lỗi nếu thiếu khoá.
    if (!canUseShippingConfig || isConfigured !== false) {
        return {
            canAutoPush: true,
            disabled: false,
            label: DEFAULT_AUTO_PUSH_LABEL[carrier],
        };
    }

    return {
        canAutoPush: false,
        disabled: true,
        label: UNCONFIGURED_AUTO_PUSH_LABEL[carrier],
    };
}

/**
 * Quyết định nội dung modal xác nhận khi đẩy đơn GHTK lúc chưa cấu hình token.
 */
export function getGhtkUnconfiguredModalState(isDemo: boolean): GhtkPushConfirmState {
    if (isDemo) {
        return {
            allowDemoFallback: true,
            showDemoNote: true,
            okText: 'Cấu hình Token ngay',
            cancelText: 'Vẫn tạo Demo',
        };
    }

    return {
        allowDemoFallback: false,
        showDemoNote: false,
        okText: 'Cấu hình Token ngay',
        cancelText: 'Đóng',
    };
}

/**
 * Quyết định nhãn Tag trạng thái cấu hình của từng hãng vận chuyển ở đầu hộp giao hàng.
 */
export function getCarrierHeaderTag(options: CarrierUiOptions): CarrierTagState {
    const { carrier, isDemo, canUseShippingConfig, isConfigured, isSandbox } = options;

    if (!canUseShippingConfig) {
        return {
            color: 'default',
            text:
                carrier === 'GHTK'
                    ? 'Cần quyền xem Hệ thống để xem cấu hình GHTK'
                    : 'Cần quyền xem Hệ thống để xem cấu hình Lalamove',
        };
    }

    if (isConfigured) {
        if (carrier === 'GHTK') {
            return {
                color: 'green',
                text: `GHTK API Đã kết nối ${isSandbox ? '(Staging)' : '(Production)'}`,
            };
        }
        return {
            color: 'orange',
            text: `Lalamove API ${isSandbox ? '(Sandbox)' : '(Production)'}`,
        };
    }

    if (carrier === 'GHTK') {
        return {
            color: 'warning',
            text: isDemo ? 'GHTK Chế độ Mô phỏng (Chưa cấu hình Token)' : 'GHTK Chưa cấu hình Token',
        };
    }

    return {
        color: 'warning',
        text: isDemo ? 'Lalamove Chế độ Mô phỏng' : 'Lalamove Chưa cấu hình',
    };
}

/**
 * Quyết định nhãn Tag ở tiêu đề modal đặt xe Lalamove.
 */
export function getLalamoveModalTag(options: {
    isDemo: boolean;
    isConfigured?: boolean | null;
    isSandbox?: boolean | null;
}): CarrierTagState {
    if (options.isConfigured) {
        return {
            color: options.isSandbox ? 'blue' : 'green',
            text: options.isSandbox ? 'Sandbox Test' : 'Production Live',
        };
    }

    return {
        color: 'orange',
        text: options.isDemo ? 'Chế độ Demo' : 'Chưa cấu hình',
    };
}
