export function orderRefreshWarning(current: boolean) {
    return current ? 'Không tải lại được chi tiết đơn, dữ liệu đang hiện có thể chưa mới. Hãy mở lại đơn.' : null;
}

export function deliveryHistory(data: unknown) {
    return Array.isArray(data) ? data : null;
}
