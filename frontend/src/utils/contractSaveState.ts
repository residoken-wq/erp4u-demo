export interface ContractFormResetInput {
    initializedOrderId: string | number | null | undefined;
    nextOrderId: string | number | null | undefined;
    dirtySinceSave: boolean;
}

export function hasUnsavedContractEdits(editSeq: number, savedSeq: number): boolean {
    return editSeq !== savedSeq;
}

export interface RevisionSeqInput {
    createVersion: boolean;
    versionBeforeSave: number | string | null | undefined;
    versionAfterReload: number | string | null | undefined;
}

/**
 * Không reset form khi nhận `initialData` mới cùng đơn hàng nếu người dùng
 * đã chỉnh sửa sau lần lưu cuối; luôn khởi tạo lại khi mở đơn mới hoặc đổi đơn.
 */
export function shouldResetContractForm({
    initializedOrderId,
    nextOrderId,
    dirtySinceSave,
}: ContractFormResetInput): boolean {
    if (nextOrderId == null) return false;
    if (initializedOrderId == null || initializedOrderId !== nextOrderId) return true;
    return !dirtySinceSave;
}

export function contractTemplateState(
    formTemplateId: number | null | undefined,
    loadedTemplateId: number | null | undefined,
    loading: boolean,
    previewPending: boolean,
    templateMissing = false,
) {
    // Mẫu đã bị xoá khỏi danh sách thì không chờ nữa; đổi biến khi đó vẫn bị chặn lưu qua previewPending.
    const waiting = loading
        || (formTemplateId != null && loadedTemplateId !== formTemplateId && !templateMissing);
    return {
        waiting,
        regenerate: previewPending && !waiting && formTemplateId != null && loadedTemplateId === formTemplateId,
        saveBlocked: waiting || previewPending,
    };
}

export interface LateLoadTemplateInput {
    initializedOrderId: string | number | null | undefined;
    nextOrderId: string | number | null | undefined;
    selectedTemplateId: number | null | undefined;
    loadingTemplateId?: number | null | undefined;
    formTemplateId: number | null | undefined;
    templates: Array<{ id: number }>;
}

/**
 * Khi `templates` tải về muộn sau lần khởi tạo cùng đơn (chưa tải mẫu nào,
 * không có lượt tải đang chạy và `template_id` trên form nằm trong danh sách),
 * cho phép nạp nội dung mẫu mà không reset form hay ghi đè `contract_html`.
 */
export function shouldLateLoadContractTemplate({
    initializedOrderId,
    nextOrderId,
    selectedTemplateId,
    loadingTemplateId,
    formTemplateId,
    templates,
}: LateLoadTemplateInput): boolean {
    if (nextOrderId == null || initializedOrderId !== nextOrderId) return false;
    if (selectedTemplateId != null || loadingTemplateId != null) return false;
    if (formTemplateId == null) return false;
    return templates.some((t) => t.id === formTemplateId);
}

/**
 * Chỉ tăng `revisionSeq` dự phòng khi phát hành phiên bản mà `version` trên đơn
 * không đổi sau `await onSuccess()` (ví dụ nơi gọi không tải lại đơn).
 * Khi `version` đã đổi, effect lịch sử sẽ tự tải 1 lần theo `initialData.version`.
 */
export function shouldBumpRevisionSeq({
    createVersion,
    versionBeforeSave,
    versionAfterReload,
}: RevisionSeqInput): boolean {
    if (!createVersion) return false;
    if (versionBeforeSave == null && versionAfterReload == null) return true;
    return versionAfterReload === versionBeforeSave;
}

export type WaitWithTimeoutResult = 'done' | 'timeout' | 'error';

/**
 * Chờ `promise` tối đa `ms` ms và luôn trả về `'done' | 'timeout' | 'error'` (không ném),
 * tránh kẹt khóa UI khi callback tải lại bị treo hoặc lỗi.
 */
export function waitWithTimeout(
    promise: Promise<unknown>,
    ms: number,
): Promise<WaitWithTimeoutResult> {
    return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve('timeout');
            }
        }, ms);

        Promise.resolve(promise).then(
            () => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve('done');
                }
            },
            () => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve('error');
                }
            },
        );
    });
}
