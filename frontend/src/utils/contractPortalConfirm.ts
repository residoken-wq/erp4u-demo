import { isContractPublishable } from './contractStatus.ts';

export interface PortalContractState {
    contract_html?: string | null;
    contract_variables?: Record<string, unknown> | null;
    contract_status?: string | null;
}

export type PortalConfirmAction = 'draft' | 'publish';

export interface PortalSwitchConfirmContent {
    title: string;
    description: string;
    okText: string;
    cancelText: string;
}

export interface PortalSaveConfirmContent {
    title: string;
    description: string;
    okText: string;
    turnOffText: string;
    cancelText: string;
}

/**
 * Nội dung hộp xác nhận khi bật công tắc "Cho khách xem hợp đồng trên Portal".
 * Phản ánh đúng quy tắc backend: bản nháp (DRAFT) không hiện trên Portal;
 * lưu nháp trên đơn đang phát hành sẽ ẩn bản đang xem; chỉ phát hành (OFFICIAL)
 * với công tắc đang bật mới hiển thị cho khách.
 */
export function getPortalSwitchConfirmContent(order?: PortalContractState | null): PortalSwitchConfirmContent {
    const currentlyPublished = isContractPublishable(order);
    return {
        title: 'Cho khách xem hợp đồng trên Portal?',
        description: currentlyPublished
            ? 'Khách vẫn đang xem được bản hiện tại trên Portal. Để khách thấy nội dung mới, hãy bấm “Lưu & tạo phiên bản” với công tắc đang bật. Lưu ý: “Lưu bản nháp” sẽ chuyển hợp đồng về nháp và ẩn bản khách đang xem.'
            : 'Bản nháp không hiển thị trên Portal, kể cả khi bật công tắc này. Khách chỉ xem được hợp đồng sau khi bạn bấm "Lưu & tạo phiên bản" với công tắc đang bật.',
        okText: 'Bật hiển thị',
        cancelText: 'Hủy',
    };
}

/**
 * Nội dung hộp xác nhận khi bấm "Lưu bản nháp" hoặc "Lưu & tạo phiên bản"
 * trong lúc công tắc "Cho khách xem" đang bật.
 */
export function getPortalSaveConfirmContent(
    publishNow: boolean,
    order?: PortalContractState | null,
): PortalSaveConfirmContent {
    if (publishNow) {
        return {
            title: 'Khách sẽ xem được hợp đồng này trên Portal ngay sau khi lưu. Tiếp tục?',
            description: 'Thao tác "Lưu & tạo phiên bản" sẽ phát hành hợp đồng ở trạng thái chính thức (OFFICIAL) và hiển thị cho khách trên Portal.',
            okText: 'Lưu và cho khách xem',
            turnOffText: 'Lưu, chưa cho khách xem',
            cancelText: 'Huỷ',
        };
    }

    const currentlyPublished = isContractPublishable(order);
    return {
        title: 'Lưu bản nháp — khách chưa xem được bản nháp này',
        description: currentlyPublished
            ? 'Lưu bản nháp sẽ chuyển trạng thái về nháp (DRAFT) và ẩn hợp đồng đang hiển thị với khách trên Portal cho tới khi bạn phát hành lại.'
            : 'Lưu bản nháp chỉ lưu nội dung nháp trên hệ thống; khách sẽ chưa thấy cho tới khi bạn bấm "Lưu & tạo phiên bản".',
        okText: 'Lưu nháp, giữ bật',
        turnOffText: 'Lưu nháp, tắt hiển thị',
        cancelText: 'Huỷ',
    };
}

/**
 * Đổi công tắc "Cho khách xem" chỉ mở giải thích chung của công tắc, không thay thế
 * lời giải thích theo hành động lưu (Lưu nháp / Phát hành), nên luôn xoá cờ đã xác nhận lúc lưu.
 */
export function nextPortalConfirmedOnToggle(): PortalConfirmAction | null {
    return null;
}

/**
 * Chỉ bỏ qua hộp xác nhận lúc lưu nếu người dùng đã xác nhận đúng hành động lưu đó trước đó
 * (ví dụ bấm lại sau lỗi API); khác hành động lưu hoặc chưa lưu lần nào thì vẫn hỏi.
 */
export function shouldPromptPortalSave({
    visible,
    confirmedAction,
    publishNow,
    order,
}: {
    visible: unknown;
    confirmedAction: PortalConfirmAction | null;
    publishNow: boolean;
    order?: PortalContractState | null;
}): boolean {
    const hasSavedHtml = typeof order?.contract_html === 'string' && order.contract_html.trim() !== '';
    if (!visible || hasSavedHtml) return false;
    const targetAction: PortalConfirmAction = publishNow ? 'publish' : 'draft';
    return confirmedAction !== targetAction;
}
