import { Controller, Get, Header, Post, Put, Delete, Body, Param, Query, UseGuards, UseInterceptors, Request, ParseIntPipe, ForbiddenException, BadRequestException } from '@nestjs/common';
import { withSafeUser, withSafeUsers } from './hr-user-view';
import { EmployeeDirectory, HrSensitiveInterceptor, SkipHrSensitive } from './hr-sensitive.interceptor';
import { assertPermission, hasPermission } from '../auth/rbac-assert.helper';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { HrService } from './hr.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { LeaveStatus } from './entities/leave-request.entity';
import { Public } from '../auth/public.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission, Perm } from '../auth/permissions.decorator';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { todayVN } from '../common/business-date';

/** Khoảng kỳ lương YYYY-MM..YYYY-MM (tối đa 36 tháng); thiếu cả hai → không lọc khoảng. */
export function parsePayslipPeriodRange(from?: string, to?: string): { from: number; to: number } | undefined {
    if (!from && !to) return undefined;
    const parse = (value?: string) => {
        const m = /^(\d{4})-(\d{2})$/.exec(value ?? '');
        const month = m ? Number(m[2]) : 0;
        if (!m || month < 1 || month > 12) throw new BadRequestException('Kỳ lương phải có dạng YYYY-MM');
        return Number(m[1]) * 12 + month - 1;
    };
    const start = parse(from);
    const end = parse(to);
    if (end < start) throw new BadRequestException('Kỳ lương "đến" phải sau kỳ "từ"');
    if (end - start >= 36) throw new BadRequestException('Khoảng kỳ lương tối đa 36 tháng');
    return { from: start, to: end };
}

