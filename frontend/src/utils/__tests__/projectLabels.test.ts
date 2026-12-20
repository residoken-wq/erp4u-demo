import { strictEqual } from 'node:assert';
import { test } from 'node:test';
import { projectPriorityLabel, projectStatusLabel } from '../projectLabels.ts';

test('Hiển thị trạng thái dự án, mốc và công việc', () => {
    strictEqual(projectStatusLabel('PLANNING'), 'Lập kế hoạch');
    strictEqual(projectStatusLabel('ACTIVE'), 'Đang chạy');
    strictEqual(projectStatusLabel('COMPLETED'), 'Hoàn thành');
    strictEqual(projectStatusLabel('ARCHIVED'), 'Đã lưu trữ');
    strictEqual(projectStatusLabel('ON_HOLD'), 'Tạm dừng');
    strictEqual(projectStatusLabel('CANCELLED'), 'Đã huỷ');
    strictEqual(projectStatusLabel('TODO'), 'Cần làm');
    strictEqual(projectStatusLabel('IN_PROGRESS'), 'Đang làm');
    strictEqual(projectStatusLabel('REVIEW'), 'Đang xem xét');
    strictEqual(projectStatusLabel('DONE'), 'Hoàn thành');
});

test('Hiển thị mức độ ưu tiên', () => {
    strictEqual(projectPriorityLabel('LOW'), 'Thấp');
    strictEqual(projectPriorityLabel('MEDIUM'), 'Trung bình');
    strictEqual(projectPriorityLabel('HIGH'), 'Cao');
    strictEqual(projectPriorityLabel('URGENT'), 'Khẩn');
});

test('Giữ nguyên mã lạ hoặc mã thuộc nhóm khác', () => {
    strictEqual(projectStatusLabel('HIGH'), 'HIGH');
    strictEqual(projectPriorityLabel('DONE'), 'DONE');
    strictEqual(projectStatusLabel('toString'), 'toString');
    strictEqual(projectPriorityLabel('NEW_CODE'), 'NEW_CODE');
});
