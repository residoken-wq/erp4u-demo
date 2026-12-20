const statusLabels = new Map([
    ['PLANNING', 'Lập kế hoạch'],
    ['ACTIVE', 'Đang chạy'],
    ['COMPLETED', 'Hoàn thành'],
    ['ARCHIVED', 'Đã lưu trữ'],
    ['ON_HOLD', 'Tạm dừng'],
    ['CANCELLED', 'Đã huỷ'],
    ['TODO', 'Cần làm'],
    ['IN_PROGRESS', 'Đang làm'],
    ['REVIEW', 'Đang xem xét'],
    ['DONE', 'Hoàn thành'],
]);

const priorityLabels = new Map([
    ['LOW', 'Thấp'],
    ['MEDIUM', 'Trung bình'],
    ['HIGH', 'Cao'],
    ['URGENT', 'Khẩn'],
]);

export function projectStatusLabel(code: string): string {
    return statusLabels.get(code) ?? code;
}

export function projectPriorityLabel(code: string): string {
    return priorityLabels.get(code) ?? code;
}
