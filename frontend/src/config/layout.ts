/**
 * Shared layout spacing constants for fixed floating action controls (e.g., Copilot FloatButton).
 * Keeps scrollable page content clear of floating buttons when scrolled to the bottom.
 */
export const FLOATING_ACTION_BOTTOM = 80;
export const FLOATING_ACTION_SIZE = 48;
export const FLOATING_ACTION_RIGHT = 24;
// Đệm đáy = toàn bộ vùng nút (đáy 80 + cao 48): khối nội dung kết thúc phía trên nút khi cuộn hết trang.
export const FLOATING_ACTION_SAFE_BOTTOM = FLOATING_ACTION_BOTTOM + FLOATING_ACTION_SIZE;
