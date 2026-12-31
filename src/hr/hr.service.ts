import { candidateExpired, expiredLink } from '../common/portal-links';
import { Injectable, NotFoundException, BadRequestException, ConflictException, OnModuleInit, Inject, Optional, Logger, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, EntityManager, In, LessThan, MoreThanOrEqual, Not, QueryFailedError } from 'typeorm';
import { Employee } from './entities/employee.entity';
import { Attendance, AttendanceStatus } from './entities/attendance.entity';
import { LeaveRequest, LeaveStatus, LeaveType } from './entities/leave-request.entity';
import { LeaveEntitlement } from './entities/leave-entitlement.entity';
import { AssetAssignment } from './entities/asset-assignment.entity';
import { Payslip, PAYSLIP_PERIOD_UNIQUE_INDEX } from './entities/payslip.entity';
import { TrainingPlan } from './entities/training-plan.entity';
import { WorkShift, AttendanceCalcType } from './entities/work-shift.entity';
import { JobPost, JobPostStatus } from './entities/job-post.entity';
import { Candidate, CandidateStatus } from './entities/candidate.entity';
import { Assessment, AssessmentStatus } from './entities/assessment.entity';
import { Interview, InterviewStatus } from './entities/interview.entity';
import { ReviewQuestion } from './entities/review-question.entity';
import { ReviewCampaign, CampaignStatus } from './entities/review-campaign.entity';
import { EmployeeReview, ReviewStatus } from './entities/employee-review.entity';
import { ActivityLog } from '../system/entities/activity-log.entity';
import { SystemConfig } from '../system/system-config.entity';
import { FinanceService } from '../finance/finance.service';
import { ConfigService } from '@nestjs/config';
import { AI_ASSISTANT_SERVICE, AiAssistantBridge } from '../common/extension-points';
import { EmailService } from '../common/services/email.service';
import { createHash, randomUUID } from 'crypto';
import { isEmail } from 'class-validator';
import { TenantConfigService } from '../common/tenancy/tenant-config.service';
import { TenantContext } from '../common/tenancy/tenant-context';
import { resolveTenantPublicAppUrl } from '../common/tenancy/public-app-url';
import { HR_PAYROLL_PERIOD_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { dayBoundsVN, monthBoundsVN, shiftBusinessDate, toBusinessDate, todayVN } from '../common/business-date';
import { LIST_LIMIT as HR_LIST_LIMIT, limitedList, listWithOpenRows } from '../common/limited-list';
import { resolveEmailBrandName, stripEmailNewlines } from '../common/utils/company-brand.util';

const CANDIDATE_EMAIL_SETTING = 'HR_CANDIDATE_EMAIL_ENABLED';
const CANDIDATE_EMAIL_SENT = 'SEND_CANDIDATE_EMAIL';
const CANDIDATE_EMAIL_STALE_MS = 10 * 60_000;
type CandidateEmailStatus = 'SENDING' | 'SENT' | 'FAILED';

function maskEmail(address: string): string {
    const at = address.lastIndexOf('@');
    if (at <= 0) return '***';
    return `${address[0]}***${address.slice(at)}`;
}
const HTML_ENTITIES: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

function escapeHtml(value: unknown): string {
    return String(value).replace(/[&<>"']/g, char => HTML_ENTITIES[char]);
}

const PAYSLIP_CALC_INPUT_FIELDS: ReadonlyArray<keyof Payslip> = [
    'employee_id',
    'base_salary',
    'standard_work_days',
    'actual_work_days',
    'allowance_meal',
    'allowance_transport',
    'allowance_phone',
    'bonus',
    'include_insurance',
    'union_fee',
    'tax_income',
    'other_deductions',
];

const PAYSLIP_SERVER_MANAGED_FIELDS: ReadonlyArray<keyof Payslip> = [
    'id',
    'is_approved',
    'is_paid',
    'paid_date',
    'actual_salary',
    'gross_income',
    'bhxh_company',
    'bhyt_company',
    'bhtn_company',
    'bhxh_employee',
    'bhyt_employee',
    'bhtn_employee',
    'net_salary',
    'work_days_source',
    'standard_work_days_source',
    'overtime_hours',
    'break_hours',
    'created_at',
    'updated_at',
];

function stripServerManagedPayslipFields(data: Partial<Payslip>): Partial<Payslip> {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
        if (!PAYSLIP_SERVER_MANAGED_FIELDS.includes(key as keyof Payslip) && key !== 'employee' && key !== 'standard_work_days_defaulted') {
            cleaned[key] = value;
        }
    }
    return cleaned as Partial<Payslip>;
}

type PayrollPeriod = Pick<Payslip, 'employee_id' | 'month' | 'year'>;
const DUPLICATE_PAYSLIP_MESSAGE = 'Nhân viên đã có phiếu lương trong kỳ này.';

function rethrowPayslipPeriodConflict(error: unknown): never {
    if (error instanceof QueryFailedError
        && error.driverError?.code === '23505'
        && error.driverError?.constraint === PAYSLIP_PERIOD_UNIQUE_INDEX) {
        throw new ConflictException(DUPLICATE_PAYSLIP_MESSAGE);
    }
    throw error;
}

function normalizePayslipPaymentDate(raw: unknown) {
    try {
        // Không gửi ngày (undefined/null/chuỗi rỗng) thì lấy thời điểm hiện tại như trước.
        const value = raw == null || (typeof raw === 'string' && raw.trim() === '')
            ? new Date()
            : typeof raw === 'string' ? raw.trim() : raw;
        // Interpret an unzoned wall time in Vietnam, independent of the server timezone.
        const input = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)
            ? `${value}+07:00`
            : value;
        if (typeof input !== 'string' && !(input instanceof Date)) throw new RangeError();
        const txDate = toBusinessDate(input);
        const paidDate = input instanceof Date ? input : new Date(input);
        if (!Number.isFinite(paidDate.getTime())) throw new RangeError();
        return { txDate, paidDate };
    } catch {
        throw new BadRequestException('Ngày chi trả không hợp lệ (dùng YYYY-MM-DD hoặc thời điểm ISO có múi giờ)');
    }
}

@Injectable()
export class HrService {
    private readonly logger = new Logger(HrService.name);

    constructor(
        @InjectRepository(Employee) private employeeRepo: Repository<Employee>,
        @InjectRepository(Attendance) private attendanceRepo: Repository<Attendance>,
        @InjectRepository(LeaveRequest) private leaveRepo: Repository<LeaveRequest>,
        @InjectRepository(LeaveEntitlement) private entitlementRepo: Repository<LeaveEntitlement>,
        @InjectRepository(AssetAssignment) private assetRepo: Repository<AssetAssignment>,
        @InjectRepository(Payslip) private payslipRepo: Repository<Payslip>,
        @InjectRepository(TrainingPlan) private trainingRepo: Repository<TrainingPlan>,
        @InjectRepository(WorkShift) private shiftRepo: Repository<WorkShift>,
        @InjectRepository(JobPost) private jobPostRepo: Repository<JobPost>,
        @InjectRepository(Candidate) private candidateRepo: Repository<Candidate>,
        @InjectRepository(Assessment) private assessmentRepo: Repository<Assessment>,
        @InjectRepository(Interview) private interviewRepo: Repository<Interview>,
        @InjectRepository(ReviewQuestion) private reviewQuestionRepo: Repository<ReviewQuestion>,
        @InjectRepository(ReviewCampaign) private reviewCampaignRepo: Repository<ReviewCampaign>,
        @InjectRepository(EmployeeReview) private employeeReviewRepo: Repository<EmployeeReview>,
        @InjectRepository(ActivityLog) private activityLogRepo: Repository<ActivityLog>,
        private configService: ConfigService,
        @Optional() @Inject(AI_ASSISTANT_SERVICE) private aiService: AiAssistantBridge | undefined,
        private emailService: EmailService,
        @Optional() @Inject(forwardRef(() => FinanceService)) private readonly financeService?: FinanceService,
        @Optional() private readonly tenantConfigService?: TenantConfigService,
    ) { }

    private async getCandidatePortalUrl(token: string): Promise<URL> {
        const base = await resolveTenantPublicAppUrl(
            this.tenantConfigService,
            () => this.configService.get<string>('PUBLIC_APP_URL'),
        );
        if (!base) {
            throw new BadRequestException('Chưa cấu hình địa chỉ cổng ứng viên (PUBLIC_APP_URL) cho doanh nghiệp này.');
        }
        return new URL(`${base.href.replace(/\/+$/, '')}/portal/recruitment/${token}`);
    }

    // ==================== WORK SHIFT ====================
    async findAllShifts() {
        return this.shiftRepo.find({ order: { name: 'ASC' } });
    }

    async createShift(data: Partial<WorkShift>) {
        const shift = this.shiftRepo.create(data);
        return this.shiftRepo.save(shift);
    }

    async updateShift(id: number, data: Partial<WorkShift>) {
        await this.shiftRepo.update(id, data);
        return this.shiftRepo.findOne({ where: { id } });
    }

    async deleteShift(id: number) {
        return this.shiftRepo.delete(id);
    }

    // ==================== EMPLOYEE ====================
    async findAllEmployees() {
        return this.employeeRepo.find({ relations: ['user', 'work_shift'], order: { id: 'DESC' } });
    }

    async findOneEmployee(id: number) {
        const emp = await this.employeeRepo.findOne({ where: { id }, relations: ['user', 'work_shift'] });
        if (!emp) throw new NotFoundException('Employee not found');
        return emp;
    }


    async findEmployeeByUserId(userId: number) {
        return this.employeeRepo.findOne({ where: { user_id: userId }, relations: ['user', 'work_shift'] });
    }

    async createEmployee(data: Partial<Employee>) {
        const employee = this.employeeRepo.create(data);
        return this.employeeRepo.save(employee);
    }

    async updateEmployee(id: number, data: Partial<Employee>) {
        await this.employeeRepo.update(id, data);
        return this.findOneEmployee(id);
    }

    async deleteEmployee(id: number) {
        return this.employeeRepo.delete(id);
    }

    // ==================== ATTENDANCE ====================
    async findAttendances(employeeId?: number, month?: number, year?: number, limit?: number) {
        const where: any = {};
        if (employeeId) where.employee_id = employeeId;

        // Filter by month/year if provided
        if (month && year) {
            const startDate = new Date(year, month - 1, 1);
            const endDate = new Date(year, month, 0);
            where.date = Between(startDate, endDate);
        }

        return this.attendanceRepo.find({
            where,
            relations: ['employee'],
            order: { date: 'DESC', check_in: 'DESC' },
            ...(limit ? { take: limit } : {}),
        });
    }

    async checkIn(employeeId: number) {
        employeeId = Number(employeeId);
        if (!Number.isInteger(employeeId) || employeeId <= 0) {
            throw new BadRequestException('Nhân viên chấm công không hợp lệ.');
        }
        const now = new Date();
        const today = todayVN(now);
        const [year, month] = today.split('-').map(Number);
        const period = { employee_id: employeeId, month, year };
        const attendanceDate = today as unknown as Date;

        return this.attendanceRepo.manager.transaction(async (manager) => {
            await this.lockPayrollPeriod(manager, period);
            const repo = manager.getRepository(Attendance);
            const attendance = await repo.findOne({
                where: { employee_id: employeeId, date: attendanceDate },
                order: { check_in: 'DESC' },
            });

            if (attendance && !attendance.check_out) {
                return { message: 'Đang trong ca làm việc (chưa check-out)', attendance };
            }

            await this.assertAttendanceCreationOpen(manager, period);
            const employee = await manager.getRepository(Employee).findOne({
                where: { id: employeeId },
                relations: ['work_shift'],
            });
            const dayStartMs = dayBoundsVN(today).start.getTime();
            let isLate = now.getTime() >= dayStartMs + 9 * 60 * 60_000;

            if (employee?.work_shift?.start_time) {
                const [hours, minutes] = employee.work_shift.start_time.split(':').map(Number);
                const tolerance = employee.work_shift.late_tolerance_minutes || 0;
                const shiftStartMs = dayStartMs + (hours * 60 + minutes + tolerance) * 60_000;
                isLate = now.getTime() > shiftStartMs;
            }

            return repo.save(repo.create({
                employee_id: employeeId,
                date: attendanceDate,
                check_in: now,
                status: isLate ? AttendanceStatus.LATE : AttendanceStatus.PRESENT,
            }));
        });
    }

    private parseShiftClock(clock?: string | null): [number, number, number] | null {
        if (!clock || typeof clock !== 'string') return null;
        const parts = clock.trim().split(':').map(Number);
        if (parts.length < 2) return null;
        const [hours, minutes, seconds = 0] = parts;
        if (
            !Number.isInteger(hours) || hours < 0 || hours > 23 ||
            !Number.isInteger(minutes) || minutes < 0 || minutes > 59 ||
            !Number.isInteger(seconds) || seconds < 0 || seconds > 59
        ) {
            return null;
        }
        return [hours, minutes, seconds];
    }

    private computeBreakOverlapMs(
        checkInMs: number,
        checkOutMs: number,
        breakStartClock: string,
        breakEndClock: string,
    ): number {
        const startParts = this.parseShiftClock(breakStartClock);
        const endParts = this.parseShiftClock(breakEndClock);
        if (!startParts || !endParts) return 0;

        // Giờ nghỉ của ca là giờ Việt Nam: dựng mốc nghỉ trên ngày nghiệp vụ (+07:00)
        // của giờ vào, không phụ thuộc múi giờ của máy chủ.
        const HOUR_MS = 60 * 60 * 1000;
        const DAY_MS = 24 * HOUR_MS;
        const dayStartMs = dayBoundsVN(toBusinessDate(new Date(checkInMs))).start.getTime();
        const clockMs = (parts: [number, number, number]) =>
            parts[0] * HOUR_MS + parts[1] * 60 * 1000 + parts[2] * 1000;
        const breakStartMs = dayStartMs + clockMs(startParts);
        const breakEndMs = dayStartMs + clockMs(endParts);

        const overlap = (aStart: number, aEnd: number) =>
            Math.max(0, Math.min(checkOutMs, aEnd) - Math.max(checkInMs, aStart));

        if (breakEndMs <= breakStartMs) {
            return overlap(breakStartMs, breakEndMs + DAY_MS) +
                overlap(breakStartMs - DAY_MS, breakEndMs);
        }

        let total = overlap(breakStartMs, breakEndMs);
        if (checkOutMs > breakEndMs + 12 * HOUR_MS) {
            total += overlap(breakStartMs + DAY_MS, breakEndMs + DAY_MS);
        }
        return total;
    }

    calculateAttendanceHours(
        checkInInput: Date | string,
        checkOutInput: Date | string,
        workShift?: Pick<WorkShift, 'calc_type' | 'break_start' | 'break_end'> | null,
    ): { workHours: number; breakHours: number } {
        const checkIn = checkInInput instanceof Date ? checkInInput : new Date(checkInInput);
        const checkOut = checkOutInput instanceof Date ? checkOutInput : new Date(checkOutInput);
        if (!Number.isFinite(checkIn.getTime()) || !Number.isFinite(checkOut.getTime())) {
            return { workHours: 0, breakHours: 0 };
        }
        const rawMs = Math.max(0, checkOut.getTime() - checkIn.getTime());
        let overlapMs = 0;
        if (
            workShift?.calc_type === AttendanceCalcType.HOURLY &&
            workShift.break_start &&
            workShift.break_end
        ) {
            overlapMs = Math.min(
                rawMs,
                this.computeBreakOverlapMs(
                    checkIn.getTime(),
                    checkOut.getTime(),
                    workShift.break_start,
                    workShift.break_end,
                ),
            );
        }
        const netMs = Math.max(0, rawMs - overlapMs);
        return {
            workHours: Math.round((netMs / (1000 * 60 * 60)) * 100) / 100,
            breakHours: Math.round((overlapMs / (1000 * 60 * 60)) * 100) / 100,
        };
    }

    calculateAttendanceWorkHours(
        checkInInput: Date | string,
        checkOutInput: Date | string,
        workShift?: Pick<WorkShift, 'calc_type' | 'break_start' | 'break_end'> | null,
    ): number {
        return this.calculateAttendanceHours(checkInInput, checkOutInput, workShift).workHours;
    }

    async checkOut(employeeId: number) {
        const today = todayVN() as unknown as Date;

        const attendance = await this.attendanceRepo.findOne({
            where: { employee_id: employeeId, date: today },
            order: { check_in: 'DESC' }
        });

        if (!attendance) {
            throw new NotFoundException('No check-in record for today');
        }

        if (attendance.check_out) {
            return { message: 'Already checked out today', attendance };
        }

        await this.assertPayrollOpen(attendance.employee_id, attendance.date);
        attendance.check_out = new Date();

        // Calculate work hours
        if (attendance.check_in) {
            const employee = this.employeeRepo
                ? await this.employeeRepo.findOne({
                    where: { id: attendance.employee_id },
                    relations: ['work_shift'],
                })
                : null;
            const { workHours, breakHours } = this.calculateAttendanceHours(
                attendance.check_in,
                attendance.check_out,
                employee?.work_shift,
            );
            attendance.work_hours = workHours;
            attendance.break_hours = breakHours;
        }

        return this.attendanceRepo.save(attendance);
    }

    private toPayrollMonthKey(date: Date | string): number {
        // TypeORM returns date columns as YYYY-MM-DD strings.
        if (date instanceof Date) return date.getFullYear() * 12 + date.getMonth() + 1;
        const [year, month] = String(date).split('-').map(Number);
        return year * 12 + month;
    }

    private async assertPayrollRangesOpen(
        ranges: Array<{ employeeId: number; start: Date | string; end?: Date | string }>,
        manager?: EntityManager,
    ) {
        const parsed = ranges.map((range) => ({
            employeeId: range.employeeId,
            first: this.toPayrollMonthKey(range.start),
            last: this.toPayrollMonthKey(range.end ?? range.start),
        }));

        if (!manager) {
            const employeeIds = Array.from(new Set(parsed.map((item) => item.employeeId)));
            for (const employeeId of employeeIds) {
                const paid = await this.payslipRepo.find({ where: { employee_id: employeeId, is_paid: true } });
                const empRanges = parsed.filter((item) => item.employeeId === employeeId);
                if (paid.some(({ month, year }) => {
                    const key = year * 12 + month;
                    return empRanges.some((r) => key >= r.first && key <= r.last);
                })) {
                    throw new ConflictException('Kỳ lương đã được thanh toán.');
                }
            }
            return;
        }

        // Khoá kỳ lương theo (employee_id, year, month) tăng dần để không deadlock khi đổi nhân viên/ngày.
        const periodMap = new Map<string, PayrollPeriod>();
        for (const item of parsed) {
            if (!Number.isFinite(item.first) || !Number.isFinite(item.last) || item.last < item.first) continue;
            if (item.last - item.first > 24) continue;
            for (let key = item.first; key <= item.last; key++) {
                const year = Math.floor((key - 1) / 12);
                const month = ((key - 1) % 12) + 1;
                periodMap.set(`${item.employeeId}:${year}:${month}`, {
                    employee_id: item.employeeId,
                    month,
                    year,
                });
            }
        }
        const sortedPeriods = Array.from(periodMap.values()).sort(
            (a, b) => a.employee_id - b.employee_id || a.year - b.year || a.month - b.month,
        );
        for (const period of sortedPeriods) {
            await this.lockPayrollPeriod(manager, period);
        }

        // Khoá cả phiếu lương chưa thanh toán theo employee_id và id tăng dần để chặn xen kẽ với payPayslip.
        const employeeIds = Array.from(new Set(parsed.map((item) => item.employeeId))).sort((a, b) => a - b);
        const payslipRepo = manager.getRepository(Payslip);
        for (const employeeId of employeeIds) {
            const payslips = await payslipRepo.find({
                where: { employee_id: employeeId },
                lock: { mode: 'pessimistic_write' },
                order: { id: 'ASC' },
            });
            const empRanges = parsed.filter((item) => item.employeeId === employeeId);
            if (payslips.some((payslip) => {
                if (!payslip.is_paid) return false;
                const key = payslip.year * 12 + payslip.month;
                return empRanges.some((r) => key >= r.first && key <= r.last);
            })) {
                throw new ConflictException('Kỳ lương đã được thanh toán.');
            }
        }
    }

    private async assertPayrollOpen(
        employeeId: number,
        start: Date | string,
        end: Date | string = start,
        manager?: EntityManager,
    ) {
        await this.assertPayrollRangesOpen([{ employeeId, start, end }], manager);
    }

    async createAttendance(data: Partial<Attendance>) {
        const { id, employee, break_hours: _ignoredBreakHours, ...fields } = data;
        const employeeId = Number(fields.employee_id ?? employee?.id);
        if (!Number.isInteger(employeeId) || employeeId <= 0) {
            throw new BadRequestException('Nhân viên chấm công không hợp lệ.');
        }

        const date: Date | string = fields.date;
        let year: number;
        let month: number;
        try {
            if (date instanceof Date && Number.isFinite(date.getTime())) {
                year = date.getFullYear();
                month = date.getMonth() + 1;
            } else {
                // PostgreSQL stores the calendar date from date strings.
                [year, month] = toBusinessDate(String(date).slice(0, 10)).split('-').map(Number);
            }
        } catch {
            throw new BadRequestException('Ngày chấm công không hợp lệ.');
        }

        const period = { employee_id: employeeId, month, year };
        return this.attendanceRepo.manager.transaction(async (manager) => {
            await this.lockPayrollPeriod(manager, period);
            await this.assertAttendanceCreationOpen(manager, period);
            const repo = manager.getRepository(Attendance);
            const nextFields: Partial<Attendance> = { ...fields, employee_id: employeeId };
            if (nextFields.check_in && nextFields.check_out) {
                const employee = await manager.getRepository(Employee).findOne({
                    where: { id: employeeId },
                    relations: ['work_shift'],
                });
                const { workHours, breakHours } = this.calculateAttendanceHours(
                    nextFields.check_in,
                    nextFields.check_out,
                    employee?.work_shift,
                );
                nextFields.work_hours = workHours;
                nextFields.break_hours = breakHours;
            }
            return repo.save(repo.create(nextFields));
        });
    }

    private async assertAttendanceCreationOpen(manager: EntityManager, period: PayrollPeriod) {
        // Lock unpaid rows too, so payment and attendance cannot overlap.
        const payslips = await manager.getRepository(Payslip).find({
            where: period,
            lock: { mode: 'pessimistic_write' },
            order: { id: 'ASC' },
        });
        if (payslips.some(payslip => payslip.is_paid)) {
            throw new ConflictException('Kỳ lương đã được thanh toán.');
        }
    }

    async findOneAttendance(id: number) {
        return this.attendanceRepo.findOne({ where: { id }, relations: ['employee'] });
    }

    async updateAttendance(id: number, data: Partial<Attendance>) {
        return this.attendanceRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(Attendance);
            const attendance = await repo.findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
            });
            if (!attendance) throw new NotFoundException('Không tìm thấy chấm công.');
            const employeeId = data.employee_id ?? attendance.employee_id;
            const date = data.date ?? attendance.date;
            const ranges: Array<{ employeeId: number; start: Date | string }> = [
                { employeeId: attendance.employee_id, start: attendance.date },
            ];
            if (employeeId !== attendance.employee_id || date !== attendance.date) {
                ranges.push({ employeeId, start: date });
            }
            await this.assertPayrollRangesOpen(ranges, manager);
            const { id: bodyId, employee: bodyEmp, break_hours: _ignoredBreakHours, ...rest } = data;
            const fields: Partial<Attendance> = Object.fromEntries(
                Object.entries(rest).filter(([, value]) => value !== undefined),
            ) as Partial<Attendance>;
            const nextCheckIn = fields.check_in !== undefined ? fields.check_in : attendance.check_in;
            const nextCheckOut = fields.check_out !== undefined ? fields.check_out : attendance.check_out;
            if ((fields.check_in !== undefined || fields.check_out !== undefined) && (!nextCheckIn || !nextCheckOut)) {
                // Bỏ giờ ra (hoặc giờ vào) thì số giờ cũ không còn đúng; cột work_hours NOT NULL nên về 0.
                fields.work_hours = 0;
                fields.break_hours = null;
            } else if ((fields.check_in !== undefined || fields.check_out !== undefined) && nextCheckIn && nextCheckOut) {
                const employee = this.employeeRepo
                    ? await manager.getRepository(Employee).findOne({
                        where: { id: employeeId },
                        relations: ['work_shift'],
                    })
                    : null;
                const { workHours, breakHours } = this.calculateAttendanceHours(
                    nextCheckIn,
                    nextCheckOut,
                    employee?.work_shift,
                );
                fields.work_hours = workHours;
                fields.break_hours = breakHours;
            }
            await repo.update(id, fields);
            return repo.findOne({ where: { id }, relations: ['employee'] });
        });
    }

    async deleteAttendance(id: number) {
        return this.attendanceRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(Attendance);
            const attendance = await repo.findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
            });
            if (attendance) {
                await this.assertPayrollOpen(attendance.employee_id, attendance.date, attendance.date, manager);
            }
            return repo.delete(id);
        });
    }

    async findOneLeave(id: number) {
        return this.leaveRepo.findOne({ where: { id }, relations: ['employee'] });
    }

    // ==================== LEAVE REQUEST ====================
    private leaveFilters(status?: LeaveStatus, employeeId?: number, year?: number) {
        return {
            ...(status && { status }),
            ...(employeeId && { employee_id: employeeId }),
            // Chuỗi YYYY-MM-DD: so trực tiếp với cột date, tránh lệch múi giờ của Date JS ở ngày 31/12.
            ...(year && { start_date: Between(`${year}-01-01` as unknown as Date, `${year}-12-31` as unknown as Date) }),
        };
    }

    async findAllLeaves(status?: LeaveStatus, employeeId?: number, year?: number) {
        const where = this.leaveFilters(status, employeeId, year);
        return this.leaveRepo.find({
            where,
            relations: ['employee', 'approved_by'],
            order: { created_at: 'DESC' }
        });
    }

    async findLimitedLeaves(status?: LeaveStatus, year?: number) {
        const where = this.leaveFilters(status, undefined, year);
        const options = {
            relations: ['employee', 'approved_by'],
            order: { created_at: 'DESC', id: 'DESC' } as const,
        };
        // Reserve space for every pending request, even when they alone exceed the cap.
        const pending = !status || status === LeaveStatus.PENDING
            ? await this.leaveRepo.find({ ...options, where: { ...where, status: LeaveStatus.PENDING } })
            : [];
        if (status === LeaveStatus.PENDING) return limitedList(pending, pending.length);
        const processed = { ...where, status: status || Not(LeaveStatus.PENDING) };
        const take = HR_LIST_LIMIT - pending.length;
        if (take <= 0) {
            return limitedList(pending, pending.length + await this.leaveRepo.count({ where: processed }));
        }
        const [rows, count] = await this.leaveRepo.findAndCount({ ...options, where: processed, take });
        const items = [...pending, ...rows].sort((a, b) =>
            b.created_at.getTime() - a.created_at.getTime() || b.id - a.id);
        return limitedList(items, pending.length + count);
    }

    async lockedLeaveIds(items: LeaveRequest[]) {
        const ids = items.filter(row => row.status === LeaveStatus.PENDING).map(row => row.id);
        if (!ids.length) return [];
        const rows = await this.leaveRepo.createQueryBuilder('lr')
            .select('lr.id', 'id').distinct(true)
            .innerJoin(Payslip, 'p', 'p.employee_id = lr.employee_id AND p.is_paid = true')
            .where('lr.id = ANY(:ids)', { ids })
            .andWhere(`p.year * 12 + p.month BETWEEN
                EXTRACT(YEAR FROM lr.start_date) * 12 + EXTRACT(MONTH FROM lr.start_date)
                AND EXTRACT(YEAR FROM lr.end_date) * 12 + EXTRACT(MONTH FROM lr.end_date)`)
            .getRawMany<{ id: number }>();
        return rows.map(row => row.id);
    }

    async createLeave(data: Partial<LeaveRequest>) {
        // Calculate days if not explicitly provided by frontend
        if (data.start_date && data.end_date && !data.days) {
            const start = new Date(data.start_date);
            const end = new Date(data.end_date);
            data.days = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
        }
        // Ensure days is a valid number (support 0.5 for half-day)
        if (data.days !== undefined) {
            data.days = Number(data.days);
            if (data.days < 0.5) data.days = 0.5; // Minimum 0.5 day
        }
        const { id, ...fields } = data;
        const leave = this.leaveRepo.create({ ...fields, status: LeaveStatus.PENDING });
        return this.leaveRepo.save(leave);
    }

    async approveLeave(id: number, approverId: number, approved: boolean, rejectReason?: string) {
        return this.leaveRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(LeaveRequest);
            const leave = await repo.findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
            });
            if (!leave) throw new NotFoundException('Leave request not found');

            await this.assertPayrollOpen(leave.employee_id, leave.start_date, leave.end_date, manager);
            const status = approved ? LeaveStatus.APPROVED : LeaveStatus.REJECTED;
            if (leave.status === status) return leave;
            if (leave.status !== LeaveStatus.PENDING) {
                throw new ConflictException('Đơn nghỉ phép đã được xử lý.');
            }
            leave.status = status;
            leave.approved_by_id = approverId;
            leave.approved_at = new Date();
            if (!approved && rejectReason) leave.reject_reason = rejectReason;

            return repo.save(leave);
        });
    }

    async deleteLeave(id: number) {
        return this.leaveRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(LeaveRequest);
            const leave = await repo.findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
            });
            if (leave) {
                if (leave.status !== LeaveStatus.PENDING) {
                    throw new ConflictException('Đơn nghỉ phép đã được xử lý.');
                }
                await this.assertPayrollOpen(leave.employee_id, leave.start_date, leave.end_date, manager);
            }
            return repo.delete(id);
        });
    }

    // ==================== LEAVE ENTITLEMENT ====================
    async findEntitlements(employeeId?: number, year?: number) {
        const where: any = {};
        if (employeeId) where.employee_id = employeeId;
        if (year) where.year = year;
        return this.entitlementRepo.find({ where, relations: ['employee'], order: { year: 'DESC' } });
    }

    async createEntitlement(data: Partial<LeaveEntitlement>) {
        // Check if entitlement already exists for this employee+year
        const existing = await this.entitlementRepo.findOne({
            where: { employee_id: data.employee_id, year: data.year }
        });

        if (existing) {
            // Update existing
            await this.entitlementRepo.update(existing.id, {
                annual_days: data.annual_days,
                carried_days: data.carried_days,
            });
            return this.entitlementRepo.findOne({ where: { id: existing.id }, relations: ['employee'] });
        }

        // Create new
        const entitlement = this.entitlementRepo.create(data);
        return this.entitlementRepo.save(entitlement);
    }

    async updateEntitlement(id: number, data: Partial<LeaveEntitlement>) {
        await this.entitlementRepo.update(id, data);
        return this.entitlementRepo.findOne({ where: { id }, relations: ['employee'] });
    }

    async getLeaveCarryoverConfig(): Promise<{
        enabled: boolean;
        max_days: number;
        deadline_month: number;
        deadline_day: number;
    }> {
        let rawEnabled: string | undefined;
        let rawMax: string | undefined;
        if (this.tenantConfigService) {
            rawEnabled = await this.tenantConfigService.get('HR_LEAVE_CARRYOVER_ENABLED', {
                fallbackToEnv: false,
                bypassCache: true,
            });
            rawMax = await this.tenantConfigService.get('HR_LEAVE_CARRYOVER_MAX_DAYS', {
                fallbackToEnv: false,
                bypassCache: true,
            });
        }
        const enabled = String(rawEnabled ?? '').trim().toLowerCase() === 'true';
        const parsedMax = Number(rawMax);
        const maxDays = Number.isFinite(parsedMax) && parsedMax >= 0
            ? Math.round(parsedMax * 10) / 10
            : 0;
        return {
            enabled,
            max_days: maxDays,
            deadline_month: 3,
            deadline_day: 31,
        };
    }

    async saveLeaveCarryoverConfig(data: { enabled?: boolean; max_days?: number }) {
        const enabled = Boolean(data?.enabled);
        const rawMax = Number(data?.max_days ?? 0);
        if (!Number.isFinite(rawMax) || rawMax < 0 || rawMax > 365) {
            throw new BadRequestException('Số ngày phép chuyển tối đa phải từ 0 đến 365.');
        }
        const maxDays = Math.round(rawMax * 10) / 10;
        if (this.tenantConfigService) {
            await this.tenantConfigService.set(
                'HR_LEAVE_CARRYOVER_ENABLED',
                enabled ? 'true' : 'false',
                { description: 'Bật chuyển phép năm còn lại sang năm sau (hạn dùng 31/03)' },
            );
            await this.tenantConfigService.set(
                'HR_LEAVE_CARRYOVER_MAX_DAYS',
                String(maxDays),
                { description: 'Số ngày phép năm tối đa được chuyển sang năm sau' },
            );
        }
        return {
            enabled,
            max_days: maxDays,
            deadline_month: 3,
            deadline_day: 31,
        };
    }

    private splitLeaveDaysInRange(
        leave: LeaveRequest,
        periodStart: string,
        periodEnd: string,
    ): number {
        const DAY_MS = 24 * 60 * 60 * 1000;
        const utcMs = (dateStr: string) => new Date(`${dateStr}T00:00:00.000Z`).getTime();
        const leaveStart = this.toPeriodDateKey(leave.start_date);
        const leaveEnd = this.toPeriodDateKey(leave.end_date ?? leave.start_date);
        if (!leaveStart || !leaveEnd) return 0;
        if (leaveEnd < periodStart || leaveStart > periodEnd) return 0;

        const declaredDays = Number(leave.days);
        if (!Number.isFinite(declaredDays) || declaredDays <= 0) return 0;

        if (leaveStart >= periodStart && leaveEnd <= periodEnd) {
            return Math.round(declaredDays * 10) / 10;
        }

        const overlapStart = leaveStart > periodStart ? leaveStart : periodStart;
        const overlapEnd = leaveEnd < periodEnd ? leaveEnd : periodEnd;
        const overlapCalendarDays = Math.floor((utcMs(overlapEnd) - utcMs(overlapStart)) / DAY_MS) + 1;
        const totalSpanDays = Math.floor((utcMs(leaveEnd) - utcMs(leaveStart)) / DAY_MS) + 1;

        if (declaredDays <= totalSpanDays) {
            const daysBeforeOverlap = Math.floor((utcMs(overlapStart) - utcMs(leaveStart)) / DAY_MS);
            const allocated = Math.min(overlapCalendarDays, Math.max(0, declaredDays - daysBeforeOverlap));
            return Math.round(allocated * 10) / 10;
        }

        const proportional = (declaredDays * overlapCalendarDays) / totalSpanDays;
        return Math.round(proportional * 10) / 10;
    }

    private roundLeaveDays(value: number): number {
        return Math.round(value * 10) / 10;
    }

    async getLeaveBalance(employeeId: number, year: number, asOfDate?: string) {
        const targetYear = Number(year);
        if (!Number.isInteger(targetYear) || targetYear <= 0) {
            throw new BadRequestException('Năm không hợp lệ.');
        }
        const effectiveAsOf = asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) ? asOfDate : todayVN();
        const policy = await this.getLeaveCarryoverConfig();

        const approvedLeaves = await this.leaveRepo.find({
            where: {
                employee_id: employeeId,
                leave_type: LeaveType.ANNUAL,
                status: LeaveStatus.APPROVED,
            }
        });

        let hireYear: number | null = null;
        if (this.employeeRepo?.findOne) {
            const emp = await this.employeeRepo.findOne({ where: { id: employeeId } });
            const hireKey = emp?.hire_date ? this.toPeriodDateKey(emp.hire_date) : null;
            if (hireKey) hireYear = Number(hireKey.slice(0, 4));
        }

        const sumUsedInRange = (startDate: string, endDate: string): number =>
            this.roundLeaveDays(
                approvedLeaves.reduce((sum, leave) => sum + this.splitLeaveDaysInRange(leave, startDate, endDate), 0),
            );

        const hasYearActivity = async (y: number): Promise<boolean> => {
            const ent = await this.entitlementRepo.findOne({ where: { employee_id: employeeId, year: y } });
            if (ent) return true;
            return sumUsedInRange(`${y}-01-01`, `${y}-12-31`) > 0;
        };

        const computeForYear = async (y: number, evalDate: string, depth: number): Promise<{
            year: number;
            annual_days: number;
            carried_days: number;
            total_days: number;
            used_days: number;
            remaining_days: number;
            carryover_enabled?: boolean;
            carryover_max_days?: number;
            carryover_deadline?: string | null;
            carried_used_days?: number;
            carried_expired_days?: number;
            carried_remaining_days?: number;
            carried_is_manual?: boolean;
        }> => {
            const entitlement = await this.entitlementRepo.findOne({
                where: { employee_id: employeeId, year: y }
            });

            const annual = entitlement ? Number(entitlement.annual_days) : 12;
            const manualCarried = entitlement ? Number(entitlement.carried_days) : 0;
            const isManualCarryover = manualCarried > 0;

            const usedQ1 = sumUsedInRange(`${y}-01-01`, `${y}-03-31`);
            const usedAfterQ1 = sumUsedInRange(`${y}-04-01`, `${y}-12-31`);
            const usedDays = this.roundLeaveDays(usedQ1 + usedAfterQ1);

            if (!policy.enabled) {
                const carried = manualCarried;
                const total = this.roundLeaveDays(annual + carried);
                const remaining = this.roundLeaveDays(total - usedDays);
                return {
                    year: y,
                    annual_days: annual,
                    carried_days: carried,
                    total_days: total,
                    used_days: usedDays,
                    remaining_days: remaining,
                };
            }

            let carried = 0;
            if (isManualCarryover) {
                carried = manualCarried;
            } else if (policy.max_days > 0 && depth < 5) {
                const prevYear = y - 1;
                const hiredAfterPrevYear = hireYear !== null && prevYear < hireYear;
                // Ở năm gốc (depth === 0) luôn kiểm tra năm trước; lùi xa hơn chỉ tính nếu năm đó có dữ liệu.
                const shouldComputePrev = !hiredAfterPrevYear && (depth === 0 || await hasYearActivity(prevYear));
                if (shouldComputePrev) {
                    const prevBal = await computeForYear(prevYear, `${prevYear}-12-31`, depth + 1);
                    carried = this.roundLeaveDays(Math.min(policy.max_days, Math.max(0, prevBal.remaining_days)));
                }
            }

            const deadline = `${y}-03-31`;
            const isAfterDeadline = evalDate > deadline;
            const carriedUsed = this.roundLeaveDays(Math.min(carried, usedQ1));
            const annualUsedFromQ1 = this.roundLeaveDays(Math.max(0, usedQ1 - carried));
            const unusedCarried = this.roundLeaveDays(Math.max(0, carried - carriedUsed));
            const carriedExpired = isAfterDeadline ? unusedCarried : 0;
            const carriedRemaining = isAfterDeadline ? 0 : unusedCarried;
            const annualUsed = this.roundLeaveDays(annualUsedFromQ1 + usedAfterQ1);
            const annualRemaining = this.roundLeaveDays(annual - annualUsed);
            const total = this.roundLeaveDays(annual + carried - carriedExpired);
            const remaining = this.roundLeaveDays(annualRemaining + carriedRemaining);

            return {
                year: y,
                annual_days: annual,
                carried_days: carried,
                total_days: total,
                used_days: usedDays,
                remaining_days: remaining,
                carryover_enabled: true,
                carryover_max_days: policy.max_days,
                carryover_deadline: deadline,
                carried_used_days: carriedUsed,
                carried_expired_days: carriedExpired,
                carried_remaining_days: carriedRemaining,
                carried_is_manual: isManualCarryover,
            };
        };

        return computeForYear(targetYear, effectiveAsOf, 0);
    }

    // ==================== ASSET ASSIGNMENT ====================
    async findAllAssets(employeeId?: number) {
        const where: any = {};
        if (employeeId) where.employee_id = employeeId;
        return this.assetRepo.find({ where, relations: ['employee'], order: { assigned_date: 'DESC' } });
    }

    async findLimitedAssets(employeeId?: number) {
        return limitedList(...await this.assetRepo.findAndCount({
            where: employeeId ? { employee_id: employeeId } : {}, relations: ['employee'],
            order: { assigned_date: 'DESC', id: 'DESC' }, take: HR_LIST_LIMIT,
        }));
    }

    async createAsset(data: Partial<AssetAssignment>) {
        const asset = this.assetRepo.create(data);
        return this.assetRepo.save(asset);
    }

    async updateAsset(id: number, data: Partial<AssetAssignment>) {
        await this.assetRepo.update(id, data);
        return this.assetRepo.findOne({ where: { id }, relations: ['employee'] });
    }

    async deleteAsset(id: number) {
        return this.assetRepo.delete(id);
    }

    // ==================== PAYSLIP ====================
    private withStandardDaysFlag(payslip: Payslip) {
        return {
            ...payslip,
            standard_work_days_defaulted: payslip.standard_work_days_source === 'DEFAULT',
        };
    }

    async findPayslips(employeeId?: number, month?: number, year?: number, range?: { from: number; to: number }) {
        const base: any = {};
        if (employeeId) base.employee_id = employeeId;
        if (month) base.month = month;
        if (year) base.year = year;
        // range: chỉ số tháng year*12 + (month-1), tối đa 36 kỳ → OR theo từng cặp (năm, tháng).
        const where = range
            ? Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i)
                .map(idx => ({ ...base, year: Math.floor(idx / 12), month: (idx % 12) + 1 }))
                .filter(w => (!month || w.month === month) && (!year || w.year === year))
            : base;
        if (Array.isArray(where) && where.length === 0) return [];
        const rows = await this.payslipRepo.find({ where, relations: ['employee'], order: { year: 'DESC', month: 'DESC' } });
        return rows.map(row => this.withStandardDaysFlag(row));
    }

    private hasPayslipCalculationInput(data: Partial<Payslip>): boolean {
        return PAYSLIP_CALC_INPUT_FIELDS.some((field) => data[field] !== undefined);
    }

    async findApprovedPayslips() {
        const rows = await this.payslipRepo.find({
            where: { is_approved: true, is_paid: false },
            relations: ['employee'],
            select: {
                id: true, month: true, year: true, net_salary: true,
                is_approved: true, is_paid: true,
                employee: { id: true, full_name: true },
            },
            order: { year: 'DESC', month: 'DESC' },
        });
        return rows.map(row => this.withStandardDaysFlag(row));
    }

    calcStandardWorkDays(year: number, month: number, daysPerWeek = 6): number {
        const daysInMonth = new Date(year, month, 0).getDate();
        let workDays = 0;
        for (let day = 1; day <= daysInMonth; day++) {
            const dow = new Date(year, month - 1, day).getDay();
            if (daysPerWeek === 5) {
                if (dow >= 1 && dow <= 5) workDays++;
            } else {
                if (dow >= 1 && dow <= 6) workDays++;
            }
        }
        return workDays;
    }

    private toPeriodDateKey(input: Date | string): string | null {
        if (!input) return null;
        try {
            return toBusinessDate(input);
        } catch {
            return null;
        }
    }

    private countUnpaidLeaveDaysInMonth(
        leaves: LeaveRequest[],
        periodStart: string,
        periodEnd: string,
    ): number {
        const DAY_MS = 24 * 60 * 60 * 1000;
        const utcMs = (dateStr: string) => new Date(`${dateStr}T00:00:00.000Z`).getTime();
        let total = 0;

        for (const leave of leaves) {
            if (leave.status !== LeaveStatus.APPROVED || leave.leave_type !== LeaveType.UNPAID) {
                continue;
            }
            const leaveStart = this.toPeriodDateKey(leave.start_date);
            const leaveEnd = this.toPeriodDateKey(leave.end_date);
            if (!leaveStart || !leaveEnd) continue;
            if (leaveEnd < periodStart || leaveStart > periodEnd) continue;

            if (leaveStart >= periodStart && leaveEnd <= periodEnd) {
                const days = Number(leave.days);
                total += Number.isFinite(days) && days > 0 ? days : 0;
            } else {
                const overlapStart = leaveStart > periodStart ? leaveStart : periodStart;
                const overlapEnd = leaveEnd < periodEnd ? leaveEnd : periodEnd;
                const overlapCalendarDays = Math.floor((utcMs(overlapEnd) - utcMs(overlapStart)) / DAY_MS) + 1;
                const totalSpanDays = Math.floor((utcMs(leaveEnd) - utcMs(leaveStart)) / DAY_MS) + 1;
                const declaredDays = Number(leave.days);
                if (Number.isFinite(declaredDays) && declaredDays > 0 && declaredDays < totalSpanDays) {
                    total += Math.min(overlapCalendarDays, declaredDays);
                } else {
                    total += overlapCalendarDays;
                }
            }
        }
        return Math.round(total * 10) / 10;
    }

    private expandLeaveDateKeys(
        leaves: LeaveRequest[],
        periodStart: string,
        periodEnd: string,
    ): Set<string> {
        const keys = new Set<string>();
        for (const leave of leaves) {
            if (leave.status !== LeaveStatus.APPROVED || leave.leave_type !== LeaveType.UNPAID) continue;
            const start = this.toPeriodDateKey(leave.start_date);
            const end = this.toPeriodDateKey(leave.end_date);
            if (!start || !end) continue;
            const from = start > periodStart ? start : periodStart;
            const to = end < periodEnd ? end : periodEnd;
            const cursor = new Date(`${from}T00:00:00.000Z`);
            const last = new Date(`${to}T00:00:00.000Z`).getTime();
            while (cursor.getTime() <= last) {
                keys.add(cursor.toISOString().slice(0, 10));
                cursor.setUTCDate(cursor.getUTCDate() + 1);
            }
        }
        return keys;
    }

    async getPayslipWorkSummary(
        employeeId: number,
        month: number,
        year: number,
        standardWorkDaysOverride?: number,
        preloadedEmployee?: Employee | null,
    ) {
        employeeId = Number(employeeId);
        month = Number(month);
        year = Number(year);
        if (
            !Number.isInteger(employeeId) || employeeId <= 0 ||
            !Number.isInteger(month) || month < 1 || month > 12 ||
            !Number.isInteger(year) || year <= 0
        ) {
            throw new BadRequestException('Nhân viên hoặc kỳ lương không hợp lệ.');
        }

        const employee = preloadedEmployee !== undefined
            ? preloadedEmployee
            : this.employeeRepo
                ? await this.employeeRepo.findOne({ where: { id: employeeId }, relations: ['work_shift'] })
                : null;
        const calcType = employee?.work_shift?.calc_type ?? AttendanceCalcType.DAILY;
        const daysPerWeek = employee?.work_shift?.work_days_per_week || 6;
        const standardWorkDays =
            standardWorkDaysOverride !== undefined && standardWorkDaysOverride !== null
                ? Number(standardWorkDaysOverride)
                : this.calcStandardWorkDays(year, month, daysPerWeek);

        if (!Number.isFinite(standardWorkDays) || standardWorkDays <= 0) {
            throw new BadRequestException('Cấu hình công chuẩn phải lớn hơn 0.');
        }

        const bounds = monthBoundsVN(year, month);
        const rawAttendances = this.attendanceRepo
            ? await this.attendanceRepo.find({
                where: {
                    employee_id: employeeId,
                    date: Between(bounds.startDate as unknown as Date, bounds.endDate as unknown as Date),
                },
            })
            : [];

        const periodAttendances = rawAttendances.filter((att) => {
            if (!att.date) return false;
            const dateKey = this.toPeriodDateKey(att.date);
            return dateKey !== null && dateKey >= bounds.startDate && dateKey <= bounds.endDate;
        });

        // Lấy mọi đơn nghỉ đã duyệt: nghỉ không lương bị trừ công, nghỉ có lương được cộng
        // vào công khi tính theo chấm công.
        const rawLeaves = this.leaveRepo
            ? await this.leaveRepo.find({
                where: {
                    employee_id: employeeId,
                    status: LeaveStatus.APPROVED,
                },
            })
            : [];
        const unpaidLeaveDays = this.countUnpaidLeaveDaysInMonth(
            rawLeaves,
            bounds.startDate,
            bounds.endDate,
        );

        const workShift = employee?.work_shift;
        const shiftStandardHours = Number(workShift?.work_hours) || 0;
        let overtimeHours = 0;
        if (shiftStandardHours > 0) {
            for (const att of periodAttendances) {
                const worked = this.netAttendanceHoursForOvertime(att, workShift);
                if (worked > shiftStandardHours) {
                    overtimeHours += worked - shiftStandardHours;
                }
            }
        }
        overtimeHours = Math.round(overtimeHours * 100) / 100;

        if (calcType === AttendanceCalcType.HOURLY) {
            const totalHours = periodAttendances.reduce(
                (sum, att) => sum + Math.max(0, Number(att.work_hours) || 0),
                0,
            );
            const actualWorkDays = Math.round(Number((totalHours * 100).toFixed(6))) / 100;
            // Cộng giờ nghỉ đã trừ lưu tại thời điểm chấm công; nếu có bản ghi hoàn tất cũ (NULL) thì giữ null để hiển thị "chưa có dữ liệu".
            let breakHours: number | null = 0;
            if (periodAttendances.length > 0) {
                let totalBreak = 0;
                let hasMissingBreakData = false;
                for (const att of periodAttendances) {
                    if (att.break_hours !== null && att.break_hours !== undefined) {
                        totalBreak += Math.max(0, Number(att.break_hours) || 0);
                    } else if (att.check_out || Number(att.work_hours || 0) > 0) {
                        hasMissingBreakData = true;
                        break;
                    }
                }
                breakHours = hasMissingBreakData
                    ? null
                    : Math.round(Number((totalBreak * 100).toFixed(6))) / 100;
            }
            return {
                calc_type: calcType,
                standard_work_days: standardWorkDays,
                actual_work_days: actualWorkDays,
                attendance_records_count: periodAttendances.length,
                attendance_days: 0,
                unpaid_leave_days: unpaidLeaveDays,
                paid_leave_days: 0,
                // Ca theo giờ: actual_work_days là số giờ, không có cách tính theo công chuẩn.
                attendance_based_days: actualWorkDays,
                standard_based_days: null as number | null,
                overtime_hours: overtimeHours,
                break_hours: breakHours,
                work_days_source: periodAttendances.length > 0 ? 'HOURLY_ATTENDANCE' : 'HOURLY_NO_ATTENDANCE',
            };
        }

        const dailyMap = new Map<string, number>();
        periodAttendances.forEach((att, idx) => {
            const key = this.toPeriodDateKey(att.date) || `row-${att.id ?? idx}`;
            let value = 1;
            if (att.status === AttendanceStatus.ABSENT) value = 0;
            else if (att.status === AttendanceStatus.HALF_DAY) value = 0.5;
            const prev = dailyMap.get(key) ?? 0;
            dailyMap.set(key, Math.min(1, prev + value));
        });

        let attendanceDays = 0;
        for (const val of dailyMap.values()) {
            attendanceDays += val;
        }
        attendanceDays = Math.round(attendanceDays * 10) / 10;

        // Ngày nghỉ không lương thường không có chấm công nên đã không được tính;
        // chỉ loại phần công chấm trùng ngày nghỉ đã duyệt để tránh trừ hai lần.
        const unpaidDateKeys = this.expandLeaveDateKeys(rawLeaves, bounds.startDate, bounds.endDate);
        let overlapDays = 0;
        let absenceDeduction = 0;
        for (const [key, val] of dailyMap.entries()) {
            if (unpaidDateKeys.has(key)) {
                overlapDays += val;
            } else {
                // Ngày có dòng ABSENT (0) hoặc HALF_DAY (0.5) trừ phần công thiếu.
                absenceDeduction += 1 - val;
            }
        }
        const paidLeaveDays = this.countPaidLeaveDaysWithoutAttendance(
            rawLeaves,
            bounds.startDate,
            bounds.endDate,
            dailyMap,
            unpaidDateKeys,
        );
        const attendanceBasedDays = Math.max(
            0,
            Math.round((attendanceDays - overlapDays + paidLeaveDays) * 10) / 10,
        );
        const standardBasedDays = Math.max(
            0,
            Math.round((standardWorkDays - unpaidLeaveDays - absenceDeduction) * 10) / 10,
        );

        if (periodAttendances.length > 0) {
            return {
                calc_type: calcType,
                standard_work_days: standardWorkDays,
                actual_work_days: attendanceBasedDays,
                attendance_records_count: periodAttendances.length,
                attendance_days: attendanceDays,
                unpaid_leave_days: unpaidLeaveDays,
                paid_leave_days: paidLeaveDays,
                attendance_based_days: attendanceBasedDays,
                standard_based_days: standardBasedDays as number | null,
                overtime_hours: overtimeHours,
                break_hours: 0,
                work_days_source: 'ATTENDANCE',
            };
        }

        const actualWorkDays = Math.max(0, Math.round((standardWorkDays - unpaidLeaveDays) * 10) / 10);
        return {
            calc_type: calcType,
            standard_work_days: standardWorkDays,
            actual_work_days: actualWorkDays,
            attendance_records_count: 0,
            attendance_days: 0,
            unpaid_leave_days: unpaidLeaveDays,
            paid_leave_days: paidLeaveDays,
            attendance_based_days: attendanceBasedDays,
            standard_based_days: standardBasedDays as number | null,
            overtime_hours: overtimeHours,
            break_hours: 0,
            work_days_source: 'STANDARD_FALLBACK',
        };
    }

    /**
     * Số giờ dùng để tính giờ làm thêm (chỉ hiển thị). Ca HOURLY đã trừ giờ nghỉ khi lưu
     * work_hours; ca khác lưu giờ thô nên trừ phần trùng giờ nghỉ của ca trước khi so.
     */
    private netAttendanceHoursForOvertime(
        att: Attendance,
        workShift?: Pick<WorkShift, 'calc_type' | 'break_start' | 'break_end'> | null,
    ): number {
        const worked = Math.max(0, Number(att.work_hours) || 0);
        if (
            !workShift || workShift.calc_type === AttendanceCalcType.HOURLY ||
            !workShift.break_start || !workShift.break_end || !att.check_in || !att.check_out
        ) {
            return worked;
        }
        const checkInMs = new Date(att.check_in).getTime();
        const checkOutMs = new Date(att.check_out).getTime();
        if (!Number.isFinite(checkInMs) || !Number.isFinite(checkOutMs) || checkOutMs <= checkInMs) {
            return worked;
        }
        const overlapHours = this.computeBreakOverlapMs(
            checkInMs,
            checkOutMs,
            workShift.break_start,
            workShift.break_end,
        ) / (60 * 60 * 1000);
        return Math.max(0, worked - overlapHours);
    }

    /**
     * Ngày nghỉ có lương đã duyệt (mọi loại trừ UNPAID) trong kỳ, đếm theo ngày lịch vào
     * phần công còn thiếu của ngày đó (ngày không có chấm công dương, hoặc phần còn lại của
     * ngày HALF_DAY). Không vượt số ngày khai trên đơn khi đơn ngắn hơn khoảng ngày lịch.
     */
    private countPaidLeaveDaysWithoutAttendance(
        leaves: LeaveRequest[],
        periodStart: string,
        periodEnd: string,
        dailyMap: Map<string, number>,
        unpaidDateKeys: Set<string>,
    ): number {
        const DAY_MS = 24 * 60 * 60 * 1000;
        const utcMs = (dateStr: string) => new Date(`${dateStr}T00:00:00.000Z`).getTime();
        const credited = new Map<string, number>();
        let total = 0;

        for (const leave of leaves) {
            if (leave.status !== LeaveStatus.APPROVED || leave.leave_type === LeaveType.UNPAID) continue;
            const leaveStart = this.toPeriodDateKey(leave.start_date);
            const leaveEnd = this.toPeriodDateKey(leave.end_date);
            if (!leaveStart || !leaveEnd || leaveEnd < leaveStart) continue;
            if (leaveEnd < periodStart || leaveStart > periodEnd) continue;

            const spanDays = Math.floor((utcMs(leaveEnd) - utcMs(leaveStart)) / DAY_MS) + 1;
            const declaredDays = Number(leave.days);
            let budget = Number.isFinite(declaredDays) && declaredDays > 0 && declaredDays < spanDays
                ? declaredDays
                : Number.POSITIVE_INFINITY;

            const from = leaveStart > periodStart ? leaveStart : periodStart;
            const to = leaveEnd < periodEnd ? leaveEnd : periodEnd;
            for (let ms = utcMs(from); ms <= utcMs(to) && budget > 0; ms += DAY_MS) {
                const key = new Date(ms).toISOString().slice(0, 10);
                if (unpaidDateKeys.has(key)) continue;
                const gap = 1 - (dailyMap.get(key) ?? 0) - (credited.get(key) ?? 0);
                if (gap <= 0) continue;
                const add = Math.min(gap, budget);
                credited.set(key, (credited.get(key) ?? 0) + add);
                budget -= add;
                total += add;
            }
        }
        return Math.round(total * 10) / 10;
    }

    private parseNonNegativeMoney(value: unknown): number {
        if (value === undefined || value === null || value === '') return 0;
        const num = Number(value);
        if (!Number.isFinite(num) || num < 0) {
            throw new BadRequestException('Các khoản phụ cấp, thưởng và khấu trừ phải là số không âm.');
        }
        // Làm tròn đồng nguyên từng khoản trước khi cộng/trừ (phiếu mới).
        return Math.round(Number(num.toFixed(6)));
    }

    async createPayslip(data: Partial<Payslip>) {
        if (data.id != null) throw new BadRequestException('Không được chỉ định ID khi tạo phiếu lương.');
        const period = {
            employee_id: Number(data.employee_id ?? data.employee?.id),
            month: Number(data.month),
            year: Number(data.year),
        };
        if (Object.values(period).some(value => !Number.isInteger(value) || value <= 0) || period.month > 12) {
            throw new BadRequestException('Nhân viên hoặc kỳ lương không hợp lệ.');
        }
        const draft = stripServerManagedPayslipFields(data);
        draft.standard_work_days_source = draft.standard_work_days == null ? 'DEFAULT' : 'MANUAL';

        return this.payslipRepo.manager.transaction(async (manager) => {
            await this.lockPayrollPeriod(manager, period);
            const repo = manager.getRepository(Payslip);
            if (await repo.findOne({ where: period })) throw new ConflictException(DUPLICATE_PAYSLIP_MESSAGE);

            const employee = await manager.getRepository(Employee).findOne({
                where: { id: period.employee_id },
                relations: ['work_shift'],
            });

            if (this.attendanceRepo && this.leaveRepo) {
                const summary = await this.getPayslipWorkSummary(
                    period.employee_id,
                    period.month,
                    period.year,
                    draft.standard_work_days,
                    employee,
                );
                if (draft.actual_work_days === undefined || draft.actual_work_days === null) {
                    if (draft.standard_work_days == null) {
                        draft.standard_work_days = summary.standard_work_days;
                        draft.standard_work_days_source = 'SCHEDULE';
                    }
                    draft.actual_work_days = summary.actual_work_days;
                    draft.work_days_source = summary.work_days_source;
                } else {
                    draft.work_days_source =
                        Number(draft.actual_work_days) === summary.actual_work_days
                            ? summary.work_days_source
                            : 'MANUAL';
                }
                draft.overtime_hours = summary.overtime_hours;
                draft.break_hours = summary.break_hours;
            }

            return this.saveCalculatedPayslip({ ...draft, ...period }, repo, employee);
        }).then(saved => this.withStandardDaysFlag(saved)).catch(rethrowPayslipPeriodConflict);
    }

    private async lockPayrollPeriod(manager: EntityManager, { employee_id, month, year }: PayrollPeriod) {
        await manager.query(
            "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
            [HR_PAYROLL_PERIOD_LOCK_NAMESPACE, `${employee_id}:${year}:${month}`],
        );
    }

    private async saveCalculatedPayslip(
        data: Partial<Payslip>,
        repo: Repository<Payslip>,
        preloadedEmployee?: Employee | null,
    ) {
        // Fetch employee to check work shift type
        let calcType = AttendanceCalcType.DAILY;
        if (data.employee_id) {
            const employee = preloadedEmployee !== undefined
                ? preloadedEmployee
                : await repo.manager.getRepository(Employee).findOne({
                    where: { id: data.employee_id },
                    relations: ['work_shift']
                });
            if (employee && employee.work_shift) {
                calcType = employee.work_shift.calc_type;
            }
        }

        // Calculate derived values
        const actual = data.actual_work_days === undefined || data.actual_work_days === null
            ? 0
            : Number(data.actual_work_days);
        const standard = Number(data.standard_work_days ?? 26);
        data.standard_work_days = standard;
        const base = data.base_salary === undefined || data.base_salary === null
            ? 0
            : Number(data.base_salary);
        if (!Number.isFinite(standard) || standard <= 0) {
            throw new BadRequestException('Cấu hình công chuẩn phải lớn hơn 0.');
        }
        if (!Number.isFinite(actual) || actual < 0 || !Number.isFinite(base) || base < 0) {
            throw new BadRequestException('Công thực tế và lương cơ bản phải là số không âm.');
        }

        const meal = this.parseNonNegativeMoney(data.allowance_meal);
        const transport = this.parseNonNegativeMoney(data.allowance_transport);
        const phone = this.parseNonNegativeMoney(data.allowance_phone);
        const bonus = this.parseNonNegativeMoney(data.bonus);
        const unionFee = this.parseNonNegativeMoney(data.union_fee);
        const taxIncome = this.parseNonNegativeMoney(data.tax_income);
        const otherDeductions = this.parseNonNegativeMoney(data.other_deductions);

        data.allowance_meal = meal;
        data.allowance_transport = transport;
        data.allowance_phone = phone;
        data.bonus = bonus;
        data.union_fee = unionFee;
        data.tax_income = taxIncome;
        data.other_deductions = otherDeductions;

        const roundNormalized = (value: number) => Math.round(Number(value.toFixed(6)));
        const calcInsurance = (baseAmount: number, ratePerMille: number) =>
            roundNormalized((baseAmount * ratePerMille) / 1000);

        let rawHourlySalary = 0;
        if (calcType === AttendanceCalcType.HOURLY) {
            // For hourly employees, actual_work_days represents total hours worked
            // Formula: base_salary (hourly rate) * actual hours
            rawHourlySalary = Number((base * actual).toFixed(6));
            data.actual_salary = roundNormalized(rawHourlySalary / 1000) * 1000;
        } else {
            // For daily employees, actual_work_days represents days worked
            // Formula: ROUND(base_salary / standard_work_days * actual_work_days, -3) = rounds to nearest 1000
            // Using standard_work_days instead of fixed 25 for better accuracy
            data.actual_salary = roundNormalized(((base * actual) / standard) / 1000) * 1000;
        }

        data.gross_income = data.actual_salary + meal + transport + phone + bonus;

        // Insurance calculations
        if (data.include_insurance !== false) {
            // Quy tắc cơ sở & làm tròn bảo hiểm (35-09):
            // - Cơ sở BHXH/BHYT/BHTN luôn dùng lương TRƯỚC khi làm tròn 1.000đ cho cả 2 loại ca:
            //   + Ca DAILY: base_salary thô.
            //   + Ca HOURLY: base_salary * actual_work_days thô (trước khi làm tròn actual_salary về 1.000đ).
            // - Tỷ lệ tính theo phần nghìn trên giá trị chuẩn hoá 6 chữ số thập phân để tránh sai số số thực ở ngưỡng 0,5đ.
            const insuranceBase = calcType === AttendanceCalcType.HOURLY ? rawHourlySalary : base;

            // Company contributions (based on insuranceBase)
            data.bhxh_company = calcInsurance(insuranceBase, 175);
            data.bhyt_company = calcInsurance(insuranceBase, 30);
            data.bhtn_company = calcInsurance(insuranceBase, 10);

            // Employee contributions
            data.bhxh_employee = calcInsurance(insuranceBase, 80);
            data.bhyt_employee = calcInsurance(insuranceBase, 15);
            data.bhtn_employee = calcInsurance(insuranceBase, 10);
        } else {
            data.bhxh_company = 0;
            data.bhyt_company = 0;
            data.bhtn_company = 0;
            data.bhxh_employee = 0;
            data.bhyt_employee = 0;
            data.bhtn_employee = 0;
        }

        // Net salary
        const totalDeductions =
            Number(data.bhxh_employee) +
            Number(data.bhyt_employee) +
            Number(data.bhtn_employee) +
            unionFee +
            taxIncome +
            otherDeductions;

        data.net_salary = data.gross_income - totalDeductions;

        const payslip = repo.create(data);
        return repo.save(payslip);
    }

    private assertPayslipEditable(payslip: Payslip) {
        if (payslip.is_paid) throw new ConflictException('Phiếu lương đã được thanh toán.');
        if (payslip.is_approved) throw new ConflictException('Phiếu lương đã được duyệt.');
    }

    private async withLockedPayslip<T>(
        id: number,
        action: (repo: Repository<Payslip>, payslip: Payslip | null) => Promise<T>,
    ) {
        return this.payslipRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(Payslip);
            const payslip = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
            return action(repo, payslip);
        });
    }

    async updatePayslip(id: number, data: Partial<Payslip>) {
        const sanitized = stripServerManagedPayslipFields(data);
        const changes = Object.fromEntries(
            Object.entries(sanitized).filter(([, value]) => value !== undefined),
        ) as Partial<Payslip>;
        return this.withLockedPayslip(id, async (repo, existing) => {
            if (!existing) throw new NotFoundException('Không tìm thấy phiếu lương.');
            this.assertPayslipEditable(existing);
            let preloadedEmployee: Employee | null | undefined = undefined;
            if (changes.actual_work_days !== undefined && this.attendanceRepo && this.leaveRepo && existing.employee_id && existing.month && existing.year) {
                const targetEmployeeId = Number(changes.employee_id ?? existing.employee_id);
                preloadedEmployee = this.employeeRepo
                    ? await this.employeeRepo.findOne({ where: { id: targetEmployeeId }, relations: ['work_shift'] })
                    : null;
                const summary = await this.getPayslipWorkSummary(
                    targetEmployeeId,
                    Number(changes.month ?? existing.month),
                    Number(changes.year ?? existing.year),
                    changes.standard_work_days ?? existing.standard_work_days,
                    preloadedEmployee,
                );
                changes.work_days_source =
                    Number(changes.actual_work_days) === summary.actual_work_days
                        ? summary.work_days_source
                        : 'MANUAL';
                changes.overtime_hours = summary.overtime_hours;
                changes.break_hours = summary.break_hours;
            }
            // Tính lại khi có bất kỳ trường đầu vào lương nào (kể cả 0 hoặc false).
            if (this.hasPayslipCalculationInput(changes)) {
                if (changes.standard_work_days !== undefined) {
                    changes.standard_work_days_source = changes.standard_work_days === null ? 'DEFAULT' : 'MANUAL';
                }
                return this.saveCalculatedPayslip({ ...existing, ...changes }, repo, preloadedEmployee);
            }
            if (Object.keys(changes).length) await repo.update(id, changes);
            return repo.findOne({ where: { id }, relations: ['employee'] });
        }).then(saved => saved && this.withStandardDaysFlag(saved)).catch(rethrowPayslipPeriodConflict);
    }

    async approvePayslip(id: number) {
        return this.withLockedPayslip(id, async (repo, payslip) => {
            if (!payslip) throw new NotFoundException('Không tìm thấy phiếu lương.');
            if (payslip.is_approved) return payslip;
            this.assertPayslipEditable(payslip);
            payslip.is_approved = true;
            return repo.save(payslip);
        });
    }

    async findOnePayslip(id: number) {
        const row = await this.payslipRepo.findOne({ where: { id }, relations: ['employee'] });
        return row && this.withStandardDaysFlag(row);
    }

    async deletePayslip(id: number) {
        return this.withLockedPayslip(id, async (repo, payslip) => {
            if (payslip) this.assertPayslipEditable(payslip);
            return repo.delete(id);
        });
    }

    /**
     * Chi phiếu lương đã duyệt trong transaction: khóa phiếu lương, chống chi lặp
     * và tạo phiếu chi Finance trước khi đánh dấu đã thanh toán.
     */
    async payPayslip(
        id: number,
        data: {
            cash_account_id?: number;
            account_id?: number;
            paid_date?: string | Date;
            date?: string | Date;
            note?: string;
            description?: string;
        } = {},
    ) {
        if (!this.financeService) {
            throw new BadRequestException('Dịch vụ tài chính chưa sẵn sàng để chi lương.');
        }

        const { txDate, paidDate } = normalizePayslipPaymentDate(data?.paid_date ?? data?.date);

        return this.payslipRepo.manager.transaction(async (manager) => {
            // Finance also locks the accounting period before locking the payslip.
            await this.financeService!.lockTransactionPeriod(txDate, manager);
            const payslipRepo = manager.getRepository(Payslip);
            const payslip = await payslipRepo.findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
            });
            if (!payslip) {
                throw new NotFoundException('Không tìm thấy phiếu lương.');
            }
            if (payslip.is_paid) {
                throw new ConflictException('Phiếu lương đã được thanh toán.');
            }

            if (!payslip.is_approved) {
                throw new ConflictException('Phiếu lương chưa được duyệt.');
            }

            const referenceCode = `PAYSLIP-${payslip.id}`;
            const existingTx = await this.financeService!.findActiveTransactionByReference(
                'PAYSLIP',
                referenceCode,
                manager,
            );
            if (existingTx) {
                throw new ConflictException('Phiếu lương đã có phiếu chi đang hiệu lực.');
            }

            const employee = payslip.employee_id
                ? await manager.getRepository(Employee).findOne({ where: { id: payslip.employee_id } })
                : null;
            const employeeName = employee?.full_name || payslip.employee?.full_name;
            const defaultDescription = employeeName
                ? `Thanh toán lương tháng ${payslip.month}/${payslip.year} - ${employeeName}`
                : `Thanh toán lương tháng ${payslip.month}/${payslip.year}`;
            const customNote =
                typeof data?.note === 'string'
                    ? data.note.trim()
                    : typeof data?.description === 'string'
                        ? data.description.trim()
                        : '';
            const description = customNote || defaultDescription;

            const transaction = await this.financeService!.createTransaction(
                {
                    type: 'EXPENSE',
                    amount: Number(payslip.net_salary) || 0,
                    date: txDate,
                    description,
                    reference_type: 'PAYSLIP',
                    reference_code: referenceCode,
                    cash_account_id: data?.cash_account_id ?? data?.account_id,
                },
                manager,
            );

            payslip.is_paid = true;
            payslip.paid_date = paidDate;
            if (customNote) {
                payslip.note = customNote;
            }
            const savedPayslip = await payslipRepo.save(payslip);

            return {
                payslip: savedPayslip,
                transaction,
            };
        });
    }

    // ==================== TRAINING PLAN ====================
    async findTrainingPlans(employeeId?: number) {
        const where: any = {};
        if (employeeId) where.employee_id = employeeId;
        return this.trainingRepo.find({ where, relations: ['employee'], order: { created_at: 'DESC' } });
    }

    async findLimitedTrainingPlans(employeeId?: number) {
        return limitedList(...await this.trainingRepo.findAndCount({
            where: employeeId ? { employee_id: employeeId } : {}, relations: ['employee'],
            order: { created_at: 'DESC', id: 'DESC' }, take: HR_LIST_LIMIT,
        }));
    }

    async createTrainingPlan(data: Partial<TrainingPlan>) {
        const plan = this.trainingRepo.create(data);
        return this.trainingRepo.save(plan);
    }

    async updateTrainingPlan(id: number, data: Partial<TrainingPlan>) {
        // Calculate progress from milestones
        if (data.milestones && Array.isArray(data.milestones)) {
            const total = data.milestones.length;
            const completed = data.milestones.filter(m => m.completed).length;
            data.progress = total > 0 ? Math.round((completed / total) * 100) : 0;
        }
        await this.trainingRepo.update(id, data);
        return this.trainingRepo.findOne({ where: { id }, relations: ['employee'] });
    }

    async deleteTrainingPlan(id: number) {
        return this.trainingRepo.delete(id);
    }

    // ==================== RECRUITMENT ====================

    // --- JOB POSTS ---
    async findAllJobs() {
        return this.jobPostRepo.find({ order: { created_at: 'DESC' } });
    }

    async findJobBySlug(slug: string) {
        return this.jobPostRepo.findOne({ where: { slug } });
    }

    async createJob(data: Partial<JobPost>) {
        const job = this.jobPostRepo.create(data);
        return this.jobPostRepo.save(job);
    }

    async updateJob(id: number, data: Partial<JobPost>) {
        await this.jobPostRepo.update(id, data);
        return this.jobPostRepo.findOne({ where: { id } });
    }

    async deleteJob(id: number) {
        return this.jobPostRepo.delete(id);
    }

    async parseJDCompetencies(description: string) {
        if (!this.aiService) {
            this.logger.debug('AI service not available, skipping parseJDCompetencies');
            return null;
        }
        return this.aiService.parseJDCompetencies(description);
    }

    // --- CANDIDATES ---
    async findCandidates(jobId?: number) {
        const where: any = {};
        if (jobId) where.job_post_id = jobId;
        return this.candidateRepo.find({ where, relations: ['job_post'], order: { applied_at: 'DESC' } });
    }

    async findLimitedCandidates(jobId?: number) {
        const scope = jobId ? { job_post_id: jobId } : {};
        const closed = In([CandidateStatus.HIRED, CandidateStatus.REJECTED]);
        const options = { relations: ['job_post'], order: { applied_at: 'DESC', id: 'DESC' } as const };
        const active = await this.candidateRepo.find({ ...options, where: { ...scope, status: Not(closed) } });
        const where = { ...scope, status: closed };
        const take = HR_LIST_LIMIT - active.length;
        if (take <= 0) {
            return limitedList(active, active.length + await this.candidateRepo.count({ where }));
        }
        const [rows, count] = await this.candidateRepo.findAndCount({ ...options, where, take });
        const items = [...active, ...rows].sort((a, b) =>
            b.applied_at.getTime() - a.applied_at.getTime() || b.id - a.id);
        return limitedList(items, active.length + count);
    }

    async getCandidateByToken(token: string) {
        const candidate = await this.candidateRepo.findOne({
            where: { portal_token: token },
            relations: ['job_post'],
        });
        if (candidate && candidateExpired(candidate.updated_at, Date.now())) throw expiredLink(true);
        return candidate;
    }

    async createCandidate(data: Partial<Candidate>, manager?: EntityManager) {
        data.portal_token = randomUUID();
        const candidates = manager?.getRepository(Candidate) ?? this.candidateRepo;
        const candidate = candidates.create(data);
        return candidates.save(candidate);
    }

    private async requireCandidateEmailEnabled(manager?: EntityManager) {
        const enabled = manager
            ? (await manager.findOne(SystemConfig, { where: { key: CANDIDATE_EMAIL_SETTING } }))?.value
            : await this.tenantConfigService?.get(CANDIDATE_EMAIL_SETTING, { fallbackToEnv: false, bypassCache: true });
        if (enabled !== 'true') throw new BadRequestException('Tính năng gửi email ứng viên đang tắt.');
    }

    private async buildCandidateEmail(id: number, manager?: EntityManager) {
        const candidates = manager?.getRepository(Candidate) ?? this.candidateRepo;
        const interviews = manager?.getRepository(Interview) ?? this.interviewRepo;
        const logs = manager?.getRepository(ActivityLog) ?? this.activityLogRepo;
        const candidate = await candidates.findOne({ where: { id }, relations: ['job_post'] });
        if (!candidate) throw new NotFoundException('Không tìm thấy ứng viên.');

        const to = candidate.email?.trim();
        if (!to || !isEmail(to)) throw new BadRequestException('Địa chỉ email của ứng viên không hợp lệ.');
        const portal = await this.getCandidatePortalUrl(encodeURIComponent(candidate.portal_token));
        const link = `<p><a href="${escapeHtml(portal.href)}">Truy cập Cổng ứng viên</a></p>`;
        const score = candidate.overall_score == null ? '' :
            `<p>Điểm bài đánh giá: ${escapeHtml(candidate.overall_score)}/10.</p>`;

        let title: string;
        let body: string;
        switch (candidate.status) {
            case CandidateStatus.ASSESSMENT_SENT:
                title = 'Yêu cầu thực hiện bài đánh giá';
                body = `<p>Vui lòng hoàn thành bài đánh giá cho vị trí <strong>${escapeHtml(candidate.job_post?.title || 'ứng tuyển')}</strong> trên Cổng ứng viên.</p>${link}`;
                break;
            case CandidateStatus.ASSESSED:
                title = 'Kết quả bài đánh giá';
                body = `<p>Cảm ơn bạn đã hoàn thành bài đánh giá.</p>${score}${link}`;
                break;
            case CandidateStatus.INTERVIEW_SCHEDULED: {
                const interview = await interviews.findOne({
                    where: { candidate_id: id },
                    order: { id: 'DESC' },
                });
                const time = interview?.scheduled_at?.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
                title = 'Thư mời phỏng vấn';
                body = `<p>Chúng tôi mời bạn tham dự phỏng vấn${time ? ` vào lúc <strong>${escapeHtml(time)}</strong> (giờ Việt Nam)` : ''}. Vui lòng xem chi tiết lịch hẹn trên Cổng ứng viên.</p>${link}`;
                break;
            }
            case CandidateStatus.REJECTED:
                title = 'Phản hồi kết quả ứng tuyển';
                body = `<p>Cảm ơn bạn đã tham gia tuyển dụng. Rất tiếc, hồ sơ của bạn chưa được chọn để tiếp tục quy trình tuyển dụng cho vị trí này.</p>${score}`;
                break;
            case CandidateStatus.HIRED:
                title = 'Thông báo kết quả tuyển dụng';
                body = '<p>Chúc mừng bạn đã được chọn cho vị trí ứng tuyển. Vui lòng liên hệ bộ phận nhân sự để trao đổi về các bước tiếp theo.</p>';
                break;
            default:
                title = 'Nhận hồ sơ ứng tuyển & Truy cập Portal';
                body = `<p>Cảm ơn bạn đã ứng tuyển. Vui lòng truy cập Cổng ứng viên để theo dõi tiến trình tuyển dụng.</p>${link}`;
        }

        const rawCompanyName = manager
            ? (await manager.findOne(SystemConfig, { where: { key: 'COMPANY_NAME' } }))?.value
            : (this.tenantConfigService
                ? await this.tenantConfigService.get('COMPANY_NAME', { fallbackToEnv: false })
                : (await this.candidateRepo.manager?.findOne?.(SystemConfig, { where: { key: 'COMPANY_NAME' } }))?.value);
        const brandName = resolveEmailBrandName(rawCompanyName);
        const subject = stripEmailNewlines(`[${brandName}] ${title}`);
        const html = `<h2>Chào ${escapeHtml(candidate.name)},</h2>${body}<p>Trân trọng,<br>Phòng Nhân sự</p>`;
        // Failed attempts are not deliveries; SENDING counts because the message may have gone out.
        const recent = await logs.find({
            where: { module: 'HR', action: CANDIDATE_EMAIL_SENT, entity_id: String(id) },
            order: { id: 'DESC' },
            take: 20,
        });
        const last = recent.find(log => log.details?.status !== 'FAILED');
        const versionData = [TenantContext.current().tenantId, id, to, subject, html, last?.id];
        const previewVersion = createHash('sha256').update(JSON.stringify(versionData)).digest('hex');
        return { to, subject, html, previewVersion, lastSentAt: last?.timestamp ?? null };
    }

    async previewCandidateEmail(id: number) {
        await this.requireCandidateEmailEnabled();
        return this.buildCandidateEmail(id);
    }

    async sendCandidateEmail(id: number, previewVersion: unknown, user: {
        id?: number; userId?: number; username?: string; full_name?: string;
    }) {
        await this.requireCandidateEmailEnabled();
        const smtp = await this.emailService.getResolvedSmtpConfig();

        // Step 1: short transaction that reserves the send with a SENDING log row.
        const { email, logId, details } = await this.candidateRepo.manager.transaction(async manager => {
            const candidate = await manager.findOne(Candidate, {
                where: { id },
                lock: { mode: 'pessimistic_write' },
            });
            if (!candidate) throw new NotFoundException('Không tìm thấy ứng viên.');

            const recent = await manager.getRepository(ActivityLog).find({
                where: { module: 'HR', action: CANDIDATE_EMAIL_SENT, entity_id: String(id) },
                order: { id: 'DESC' },
                take: 20,
            });
            const staleBefore = Date.now() - CANDIDATE_EMAIL_STALE_MS;
            const inFlight = recent.some(log => log.details?.status === 'SENDING'
                && new Date(log.timestamp).getTime() > staleBefore);
            if (inFlight) {
                throw new ConflictException('Email cho ứng viên này đang được gửi. Vui lòng thử lại sau.');
            }

            let built = await this.buildCandidateEmail(id, manager);
            if (previewVersion !== built.previewVersion) {
                throw new ConflictException('Nội dung hoặc lịch sử gửi đã thay đổi. Vui lòng mở lại bản xem trước.');
            }
            await this.requireCandidateEmailEnabled(manager);
            if (candidateExpired(candidate.updated_at, Date.now())) {
                await manager.getRepository(Candidate).update(id, { portal_token: randomUUID() });
                built = await this.buildCandidateEmail(id, manager);
            }
            const logDetails = {
                subject: built.subject,
                previewVersion: built.previewVersion,
                recipient: maskEmail(built.to),
                status: 'SENDING' as CandidateEmailStatus,
            };
            const saved = await manager.save(ActivityLog, {
                user_id: user.id ?? user.userId,
                username: user.username,
                full_name: user.full_name,
                module: 'HR',
                action: CANDIDATE_EMAIL_SENT,
                entity_id: String(id),
                description: 'Gửi email ứng viên',
                details: logDetails,
            });
            return { email: built, logId: saved.id, details: logDetails };
        });

        // Step 2: SMTP runs outside the transaction and row lock.
        try {
            await this.emailService.sendRequiredHtmlMail(email.to, email.subject, email.html, smtp);
        } catch (error) {
            await this.markCandidateEmailLog(logId, { ...details, status: 'FAILED', error: 'SMTP_SEND_FAILED' });
            throw error;
        }
        // Step 3: record the outcome.
        await this.markCandidateEmailLog(logId, { ...details, status: 'SENT' });
        return { success: true };
    }

    private async markCandidateEmailLog(logId: number, details: Record<string, unknown>) {
        try {
            await this.activityLogRepo.update(logId, { details: details as object });
        } catch {
            // The SENDING row stays and expires after CANDIDATE_EMAIL_STALE_MS.
            this.logger.warn(`Candidate email log ${logId} status could not be updated`);
        }
    }

    async updateCandidate(id: number, data: Partial<Candidate>) {
        await this.candidateRepo.update(id, data);
        return this.candidateRepo.findOne({ where: { id } });
    }

    async deleteCandidate(id: number) {
        return this.candidateRepo.delete(id);
    }

    // --- ASSESSMENTS ---
    async getAssessmentByCandidate(candidateId: number) {
        return this.assessmentRepo.findOne({
            where: { candidate_id: candidateId },
            relations: ['candidate'],
            order: { created_at: 'DESC', id: 'DESC' }
        });
    }

    async createAssessment(candidateId: number, questions: any[]) {
        const assessment = this.assessmentRepo.create({
            candidate_id: candidateId,
            questions_json: questions,
            status: AssessmentStatus.PENDING
        });
        
        // Update candidate status
        await this.candidateRepo.update(candidateId, { status: CandidateStatus.ASSESSMENT_SENT });
        return this.assessmentRepo.save(assessment);
    }

    async submitAssessment(token: string, answers: { question: string; answer_text: string }[]) {
        const candidate = await this.getCandidateByToken(token);
        if (!candidate) throw new NotFoundException('Invalid token');

        const assessment = await this.getAssessmentByCandidate(candidate.id);
        if (!assessment) throw new NotFoundException('No pending assessment found');

        if (assessment.status !== AssessmentStatus.PENDING) {
            throw new ConflictException('Assessment is no longer pending');
        }
        const questions = assessment.questions_json;
        if (!Array.isArray(questions) || answers.length !== questions.length ||
            questions.some((question, index) => question?.question !== answers[index].question)) {
            throw new BadRequestException('Answers must match the assessment questions');
        }
        const submission = await this.assessmentRepo.update({
            id: assessment.id,
            candidate_id: candidate.id,
            status: AssessmentStatus.PENDING,
        }, {
            answers_json: answers,
            status: AssessmentStatus.SUBMITTED,
            submitted_at: new Date(),
        });
        if (submission.affected !== 1) {
            throw new ConflictException('Assessment is no longer pending');
        }

        return { success: true, status: AssessmentStatus.SUBMITTED };
    }

    async evaluateAssessment(assessmentId: number) {
        const assessment = await this.assessmentRepo.findOne({
            where: { id: assessmentId },
            relations: ['candidate', 'candidate.job_post']
        });

        if (!assessment) throw new NotFoundException('Assessment not found');
        if (assessment.status === AssessmentStatus.PENDING) {
            throw new ConflictException('Assessment has not been submitted');
        }

        if (!this.aiService) {
            this.logger.debug('AI service not available, skipping evaluateAssessment');
            return assessment;
        }

        const job = assessment.candidate.job_post;

        const prompt = `
### TASK:
Evaluate candidate answers based on the job description. Review for duplicated answers, generic AI-generated content patterns, and copy-pasting.
Job Title: ${job?.title}
Job Description: ${job?.description}
Questions & Candidate Answers: ${JSON.stringify({ questions: assessment.questions_json, answers: assessment.answers_json })}

### OUTPUT FORMAT:
You MUST return ONLY a valid JSON object in this structure:
{
  "score": <number 1-10>,
  "pros": ["point 1", "point 2"],
  "cons": ["point 1", "point 2"],
  "recommendation": "HIRE" | "POTENTIAL" | "REJECT",
  "duplication_flag": <boolean: true if answers appear highly suspicious, AI-generated, or copy-pasted>
}
`;

        const feedback = await this.aiService.evaluateAssessment(prompt);
        if (feedback) {
            await this.assessmentRepo.update(assessmentId, { ai_feedback: feedback });
            assessment.ai_feedback = feedback;
        }
        return assessment;
    }

    async confirmAssessment(assessmentId: number, score: number) {
        if (!Number.isFinite(score) || score < 0 || score > 10) {
            throw new BadRequestException('Official score must be a number between 0 and 10');
        }
        return this.assessmentRepo.manager.transaction(async manager => {
            const assessments = manager.getRepository(Assessment);
            const candidates = manager.getRepository(Candidate);
            const assessment = await assessments.findOneBy({ id: assessmentId });
            if (!assessment) throw new NotFoundException('Assessment not found');

            const latest = await assessments.findOne({
                where: { candidate_id: assessment.candidate_id },
                order: { created_at: 'DESC', id: 'DESC' },
            });
            if (latest?.id !== assessmentId) {
                throw new ConflictException('Only the latest assessment can be confirmed');
            }
            const confirmed = await assessments.update(
                { id: assessmentId, status: AssessmentStatus.SUBMITTED },
                { status: AssessmentStatus.EVALUATED },
            );
            if (confirmed.affected !== 1) {
                throw new ConflictException('Assessment is no longer awaiting confirmation');
            }
            const updated = await candidates.update(
                { id: assessment.candidate_id, status: CandidateStatus.ASSESSMENT_SENT },
                { overall_score: score, status: CandidateStatus.ASSESSED },
            );
            if (updated.affected !== 1) {
                throw new ConflictException('Candidate is no longer awaiting assessment');
            }
            return assessments.findOne({ where: { id: assessmentId }, relations: ['candidate'] });
        });
    }

    async approveInterview(assessmentId: number, user: any, scheduleData?: any) {
        const assessment = await this.assessmentRepo.findOne({
            where: { id: assessmentId },
            relations: ['candidate', 'candidate.job_post']
        });
        if (!assessment) throw new NotFoundException('Assessment not found');
        if (!assessment.candidate) throw new NotFoundException('Candidate not found for assessment');
        if (assessment.candidate.status !== CandidateStatus.ASSESSED) {
            throw new ConflictException(`Ứng viên không ở trạng thái chờ duyệt đánh giá (ASSESSED) (hiện tại: ${assessment.candidate.status})`);
        }

        const scheduledDate = scheduleData?.scheduled_at
            ? new Date(scheduleData.scheduled_at)
            : new Date(`${shiftBusinessDate(todayVN(), 3)}T14:00:00+07:00`);

        const interview = this.interviewRepo.create({
            candidate_id: assessment.candidate_id,
            scheduled_at: scheduledDate,
            location: scheduleData?.location || 'Google Meet',
            meeting_link: scheduleData?.meeting_link || '',
            hr_interviewer: scheduleData?.hr_interviewer || 'HR Dept',
            result_status: InterviewStatus.PENDING
        });
        const savedInterview = await this.interviewRepo.save(interview);

        await this.candidateRepo.update(assessment.candidate_id, {
            status: CandidateStatus.INTERVIEW_SCHEDULED
        });

        // Record ActivityLog with approver info
        await this.activityLogRepo.save(this.activityLogRepo.create({
            user_id: user?.id || user?.userId || null,
            username: user?.username || 'system',
            full_name: user?.full_name || '',
            action: 'APPROVE_INTERVIEW',
            module: 'HR',
            entity_id: String(assessmentId),
            description: `HR approved interview for candidate ${assessment.candidate.name} (Assessment #${assessmentId})`,
            details: {
                assessment_id: assessmentId,
                candidate_id: assessment.candidate_id,
                candidate_name: assessment.candidate.name,
                interview_id: savedInterview.id,
                scheduled_at: scheduledDate
            }
        }));

        return { success: true, interview: savedInterview };
    }

    async rejectAssessment(assessmentId: number, user: any, reason?: string) {
        const assessment = await this.assessmentRepo.findOne({
            where: { id: assessmentId },
            relations: ['candidate', 'candidate.job_post']
        });
        if (!assessment) throw new NotFoundException('Assessment not found');
        if (!assessment.candidate) throw new NotFoundException('Candidate not found for assessment');
        if (assessment.candidate.status !== CandidateStatus.ASSESSED) {
            throw new ConflictException(`Ứng viên không ở trạng thái chờ duyệt đánh giá (ASSESSED) (hiện tại: ${assessment.candidate.status})`);
        }

        await this.candidateRepo.update(assessment.candidate_id, {
            status: CandidateStatus.REJECTED
        });

        const score = assessment.candidate.overall_score;

        // Record ActivityLog with rejecter info
        await this.activityLogRepo.save(this.activityLogRepo.create({
            user_id: user?.id || user?.userId || null,
            username: user?.username || 'system',
            full_name: user?.full_name || '',
            action: 'REJECT_CANDIDATE',
            module: 'HR',
            entity_id: String(assessmentId),
            description: `HR rejected candidate ${assessment.candidate.name} after assessment #${assessmentId}`,
            details: {
                assessment_id: assessmentId,
                candidate_id: assessment.candidate_id,
                candidate_name: assessment.candidate.name,
                score,
                reason
            }
        }));

        return { success: true, candidate_id: assessment.candidate_id, status: CandidateStatus.REJECTED };
    }

    async generateAIQuestions(candidateId: number) {
        const candidate = await this.candidateRepo.findOne({
            where: { id: candidateId },
            relations: ['job_post']
        });
        if (!candidate) throw new NotFoundException('Candidate not found');

        if (!this.aiService) {
            this.logger.debug('AI service not available, returning empty questions');
            return [];
        }

        return this.aiService.generateRecruitmentQuestions(
            candidate.job_post?.description || '',
            candidate.cv_url || '',
            {
                name: candidate.name,
                phone: candidate.phone || undefined,
                email: candidate.email || undefined,
                address: typeof candidate.extra_info?.address === 'string' ? candidate.extra_info.address : undefined,
                cccd: typeof candidate.extra_info?.cccd === 'string' ? candidate.extra_info.cccd : undefined,
                dateOfBirth: typeof candidate.extra_info?.date_of_birth === 'string' ? candidate.extra_info.date_of_birth : undefined,
            },
        );
    }

    // --- INTERVIEWS ---
    async findInterviews(candidateId?: number) {
         const where: any = {};
         if (candidateId) where.candidate_id = candidateId;
         return this.interviewRepo.find({ where, relations: ['candidate'], order: { scheduled_at: 'ASC' } });
    }

    async findLimitedInterviews(candidateId?: number) {
        const scope = candidateId ? { candidate_id: candidateId } : {};
        const start = dayBoundsVN(todayVN()).start;
        const relations = ['candidate'];
        const upcoming = await this.interviewRepo.find({
            relations, where: { ...scope, scheduled_at: MoreThanOrEqual(start) },
            order: { scheduled_at: 'ASC', id: 'ASC' },
        });
        const where = { ...scope, scheduled_at: LessThan(start) };
        const take = HR_LIST_LIMIT - upcoming.length;
        if (take <= 0) {
            return limitedList(upcoming, upcoming.length + await this.interviewRepo.count({ where }));
        }
        // Select the most recent history, then restore chronological display order.
        const [past, count] = await this.interviewRepo.findAndCount({
            relations, where, take, order: { scheduled_at: 'DESC', id: 'DESC' },
        });
        return limitedList([...past.reverse(), ...upcoming], upcoming.length + count);
    }

    async createInterview(data: Partial<Interview>) {
        if (data?.candidate_id == null) throw new BadRequestException('candidate_id is required');

        const interview = this.interviewRepo.create(data);
        await this.candidateRepo.update(data.candidate_id, { status: CandidateStatus.INTERVIEW_SCHEDULED });
        return this.interviewRepo.save(interview);
    }

    async updateInterview(id: number, data: Partial<Interview>) {
        await this.interviewRepo.update(id, data);
        return this.interviewRepo.findOne({ where: { id } });
    }
    
    async deleteInterview(id: number) {
        return this.interviewRepo.delete(id);
    }

    // ==================== 360 REVIEW MODULE ====================

    // --- Review Questions ---
    async findAllReviewQuestions() {
        return this.reviewQuestionRepo.find({ order: { created_at: 'DESC' } });
    }

    async createReviewQuestion(data: Partial<ReviewQuestion>) {
        const q = this.reviewQuestionRepo.create(data);
        return this.reviewQuestionRepo.save(q);
    }

    async updateReviewQuestion(id: number, data: Partial<ReviewQuestion>) {
        await this.reviewQuestionRepo.update(id, data);
        return this.reviewQuestionRepo.findOne({ where: { id } });
    }

    async deleteReviewQuestion(id: number) {
        return this.reviewQuestionRepo.delete(id);
    }

    // --- Review Campaigns ---
    async findAllReviewCampaigns() {
        return this.reviewCampaignRepo.find({ order: { created_at: 'DESC' } });
    }

    findLimitedReviewCampaigns() {
        return listWithOpenRows(this.reviewCampaignRepo,
            { status: Not(CampaignStatus.COMPLETED) }, { status: CampaignStatus.COMPLETED });
    }

    async createReviewCampaign(data: Partial<ReviewCampaign> & { participant_ids?: number[] }, manager?: EntityManager) {
        const { participant_ids, ...campaignData } = data;
        const repo = manager?.getRepository(ReviewCampaign) ?? this.reviewCampaignRepo;
        const campaign = repo.create(campaignData);
        const savedCampaign = await repo.save(campaign);

        if (savedCampaign.status === CampaignStatus.ACTIVE && participant_ids && participant_ids.length > 0) {
            await this.generateReviewsForCampaign(savedCampaign, participant_ids, manager);
        }

        return savedCampaign;
    }

    async updateReviewCampaign(id: number, data: Partial<ReviewCampaign> & { participant_ids?: number[] }) {
        const { participant_ids, ...campaignData } = data;
        
        const existing = await this.reviewCampaignRepo.findOne({ where: { id } });
        if (!existing) throw new NotFoundException('Campaign not found');

        await this.reviewCampaignRepo.update(id, campaignData);
        const updated = await this.reviewCampaignRepo.findOne({ where: { id } });

        // If transitioning to ACTIVE, generate reviews
        if (existing.status !== CampaignStatus.ACTIVE && updated?.status === CampaignStatus.ACTIVE && participant_ids && participant_ids.length > 0) {
            await this.generateReviewsForCampaign(updated, participant_ids);
        }

        return updated;
    }

    async deleteReviewCampaign(id: number) {
        // Also delete associated reviews
        await this.employeeReviewRepo.delete({ campaign_id: id });
        return this.reviewCampaignRepo.delete(id);
    }

    private async generateReviewsForCampaign(campaign: ReviewCampaign, participantIds: number[], manager?: EntityManager) {
        const config = campaign.config_json || []; // e.g., [{ category: 'Kỹ năng', count: 3 }]
        
        // Fetch all questions
        const questions = manager?.getRepository(ReviewQuestion) ?? this.reviewQuestionRepo;
        const reviews = manager?.getRepository(EmployeeReview) ?? this.employeeReviewRepo;
        const allQuestions = await questions.find();
        
        // Create reviews
        for (const empId of participantIds) {
            // 1. Self Review
            const selfQuestions = this.pickRandomQuestions(allQuestions, config);
            const selfReview = reviews.create({
                campaign_id: campaign.id,
                reviewer_id: empId,
                reviewee_id: empId,
                questions_json: selfQuestions,
                status: ReviewStatus.PENDING,
            });
            await reviews.save(selfReview);

            // 2. Peer Reviews (Cross-evaluation)
            // Pick 2 random peers (if available)
            const peers = participantIds.filter(id => id !== empId);
            const selectedPeers = peers.sort(() => 0.5 - Math.random()).slice(0, 2);
            
            for (const peerId of selectedPeers) {
                const peerQuestions = this.pickRandomQuestions(allQuestions, config);
                const peerReview = reviews.create({
                    campaign_id: campaign.id,
                    reviewer_id: peerId, // Peer evaluates empId
                    reviewee_id: empId,
                    questions_json: peerQuestions,
                    status: ReviewStatus.PENDING,
                });
                await reviews.save(peerReview);
            }
        }
    }

    private pickRandomQuestions(allQuestions: ReviewQuestion[], config: any[]) {
        let picked = [];
        for (const conf of config) {
            const categoryQuestions = allQuestions.filter(q => q.category === conf.category);
            const shuffled = categoryQuestions.sort(() => 0.5 - Math.random());
            picked.push(...shuffled.slice(0, conf.count));
        }
        return picked;
    }

    // --- Employee Reviews ---
    async findEmployeeReviews(reviewerId?: number, campaignId?: number) {
        const where: any = {};
        if (reviewerId) where.reviewer_id = reviewerId;
        if (campaignId) where.campaign_id = campaignId;

        return this.employeeReviewRepo.find({
            where,
            relations: ['campaign', 'reviewer', 'reviewee'],
            order: { created_at: 'DESC' }
        });
    }

    findLimitedEmployeeReviews(reviewerId: number) {
        return listWithOpenRows(this.employeeReviewRepo,
            { reviewer_id: reviewerId, status: Not(ReviewStatus.SUBMITTED) },
            { reviewer_id: reviewerId, status: ReviewStatus.SUBMITTED },
            ['campaign', 'reviewer', 'reviewee']);
    }

    async submitEmployeeReview(id: number, answers: any, { generateFeedback = true } = {}) {
        const review = await this.employeeReviewRepo.findOne({ where: { id }, relations: ['reviewee', 'campaign'] });
        if (!review) throw new NotFoundException('Review not found');
        if (review.status === ReviewStatus.SUBMITTED || review.campaign?.status !== CampaignStatus.ACTIVE) {
            throw new ConflictException('Bài đánh giá đã nộp hoặc chiến dịch chưa mở.');
        }

        review.answers_json = answers;
        review.status = ReviewStatus.SUBMITTED;
        review.submitted_at = new Date();

        if (!generateFeedback) return this.employeeReviewRepo.save(review);

        // Submission is a user action; AI only supplies optional feedback.
        const isSelf = review.reviewer_id === review.reviewee_id;
        const prompt = `
        Bạn là một chuyên gia Nhân sự. Dựa vào các câu hỏi và câu trả lời đánh giá 360 độ sau đây của nhân viên ${review.reviewee.full_name} (${isSelf ? 'Tự đánh giá' : 'Đồng nghiệp đánh giá'}), hãy đưa ra:
        1. Nhận xét tổng quan (Điểm mạnh, điểm yếu).
        2. Gợi ý cải thiện (Actionable feedback).
        
        Câu hỏi và câu trả lời:
        ${JSON.stringify({ questions: review.questions_json, answers: review.answers_json })}
        
        OUTPUT FORMAT: Return ONLY a valid JSON object with the key "feedback_markdown" containing the markdown feedback.
        `;

        if (!this.aiService) {
            this.logger.debug('AI service not available, using default review feedback');
            review.ai_feedback = 'Đã ghi nhận kết quả đánh giá.';
            return this.employeeReviewRepo.save(review);
        }

        try {
            const result = await this.aiService.evaluateAssessment(prompt);
            review.ai_feedback = typeof result?.feedback_markdown === 'string' && result.feedback_markdown
                ? result.feedback_markdown
                : 'Đã ghi nhận kết quả đánh giá.';
        } catch (e) {
            review.ai_feedback = 'Đã ghi nhận kết quả đánh giá.';
        }

        return this.employeeReviewRepo.save(review);
    }
}