@Controller('hr')
@UseInterceptors(HrSensitiveInterceptor)
@RequiresPackage(PackageKey.HR)
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class HrController {
    constructor(private readonly hrService: HrService, private readonly permCache: PermissionCacheService) { }

    // ==================== WORK SHIFT ====================
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('shifts')
    findAllShifts() {
        return this.hrService.findAllShifts();
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('shifts')
    createShift(@Body() data: any) {
        return this.hrService.createShift(data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('shifts/:id')
    updateShift(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateShift(+id, data);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('shifts/:id')
    deleteShift(@Param('id') id: string) {
        return this.hrService.deleteShift(+id);
    }

    // ==================== EMPLOYEE ====================
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @EmployeeDirectory()
    @Get('employees')
    async findAllEmployees() {
        return withSafeUsers(await this.hrService.findAllEmployees(), 'user');
    }

    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @EmployeeDirectory()
    @Get('employees/by-user/:userId')
    async findEmployeeByUserId(@Param('userId') userId: string) {
        return withSafeUser(await this.hrService.findEmployeeByUserId(+userId) as any, 'user');
    }

    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @EmployeeDirectory()
    @Get('employees/:id')
    async findOneEmployee(@Param('id') id: string) {
        return withSafeUser(await this.hrService.findOneEmployee(+id), 'user');
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('employees')
    async createEmployee(@Body() data: any, @Request() req: any) {
        if (data && (data.user_id != null || data.user != null)) {
            await assertPermission(req.user, this.permCache, 'HR_SENSITIVE', 'view');
        }
        const { id, ...employee } = data;
        return this.hrService.createEmployee(employee);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('employees/:id')
    async updateEmployee(@Param('id') id: string, @Body() data: any, @Request() req: any) {
        if ('user_id' in data || 'user' in data || 'id' in data) {
            await assertPermission(req.user, this.permCache, 'HR_SENSITIVE', 'view');
        }
        return this.hrService.updateEmployee(+id, data);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('employees/:id')
    deleteEmployee(@Param('id') id: string) {
        return this.hrService.deleteEmployee(+id);
    }

    // ==================== ATTENDANCE ====================
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('attendances')
    findAttendances(
        @Query('employee_id') employeeId?: string,
        @Query('month') month?: string,
        @Query('year') year?: string,
    ) {
        return this.hrService.findAttendances(
            employeeId ? +employeeId : undefined,
            month ? +month : undefined,
            year ? +year : undefined,
        );
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('check-in')
    checkIn(@Body('employee_id') employeeId: number) {
        return this.hrService.checkIn(employeeId);
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('check-out')
    checkOut(@Body('employee_id') employeeId: number) {
        return this.hrService.checkOut(employeeId);
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('attendances')
    createAttendance(@Body() data: any) {
        return this.hrService.createAttendance(data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('attendances/:id')
    updateAttendance(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateAttendance(+id, data);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('attendances/:id')
    deleteAttendance(@Param('id') id: string) {
        return this.hrService.deleteAttendance(+id);
    }

    // ==================== LEAVE REQUEST ====================
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('leaves')
    async findAllLeaves(
        @Query('status') status?: LeaveStatus,
        @Query('year') year?: string,
        @Query('limit_mode') limitMode?: string,
        @Request() req?: any,
    ) {
        const parsedYear = year ? Number(year) : undefined;
        const filterYear = parsedYear && Number.isInteger(parsedYear) && parsedYear >= 1900 && parsedYear <= 9999 ? parsedYear : undefined;
        if (limitMode === '1') {
            const page = await this.hrService.findLimitedLeaves(status, filterYear);
            const locked_leave_ids = req?.user && await hasPermission(req.user, this.permCache, 'HR_SENSITIVE', 'view')
                ? await this.hrService.lockedLeaveIds(page.items) : [];
            return { ...page, items: withSafeUsers(page.items, 'approved_by'), locked_leave_ids };
        }
        const rows = filterYear ? await this.hrService.findAllLeaves(status, undefined, filterYear)
            : await this.hrService.findAllLeaves(status);
        return withSafeUsers(rows, 'approved_by');
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('leaves')
    createLeave(@Body() data: any) {
        return this.hrService.createLeave(data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('leaves/:id/approve')
    approveLeave(
        @Param('id') id: string,
        @Body() body: { approved: boolean; reject_reason?: string },
        @Request() req: any,
    ) {
        return this.hrService.approveLeave(+id, req.user.userId, body.approved, body.reject_reason);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('leaves/:id')
    deleteLeave(@Param('id') id: string) {
        return this.hrService.deleteLeave(+id);
    }

    // ==================== LEAVE ENTITLEMENT ====================
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('entitlements')
    findEntitlements(
        @Query('employee_id') employeeId?: string,
        @Query('year') year?: string,
    ) {
        return this.hrService.findEntitlements(
            employeeId ? +employeeId : undefined,
            year ? +year : undefined,
        );
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('entitlements')
    createEntitlement(@Body() data: any) {
        return this.hrService.createEntitlement(data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('entitlements/:id')
    updateEntitlement(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateEntitlement(+id, data);
    }

    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('balance/:employeeId')
    getLeaveBalance(
        @Param('employeeId') employeeId: string,
        @Query('year') year?: string,
    ) {
        const y = year ? +year : Number(todayVN().slice(0, 4));
        return this.hrService.getLeaveBalance(+employeeId, y);
    }

    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('leave-carryover-config')
    getLeaveCarryoverConfig() {
        return this.hrService.getLeaveCarryoverConfig();
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('leave-carryover-config')
    saveLeaveCarryoverConfig(@Body() data: { enabled?: boolean; max_days?: number }) {
        return this.hrService.saveLeaveCarryoverConfig(data);
    }

    // ==================== ASSET ASSIGNMENT ====================
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('assets')
    findAllAssets(@Query('employee_id') employeeId?: string, @Query('limit_mode') limitMode?: string) {
        if (limitMode === '1') return this.hrService.findLimitedAssets(employeeId ? +employeeId : undefined);
        return this.hrService.findAllAssets(employeeId ? +employeeId : undefined);
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('assets')
    createAsset(@Body() data: any) {
        return this.hrService.createAsset(data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('assets/:id')
    updateAsset(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateAsset(+id, data);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('assets/:id')
    deleteAsset(@Param('id') id: string) {
        return this.hrService.deleteAsset(+id);
    }

    // ==================== PAYSLIP ====================
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('payslips')
    async findPayslips(
        @Request() req: any,
        @Query('employee_id') employeeId?: string,
        @Query('month') month?: string,
        @Query('year') year?: string,
        @Query('from_period') fromPeriod?: string,
        @Query('to_period') toPeriod?: string,
    ) {
        const range = parsePayslipPeriodRange(fromPeriod, toPeriod);
        let targetEmployeeId = employeeId ? +employeeId : undefined;
        if (!(await hasPermission(req.user, this.permCache, 'HR_SENSITIVE', 'view'))) {
            const userId = Number(req.user?.id ?? req.user?.userId);
            if (!userId) return [];
            const employee = await this.hrService.findEmployeeByUserId(userId);
            if (!employee || (employeeId && targetEmployeeId !== employee.id)) return [];
            targetEmployeeId = employee.id;
        }

        return this.hrService.findPayslips(
            targetEmployeeId,
            month ? +month : undefined,
            year ? +year : undefined,
            range,
        );
    }

    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('payslips/work-summary')
    async getPayslipWorkSummary(
        @Request() req: any,
        @Query('employee_id') employeeId: string,
        @Query('month') month: string,
        @Query('year') year: string,
        @Query('standard_work_days') standardWorkDays?: string,
    ) {
        // Cùng phạm vi như danh sách phiếu lương: không có HR_SENSITIVE:view thì chỉ xem của chính mình.
        if (!(await hasPermission(req.user, this.permCache, 'HR_SENSITIVE', 'view'))) {
            const userId = Number(req.user?.id ?? req.user?.userId);
            const employee = userId ? await this.hrService.findEmployeeByUserId(userId) : null;
            if (!employee || +employeeId !== employee.id) {
                throw new ForbiddenException('Không có quyền xem số công của nhân viên khác');
            }
        }
        return this.hrService.getPayslipWorkSummary(
            +employeeId,
            +month,
            +year,
            standardWorkDays !== undefined ? +standardWorkDays : undefined,
        );
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('payslips')
    async createPayslip(@Body() data: any) {
        const { id, ...payslip } = data;
        const saved = await this.hrService.createPayslip(payslip);
        return this.hrService.findOnePayslip(saved.id);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('payslips/:id')
    async updatePayslip(@Param('id') id: string, @Body() data: any, @Request() req: any) {
        if ('employee_id' in data || 'employee' in data || 'id' in data) {
            await assertPermission(req.user, this.permCache, 'HR_SENSITIVE', 'view');
        }
        return this.hrService.updatePayslip(+id, data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Post('payslips/:id/approve')
    approvePayslip(@Param('id', ParseIntPipe) id: number) {
        return this.hrService.approvePayslip(id);
    }

    @RequirePermission('FINANCE', 'can_create')
    @Perm('FINANCE', 'create')
    @SkipHrSensitive()
    @Get('payslips/approved')
    findApprovedPayslips() {
        return this.hrService.findApprovedPayslips();
    }

    @RequirePermission('FINANCE', 'can_create')
    @Perm('FINANCE', 'create')
    @SkipHrSensitive()
    @Post('payslips/:id/pay')
    payPayslip(@Param('id', ParseIntPipe) id: number, @Body() data: any) {
        return this.hrService.payPayslip(id, data);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('payslips/:id')
    deletePayslip(@Param('id') id: string) {
        return this.hrService.deletePayslip(+id);
    }

    // ==================== TRAINING PLAN ====================
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('trainings')
    findTrainingPlans(@Query('employee_id') employeeId?: string, @Query('limit_mode') limitMode?: string) {
        if (limitMode === '1') return this.hrService.findLimitedTrainingPlans(employeeId ? +employeeId : undefined);
        return this.hrService.findTrainingPlans(employeeId ? +employeeId : undefined);
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('trainings')
    createTrainingPlan(@Body() data: any) {
        return this.hrService.createTrainingPlan(data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('trainings/:id')
    updateTrainingPlan(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateTrainingPlan(+id, data);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('trainings/:id')
    deleteTrainingPlan(@Param('id') id: string) {
        return this.hrService.deleteTrainingPlan(+id);
    }

    // ==================== RECRUITMENT ====================

    @Perm('HR', 'view')
    @Get('recruitment/jobs')
    @RequirePermission('HR', 'can_view')
    findAllJobs() {
        return this.hrService.findAllJobs();
    }

    @Perm('HR', 'create')
    @Post('recruitment/jobs')
    @RequirePermission('HR', 'can_create')
    createJob(@Body() data: any) {
        return this.hrService.createJob(data);
    }

    @Perm('HR', 'update')
    @Put('recruitment/jobs/:id')
    @RequirePermission('HR', 'can_update')
    updateJob(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateJob(+id, data);
    }

    @Perm('HR', 'delete')
    @Delete('recruitment/jobs/:id')
    @RequirePermission('HR', 'can_delete')
    deleteJob(@Param('id') id: string) {
        return this.hrService.deleteJob(+id);
    }

    @Perm('HR', 'create')
    @Post('recruitment/jobs/parse-requirements')
    @RequirePermission('HR', 'can_create')
    parseRequirements(@Body('description') description: string) {
        // We inject AiService implicitly via HrService, wait, HrService does not expose it natively unless we add a wrapper.
        // It's better to add the wrapper in HrService or inject AiService directly into HrController.
        // Let's call hrService.parseJDCompetencies (need to add it)
        return this.hrService.parseJDCompetencies(description);
    }

    @Perm('HR', 'view')
    @Get('recruitment/candidates')
    @RequirePermission('HR', 'can_view')
    findCandidates(@Query('job_id') jobId?: string, @Query('limit_mode') limitMode?: string) {
        if (limitMode === '1') return this.hrService.findLimitedCandidates(jobId ? +jobId : undefined);
        return this.hrService.findCandidates(jobId ? +jobId : undefined);
    }

    @Perm('HR', 'create')
    @Post('recruitment/candidates')
    @RequirePermission('HR', 'can_create')
    createCandidate(@Body() data: any) {
        return this.hrService.createCandidate(data);
    }

    @Perm('HR', 'update')
    @Put('recruitment/candidates/:id')
    @RequirePermission('HR', 'can_update')
    updateCandidate(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateCandidate(+id, data);
    }

    @Perm('HR', 'delete')
    @Delete('recruitment/candidates/:id')
    @RequirePermission('HR', 'can_delete')
    deleteCandidate(@Param('id') id: string) {
        return this.hrService.deleteCandidate(+id);
    }

    @Perm('HR', 'update')
    @Get('recruitment/candidates/:id/email/preview')
    @Header('Cache-Control', 'no-store')
    @RequirePermission('HR', 'can_update')
    previewCandidateEmail(@Param('id', ParseIntPipe) id: number) {
        return this.hrService.previewCandidateEmail(id);
    }

    @Perm('HR', 'update')
    @Post('recruitment/candidates/:id/email/send')
    @RequirePermission('HR', 'can_update')
    sendCandidateEmail(@Param('id', ParseIntPipe) id: number, @Body('previewVersion') previewVersion: unknown, @Request() req: any) {
        return this.hrService.sendCandidateEmail(id, previewVersion, req.user);
    }

    @Perm('HR', 'update')
    @Post('recruitment/candidates/:id/send-assessment')
    @RequirePermission('HR', 'can_update')
    sendAssessment(@Param('id') id: string, @Body('questions') questions: any[]) {
        return this.hrService.createAssessment(+id, questions);
    }

    @Perm('HR', 'update')
    @Post('recruitment/candidates/:id/generate-questions')
    @RequirePermission('HR', 'can_update')
    generateQuestions(@Param('id') id: string) {
        return this.hrService.generateAIQuestions(+id);
    }

    @Perm('HR', 'view')
    @Get('recruitment/assessments/:candidateId')
    @RequirePermission('HR', 'can_view')
    getAssessment(@Param('candidateId') candidateId: string) {
        return this.hrService.getAssessmentByCandidate(+candidateId);
    }
    
    @Perm('HR', 'update')
    @Post('recruitment/assessments/:id/evaluate')
    @RequirePermission('HR', 'can_update')
    evaluateAssessment(@Param('id') id: string) {
        return this.hrService.evaluateAssessment(+id);
    }

    @Put('recruitment/assessments/:id')
    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    confirmAssessment(@Param('id') id: string, @Body('overall_score') score: number) {
        return this.hrService.confirmAssessment(+id, score);
    }

    @Post(['recruitment/assessments/:id/approve-interview', 'assessments/:id/approve-interview'])
    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    approveInterview(
        @Param('id') id: string,
        @Request() req: any,
        @Body() body?: any
    ) {
        return this.hrService.approveInterview(+id, req.user, body);
    }

    @Post(['recruitment/assessments/:id/reject', 'assessments/:id/reject'])
    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    rejectAssessment(
        @Param('id') id: string,
        @Request() req: any,
        @Body() body?: any
    ) {
        return this.hrService.rejectAssessment(+id, req.user, body?.reason);
    }

    @Perm('HR', 'view')
    @Get('recruitment/interviews')
    @RequirePermission('HR', 'can_view')
    findInterviews(@Query('candidate_id') candidateId?: string, @Query('limit_mode') limitMode?: string) {
        if (limitMode === '1') return this.hrService.findLimitedInterviews(candidateId ? +candidateId : undefined);
        return this.hrService.findInterviews(candidateId ? +candidateId : undefined);
    }

    @Perm('HR', 'create')
    @Post('recruitment/interviews')
    @RequirePermission('HR', 'can_create')
    createInterview(@Body() data: any) {
        return this.hrService.createInterview(data);
    }

    @Perm('HR', 'update')
    @Put('recruitment/interviews/:id')
    @RequirePermission('HR', 'can_update')
    updateInterview(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateInterview(+id, data);
    }

    @Perm('HR', 'delete')
    @Delete('recruitment/interviews/:id')
    @RequirePermission('HR', 'can_delete')
    deleteInterview(@Param('id') id: string) {
        return this.hrService.deleteInterview(+id);
    }
    // ==================== 360 REVIEW MODULE ====================

    // --- Review Questions ---
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('review-questions')
    findAllReviewQuestions() {
        return this.hrService.findAllReviewQuestions();
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('review-questions')
    createReviewQuestion(@Body() data: any) {
        return this.hrService.createReviewQuestion(data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('review-questions/:id')
    updateReviewQuestion(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateReviewQuestion(+id, data);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('review-questions/:id')
    deleteReviewQuestion(@Param('id') id: string) {
        return this.hrService.deleteReviewQuestion(+id);
    }

    // --- Review Campaigns ---
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('review-campaigns')
    findAllReviewCampaigns(@Query('limit_mode') limitMode?: string) {
        if (limitMode === '1') return this.hrService.findLimitedReviewCampaigns();
        return this.hrService.findAllReviewCampaigns();
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('review-campaigns')
    createReviewCampaign(@Body() data: any) {
        return this.hrService.createReviewCampaign(data);
    }

    @RequirePermission('HR', 'can_update')
    @Perm('HR', 'update')
    @Put('review-campaigns/:id')
    updateReviewCampaign(@Param('id') id: string, @Body() data: any) {
        return this.hrService.updateReviewCampaign(+id, data);
    }

    @RequirePermission('HR', 'can_delete')
    @Perm('HR', 'delete')
    @Delete('review-campaigns/:id')
    deleteReviewCampaign(@Param('id') id: string) {
        return this.hrService.deleteReviewCampaign(+id);
    }

    // --- Employee Reviews ---
    @RequirePermission('HR', 'can_view')
    @Perm('HR', 'view')
    @Get('employee-reviews')
    findEmployeeReviews(
        @Query('reviewer_id') reviewerId?: string,
        @Query('campaign_id') campaignId?: string,
    ) {
        return this.hrService.findEmployeeReviews(
            reviewerId ? +reviewerId : undefined,
            campaignId ? +campaignId : undefined,
        );
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('employee-reviews/:id/submit')
    submitEmployeeReview(@Param('id') id: string, @Body('answers') answers: any) {
        return this.hrService.submitEmployeeReview(+id, answers);
    }

    @RequirePermission('HR', 'can_create')
    @Perm('HR', 'create')
    @Post('review-questions-seed')
    async seedReviewQuestions() {
        const fs = require('fs');
        const { resolveCoreAsset } = require('../common/utils/asset-path.util');
        const dataPath = resolveCoreAsset('parsed_questions.json', __dirname);
        if (fs.existsSync(dataPath)) {
            const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
            for (const item of data) {
                await this.hrService.createReviewQuestion(item);
            }
            return { message: `Seeded ${data.length} questions` };
        }
        return { message: 'File not found' };
    }
}
