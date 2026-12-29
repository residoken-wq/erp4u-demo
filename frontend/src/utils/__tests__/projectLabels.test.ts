import { deepStrictEqual, strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    PROJECT_STATUS_COLORS,
    TASK_STATUS_COLORS,
    TASK_VERSION_CONFLICT_MESSAGE,
    formatProjectCost,
    getApiErrorMessage,
    getTaskEditAccess,
    taskProjectLinks,
    isTaskOverdue,
    isTaskVersionConflict,
    projectPriorityLabel,
    projectStatusColor,
    projectStatusLabel,
    taskStatusColor,
    withTaskVersion,
} from '../projectLabels.ts';

test('Hiển thị trạng thái dự án, mốc và công việc', () => {
    strictEqual(projectStatusLabel('PLANNING'), 'Lập kế hoạch');
    strictEqual(projectStatusLabel('ACTIVE'), 'Đang chạy');
    strictEqual(projectStatusLabel('COMPLETED'), 'Hoàn thành');
    strictEqual(projectStatusLabel('ARCHIVED'), 'Đã lưu trữ');
    strictEqual(projectStatusLabel('ON_HOLD'), 'Tạm dừng');
    strictEqual(projectStatusLabel('CANCELLED'), 'Đã huỷ');
    strictEqual(projectStatusLabel('TODO'), 'Cần làm');
    strictEqual(projectStatusLabel('IN_PROGRESS'), 'Đang làm');
    strictEqual(projectStatusLabel('REVIEW'), 'Chờ duyệt');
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

test('Màu trạng thái dự án và công việc', () => {
    strictEqual(PROJECT_STATUS_COLORS.CANCELLED, 'red');
    strictEqual(projectStatusColor('CANCELLED'), 'red');
    strictEqual(projectStatusColor('UNKNOWN'), 'default');

    strictEqual(TASK_STATUS_COLORS.TODO, 'default');
    strictEqual(TASK_STATUS_COLORS.IN_PROGRESS, 'blue');
    strictEqual(TASK_STATUS_COLORS.REVIEW, 'orange');
    strictEqual(TASK_STATUS_COLORS.DONE, 'green');
    strictEqual(taskStatusColor('IN_PROGRESS'), 'blue');
    strictEqual(taskStatusColor('REVIEW'), 'orange');
});

test('Định dạng chi phí dự án', () => {
    strictEqual(formatProjectCost(null), '-');
    strictEqual(formatProjectCost(undefined), '-');
    strictEqual(formatProjectCost(0), '-');
    strictEqual(formatProjectCost('0.00'), '-');
    strictEqual(formatProjectCost(''), '-');
    strictEqual(formatProjectCost(1500000), `${(1500000).toLocaleString('vi-VN')}đ`);
    strictEqual(formatProjectCost('250000'), `${(250000).toLocaleString('vi-VN')}đ`);
});

test('Trích xuất thông báo lỗi API', () => {
    strictEqual(getApiErrorMessage({ response: { data: { message: 'Không có quyền' } } }, 'Lỗi'), 'Không có quyền');
    strictEqual(getApiErrorMessage({ response: { data: { message: ['Lỗi A', 'Lỗi B'] } } }, 'Lỗi'), 'Lỗi A, Lỗi B');
    strictEqual(getApiErrorMessage({ response: { data: { message: [] } } }, 'Lỗi mặc định'), 'Lỗi mặc định');
    strictEqual(getApiErrorMessage(new Error('network'), 'Lỗi mặc định'), 'Lỗi mặc định');
});

test('Kiểm tra quá hạn công việc chỉ khi chưa DONE', () => {
    const past = '2026-01-01T00:00:00.000Z';
    const future = '2027-01-01T00:00:00.000Z';
    const now = Date.parse('2026-06-01T00:00:00.000Z');
    strictEqual(isTaskOverdue(past, 'TODO', now), true);
    strictEqual(isTaskOverdue(past, 'REVIEW', now), true);
    strictEqual(isTaskOverdue(past, 'DONE', now), false);
    strictEqual(isTaskOverdue(future, 'TODO', now), false);
    strictEqual(isTaskOverdue(null, 'TODO', now), false);
});

test('Phân quyền sửa công việc cho người được giao, người tạo và người có quyền update', () => {
    deepStrictEqual(
        getTaskEditAccess({ creator_id: 2, assignee_id: 5 }, 5, false),
        { canFullEdit: false, isAssignee: true, canChangeStatus: true, isLimitedAssigneeEdit: true },
    );
    deepStrictEqual(
        getTaskEditAccess({ creator_id: 5, assignee_id: 5 }, 5, false),
        { canFullEdit: true, isAssignee: true, canChangeStatus: true, isLimitedAssigneeEdit: false },
    );
    deepStrictEqual(
        getTaskEditAccess({ creator_id: 2, assignee_id: 5 }, 5, true),
        { canFullEdit: true, isAssignee: true, canChangeStatus: true, isLimitedAssigneeEdit: false },
    );
    deepStrictEqual(
        getTaskEditAccess({ creator_id: 2, assignee_id: 5 }, 9, false),
        { canFullEdit: false, isAssignee: false, canChangeStatus: false, isLimitedAssigneeEdit: false },
    );
});

const source = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');

test('Đổi hoặc bỏ dự án gửi liên kết rỗng tường minh', () => {
    deepStrictEqual(taskProjectLinks({ project_id: 2 }), { project_id: 2, milestone_id: null });
    deepStrictEqual(taskProjectLinks({ milestone_id: 8 }), { project_id: null, milestone_id: null });
    deepStrictEqual(taskProjectLinks({ project_id: 2, milestone_id: 3 }), { project_id: 2, milestone_id: 3 });
    strictEqual(source('pages/TasksPage.tsx').includes('form.setFieldsValue({ milestone_id: null })'), true);
});

test('Gantt khoá cả hai nhóm việc và mốc khi thiếu quyền', () => {
    const gantt = source('components/ProjectGantt.tsx');
    strictEqual(gantt.split('isDisabled: !getTaskEditAccess(t, currentUser.id, canUpdate).canFullEdit').length, 3);
    strictEqual(gantt.includes('isDisabled: !canUpdate'), true);
});

test('CRM giữ loại nguồn trên form tạo nhanh', () => {
    strictEqual(source('pages/CrmPage.tsx').includes('reference_type: type'), true);
    strictEqual(source('components/QuickTaskModal.tsx').includes('<Form.Item name="reference_type" hidden>'), true);
});

test('Dashboard chỉ yêu cầu việc được giao cho tôi', () => {
    strictEqual(source('dashboard/dashboardData.tsx').includes('/tasks?mine=1&status_not=DONE&limit=5'), true);
});

test('Đóng gói version khi sửa việc và nhận diện lỗi 409', () => {
    deepStrictEqual(withTaskVersion({ status: 'DONE' }, { version: 3 }), { status: 'DONE', version: 3 });
    deepStrictEqual(withTaskVersion({ status: 'DONE' }, {}), { status: 'DONE' });
    deepStrictEqual(withTaskVersion({ status: 'DONE' }, null), { status: 'DONE' });
    const data = { message: TASK_VERSION_CONFLICT_MESSAGE };
    strictEqual(isTaskVersionConflict({ response: { status: 409, data } }), true);
    strictEqual(isTaskVersionConflict({ response: { status: 409, data: { message: 'Trùng tên việc' } } }), false);
    strictEqual(isTaskVersionConflict({ response: { status: 409 } }), false);
    strictEqual(isTaskVersionConflict({ response: { status: 400, data } }), false);
    strictEqual(isTaskVersionConflict(new Error('network')), false);
    strictEqual(
        TASK_VERSION_CONFLICT_MESSAGE,
        'Việc này vừa được người khác sửa. Tải lại để xem bản mới nhất.',
    );
});
