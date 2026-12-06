import { EntityManager } from 'typeorm';
import { Attendance } from '../../../hr/entities/attendance.entity';
import { Employee } from '../../../hr/entities/employee.entity';
import { EmployeeReview, ReviewStatus } from '../../../hr/entities/employee-review.entity';
import { LeaveRequest, LeaveStatus } from '../../../hr/entities/leave-request.entity';
import { Payslip } from '../../../hr/entities/payslip.entity';
import { CampaignStatus, ReviewCampaign } from '../../../hr/entities/review-campaign.entity';
import { QuestionType, ReviewQuestion } from '../../../hr/entities/review-question.entity';
import type { HrService } from '../../../hr/hr.service';
import { Scenario } from './index';
import { previousScenarioMonth } from './period-close';
import { dateOffset } from './sales';
import { ensureScenarioActors } from './test-actors';

export interface HrScenarioContext {
  manager: EntityManager;
  hr: HrService;
  now: Date;
}

const marker = 'DEMO-S09';
const baseSalary = 8_000_000;

export const hrScenario: Scenario<HrScenarioContext> = {
  code: 'S09',
  title: 'Nhân sự Test, chấm công, nghỉ phép, lương nháp và đánh giá 360',
  async run({ manager, hr, now }) {
    const employees = manager.getRepository(Employee);
    const attendance = manager.getRepository(Attendance);
    const payslips = manager.getRepository(Payslip);
    const participants: Employee[] = [];
    let changed = false;

    for (const number of ['01', '02', '03']) {
      const key = { full_name: `Nhân viên Test ${number}`, note: marker };
      let employee = await employees.findOneBy(key);
      if (!employee) {
        employee = await hr.createEmployee({ ...key, department: 'Vận hành Test', base_salary: baseSalary });
        changed = true;
      }
      participants.push(employee);
    }

    // Anchor all dates to the first profile so retries across months reuse the same records.
    const anchor = participants[0].created_at;
    const previousMonth = previousScenarioMonth(anchor);
    const [year, month] = previousMonth.split('-').map(Number);
    const previousMonthEnd = dateOffset(`${dateOffset(anchor, 0).slice(0, 7)}-01`, -1);
    const previousMonthDates = [-2, -1, 0].map(offset => dateOffset(previousMonthEnd, offset))
      .filter(date => date >= dateOffset(anchor, -30));
    const recentDates = [-1, -2, -3].map(offset => dateOffset(anchor, offset));
    const attendanceDates = [...new Set([...previousMonthDates, ...recentDates])].slice(0, 3);

    for (const employee of participants) {
      for (const isoDate of attendanceDates) {
        const date = new Date(`${isoDate}T00:00:00`);
        const key = { employee_id: employee.id, date, note: marker };
        if (!await attendance.existsBy(key)) {
          await hr.createAttendance({
            ...key, work_hours: 8,
            check_in: new Date(`${isoDate}T08:00:00+07:00`),
            check_out: new Date(`${isoDate}T17:00:00+07:00`),
          });
          changed = true;
        }
      }
    }

    const leaves = manager.getRepository(LeaveRequest);
    const leaveKey = { employee_id: participants[0].id, reason: `${marker} Nghỉ phép Test` };
    let leave = await leaves.findOneBy(leaveKey);
    if (!leave) {
      const date = new Date(`${dateOffset(anchor, 1)}T00:00:00`);
      leave = await hr.createLeave({ ...leaveKey, start_date: date, end_date: date });
      changed = true;
    }
    if (leave.status !== LeaveStatus.APPROVED) {
      const [approver] = await ensureScenarioActors(manager, marker, ['Người duyệt nghỉ phép Test']);
      await hr.approveLeave(leave.id, approver.id, true);
      changed = true;
    }

    for (const employee of participants) {
      const key = { employee_id: employee.id, month, year, note: marker };
      if (!await payslips.existsBy(key)) {
        await hr.createPayslip({
          ...key, base_salary: baseSalary, is_paid: false,
          actual_work_days: attendanceDates.filter(date => date.startsWith(previousMonth)).length,
        });
        changed = true;
      }
    }

    const title = `${marker} Đánh giá 360 Test`;
    let campaign = await manager.getRepository(ReviewCampaign).findOneBy({ title });
    if (!campaign) {
      const question = { category: marker, content: 'Điểm phối hợp trong tình huống Test', type: QuestionType.RATING };
      if (!await manager.getRepository(ReviewQuestion).existsBy(question)) {
        await hr.createReviewQuestion(question);
      }
      campaign = await manager.transaction(tx => hr.createReviewCampaign({
        title, start_date: now, end_date: new Date(`${dateOffset(now, 14)}T23:59:59+07:00`),
        status: CampaignStatus.ACTIVE, config_json: [{ category: marker, count: 1 }],
        participant_ids: participants.map(employee => employee.id),
      }, tx));
      changed = true;
    }

    const reviews = await manager.getRepository(EmployeeReview).find({
      where: { campaign_id: campaign.id }, order: { id: 'ASC' }, take: 3,
    });
    for (const [index, review] of reviews.entries()) {
      if (review.status === ReviewStatus.PENDING) {
        const [question] = review.questions_json as ReviewQuestion[];
        await hr.submitEmployeeReview(review.id, { [`q_${question.id}`]: index + 3 }, { generateFeedback: false });
        changed = true;
      }
    }

    return changed ? 'created' : 'skipped';
  },
};
