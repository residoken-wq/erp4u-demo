export interface ContractFormResetInput {
    initializedOrderId: string | number | null | undefined;
    nextOrderId: string | number | null | undefined;
    dirtySinceSave: boolean;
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
