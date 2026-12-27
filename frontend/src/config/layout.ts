/**
 * Shared layout spacing constants for fixed floating action controls (e.g., Copilot FloatButton).
 * Keeps scrollable page content clear of floating buttons when scrolled to the bottom.
 */
export const FLOATING_ACTION_BOTTOM = 80;
export const FLOATING_ACTION_SIZE = 48;
export const FLOATING_ACTION_RIGHT = 24;
export const FLOATING_ACTION_GAP = 12;
// Đệm đáy = toàn bộ vùng nút (đáy 80 + cao 48): khối nội dung kết thúc phía trên nút khi cuộn hết trang.
export const FLOATING_ACTION_SAFE_BOTTOM = FLOATING_ACTION_BOTTOM + FLOATING_ACTION_SIZE;

/**
 * Tính toạ độ bottom cho nút nổi xếp chồng theo chiều dọc (ví dụ POS trên /orders mobile)
 * để không chồng lên nút Copilot khi Copilot hiển thị.
 */
export function getStackedFloatingActionBottom(copilotVisible: boolean, stackIndex = 1): number {
    if (!copilotVisible || stackIndex <= 0) return FLOATING_ACTION_BOTTOM;
    return FLOATING_ACTION_BOTTOM + stackIndex * (FLOATING_ACTION_SIZE + FLOATING_ACTION_GAP);
}

/**
 * Vị trí và kích thước chuẩn cho nút nổi POS trên /orders ở màn hình di động.
 */
export function getPosFloatingButtonPosition(copilotVisible: boolean): {
    right: number;
    bottom: number;
    width: number;
    height: number;
} {
    return {
        right: FLOATING_ACTION_RIGHT,
        bottom: getStackedFloatingActionBottom(copilotVisible, 1),
        width: FLOATING_ACTION_SIZE,
        height: FLOATING_ACTION_SIZE,
    };
}
