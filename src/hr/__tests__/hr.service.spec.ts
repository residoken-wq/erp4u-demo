import { Not } from 'typeorm';
import { HrController } from '../hr.controller';
import { HrMeController } from '../hr-me.controller';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { HrService } from '../hr.service';
import { Candidate, CandidateStatus } from '../entities/candidate.entity';
import { AssessmentStatus } from '../entities/assessment.entity';
import { CampaignStatus } from '../entities/review-campaign.entity';
import { ReviewStatus } from '../entities/employee-review.entity';
import { ActivityLog } from '../../system/entities/activity-log.entity';
import { EmailService } from '../../common/services/email.service';

describe('HrService uncovered recruitment, training, asset, and 360 review flows (TEST-COV16)', () => {
  it('retains every unfinished campaign beyond 500 and only counts completed history', async () => {
    const { service, reviewCampaignRepo } = createHarness();
    const controller = new HrController(service, {} as any);
    const items = Array.from({ length: 501 }, (_, id) => ({ id, created_at: new Date(id) }));
    reviewCampaignRepo.find.mockResolvedValueOnce(items);
    reviewCampaignRepo.count.mockResolvedValueOnce(2);
    await expect(controller.findAllReviewCampaigns('1')).resolves.toEqual({
      items: [...items].reverse(), total: 503, limit: 500, truncated: true,
    });
    expect(reviewCampaignRepo.find).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: Not(CampaignStatus.COMPLETED) },
    }));
    expect(reviewCampaignRepo.count).toHaveBeenCalledWith({ where: { status: CampaignStatus.COMPLETED } });
    expect(reviewCampaignRepo.findAndCount).not.toHaveBeenCalled();
    await expect(controller.findAllReviewCampaigns()).resolves.toEqual([]);
    expect(reviewCampaignRepo.find).toHaveBeenLastCalledWith({ order: { created_at: 'DESC' } });
  });

  it('scopes both pending and submitted reviews to the signed-in reviewer', async () => {
    const { service, employeeReviewRepo } = createHarness();
    jest.spyOn(service, 'findEmployeeByUserId').mockResolvedValue({ id: 12 } as any);
    const controller = new HrMeController(service);
    const req = { user: { id: 9 } };
    const pending = { id: 1, created_at: new Date(0) };
    const submitted = { id: 2, created_at: new Date(1) };
    const relations = ['campaign', 'reviewer', 'reviewee'];
    employeeReviewRepo.find.mockResolvedValueOnce([pending]);
    employeeReviewRepo.findAndCount.mockResolvedValueOnce([[submitted], 1]);
    await expect(controller.getMyReviews(req, '1')).resolves.toEqual({
      items: [submitted, pending], total: 2, limit: 500, truncated: false,
    });
    expect(employeeReviewRepo.find).toHaveBeenCalledWith({
      where: { reviewer_id: 12, status: Not(ReviewStatus.SUBMITTED) }, relations,
    });
    expect(employeeReviewRepo.findAndCount).toHaveBeenCalledWith({
      where: { reviewer_id: 12, status: ReviewStatus.SUBMITTED }, relations, take: 499,
      order: { created_at: 'DESC', id: 'DESC' },
    });
    await expect(controller.getMyReviews(req)).resolves.toEqual([]);
    expect(employeeReviewRepo.find).toHaveBeenLastCalledWith({
      where: { reviewer_id: 12 }, relations, order: { created_at: 'DESC' },
    });
  });

  function createHarness(withAi = true) {
    const makeRepo = () => ({
      find: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
      findAndCount: jest.fn(),
      findOne: jest.fn().mockResolvedValue(null),
      findOneBy: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 1, ...d })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: { transaction: jest.fn() },
    });

    const employeeRepo = makeRepo();
    const attendanceRepo = makeRepo();
    const leaveRepo = makeRepo();
    const entitlementRepo = makeRepo();
    const assetRepo = makeRepo();
    const payslipRepo = makeRepo();
    const trainingRepo = makeRepo();
    const shiftRepo = makeRepo();
    const jobPostRepo = makeRepo();
    const candidateRepo = makeRepo();
    const assessmentRepo = makeRepo();
    const interviewRepo = makeRepo();
    const reviewQuestionRepo = makeRepo();
    const reviewCampaignRepo = makeRepo();
    const employeeReviewRepo = makeRepo();
    const activityLogRepo = makeRepo();

    const configService: any = {
      get: jest.fn().mockReturnValue('https://erp.example.com/'),
    };
    const aiService: any = withAi
      ? {
          parseJDCompetencies: jest.fn().mockResolvedValue(['TypeScript', 'NestJS']),
          evaluateAssessment: jest.fn().mockResolvedValue({ score: 8, recommendation: 'HIRE' }),
          generateRecruitmentQuestions: jest.fn().mockResolvedValue([{ question: 'Q1' }]),
        }
      : undefined;
    const emailService: any = {
      getResolvedSmtpConfig: jest.fn().mockResolvedValue({ host: 'smtp.example.com' }),
      sendRequiredHtmlMail: jest.fn().mockResolvedValue(undefined),
    };

    const tenantConfig = { get: jest.fn().mockResolvedValue('true') };
    const service = new HrService(
      employeeRepo as any,
      attendanceRepo as any,
      leaveRepo as any,
      entitlementRepo as any,
      assetRepo as any,
      payslipRepo as any,
      trainingRepo as any,
      shiftRepo as any,
      jobPostRepo as any,
      candidateRepo as any,
      assessmentRepo as any,
      interviewRepo as any,
      reviewQuestionRepo as any,
      reviewCampaignRepo as any,
      employeeReviewRepo as any,
      activityLogRepo as any,
      configService,
      aiService,
      emailService,
      undefined,
      tenantConfig as any,
    );

    return {
      service,
      assetRepo,
      trainingRepo,
      jobPostRepo,
      candidateRepo,
      assessmentRepo,
      interviewRepo,
      reviewQuestionRepo,
      reviewCampaignRepo,
      employeeReviewRepo,
      activityLogRepo,
      aiService,
      emailService,
      tenantConfig,
      configService,
    };
  }

  describe('assets and training plans', () => {
    it('supports asset CRUD with optional employeeId filter', async () => {
      const { service, assetRepo } = createHarness(false);
      await service.findAllAssets();
      expect(assetRepo.find).toHaveBeenCalledWith({
        where: {},
        relations: ['employee'],
        order: { assigned_date: 'DESC' },
      });

      await service.findAllAssets(5);
      expect(assetRepo.find).toHaveBeenLastCalledWith({
        where: { employee_id: 5 },
        relations: ['employee'],
        order: { assigned_date: 'DESC' },
      });

      await service.createAsset({ asset_name: 'Laptop Test 01' } as any);
      expect(assetRepo.save).toHaveBeenCalled();

      assetRepo.findOne.mockResolvedValueOnce({ id: 2, asset_name: 'Laptop Updated' });
      const updated = await service.updateAsset(2, { asset_name: 'Laptop Updated' } as any);
      expect(updated).toEqual({ id: 2, asset_name: 'Laptop Updated' });

      await service.deleteAsset(2);
      expect(assetRepo.delete).toHaveBeenCalledWith(2);
    });

    it('computes training plan progress from milestones (empty and partial)', async () => {
      const { service, trainingRepo } = createHarness(false);

      await service.findTrainingPlans(9);
      expect(trainingRepo.find).toHaveBeenCalledWith({
        where: { employee_id: 9 },
        relations: ['employee'],
        order: { created_at: 'DESC' },
      });

      await service.createTrainingPlan({ title: 'Onboarding Test' } as any);
      expect(trainingRepo.save).toHaveBeenCalled();

      await service.updateTrainingPlan(1, {
        milestones: [
          { title: 'M1', completed: true },
          { title: 'M2', completed: true },
          { title: 'M3', completed: false },
        ],
      } as any);
      expect(trainingRepo.update).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ progress: 67 }),
      );

      await service.updateTrainingPlan(1, { milestones: [] } as any);
      expect(trainingRepo.update).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ progress: 0 }),
      );

      await service.deleteTrainingPlan(1);
      expect(trainingRepo.delete).toHaveBeenCalledWith(1);
    });
  });

  describe('job posts & candidates', () => {
    it('performs job post CRUD and handles parseJDCompetencies with/without AI', async () => {
      const withAi = createHarness(true);
      await withAi.service.findAllJobs();
      await withAi.service.findJobBySlug('backend-dev');
      await withAi.service.createJob({ title: 'Backend Dev' });
      await withAi.service.updateJob(1, { title: 'Senior Backend Dev' });
      await withAi.service.deleteJob(1);
      await expect(withAi.service.parseJDCompetencies('NestJS JD')).resolves.toEqual([
        'TypeScript',
        'NestJS',
      ]);

      const withoutAi = createHarness(false);
      await expect(withoutAi.service.parseJDCompetencies('NestJS JD')).resolves.toBeNull();
    });

    it('creates candidate with generated UUID token without sending email', async () => {
      const { service, candidateRepo, emailService } = createHarness(false);

      const saved = await service.createCandidate({
        name: 'Ứng viên Test 01',
        email: 'ungvien01@example.com',
      });

      expect(saved.portal_token).toBeTruthy();
      expect(candidateRepo.save).toHaveBeenCalled();
      expect(emailService.sendRequiredHtmlMail).not.toHaveBeenCalled();

      await service.findCandidates(3);
      expect(candidateRepo.find).toHaveBeenCalledWith({
        where: { job_post_id: 3 },
        relations: ['job_post'],
        order: { applied_at: 'DESC' },
      });
      await service.updateCandidate(1, { phone: '0900000001' });
      await service.deleteCandidate(1);
    });
  });

  describe('candidate email', () => {
    function candidateEmailHarness(publicUrl: string | null = 'https://tenant.example.com/', companyName?: string) {
      const harness = createHarness(false);
      const { candidateRepo, activityLogRepo, tenantConfig } = harness;
      tenantConfig.get.mockImplementation(async (key: string) => {
        if (key === 'PUBLIC_APP_URL') return publicUrl ?? undefined;
        if (key === 'COMPANY_NAME') return companyName;
        return 'true';
      });
      const candidate = {
        id: 12,
        name: 'Ứng viên Test 01 <script>',
        email: 'ungvien01@example.com',
        portal_token: 'test-token',
        job_post: { title: 'Kế toán & thuế' },
        status: CandidateStatus.ASSESSMENT_SENT,
      };
      candidateRepo.findOne.mockResolvedValue(candidate);
      const logs: Array<{ id: number; timestamp: Date; details: any }> = [];
      activityLogRepo.find.mockImplementation(async () => [...logs].reverse());
      activityLogRepo.update.mockImplementation(async (logId: number, patch: any) => {
        Object.assign(logs.find(log => log.id === logId)!, patch);
        return { affected: 1 };
      });
      const manager = {
        findOne: jest.fn(async (entity: unknown, opts?: any) => {
          if (entity === Candidate) return candidate;
          if (opts?.where?.key === 'COMPANY_NAME') return companyName != null ? { value: companyName } : null;
          return { value: 'true' };
        }),
        getRepository: (entity: unknown) => entity === Candidate ? candidateRepo : activityLogRepo,
        save: jest.fn(async (_entity: unknown, row: any) => {
          const saved = { ...row, id: logs.length + 15, timestamp: new Date() };
          logs.push(saved);
          return saved;
        }),
      };
      candidateRepo.manager.transaction.mockImplementation(work => work(manager));
      return { ...harness, manager, logs };
    }

    it('expires at exactly 90 days and renews the link when reserving an email', async () => {
      const { service, candidateRepo, emailService, manager } = candidateEmailHarness();
      const candidate = await candidateRepo.findOne({});
      const issued = new Date('2026-01-01T00:00:00Z');
      candidate.updated_at = issued;
      const boundary = issued.getTime() + 90 * 86400000;
      jest.useFakeTimers().setSystemTime(boundary - 1);
      try {
        await expect(service.getCandidateByToken(candidate.portal_token)).resolves.toBe(candidate);
        jest.setSystemTime(boundary);
        await expect(service.getCandidateByToken(candidate.portal_token)).rejects.toMatchObject({
          status: 410, response: { code: 'PORTAL_LINK_EXPIRED', message: expect.stringContaining('bộ phận tuyển dụng') },
        });
        const preview = await service.previewCandidateEmail(12);
        const old = candidate.portal_token;
        candidateRepo.update = jest.fn(async (_id, patch) => {
          Object.assign(candidate, patch, { updated_at: new Date() });
          return { affected: 1 };
        });
        await service.sendCandidateEmail(12, preview.previewVersion, { id: 5 });
        expect(candidateRepo.update.mock.invocationCallOrder[0]).toBeLessThan(manager.save.mock.invocationCallOrder[0]);
        expect(candidate.portal_token).not.toBe(old);
        expect(emailService.sendRequiredHtmlMail.mock.calls[0][2]).toContain(candidate.portal_token);
        await expect(service.getCandidateByToken(candidate.portal_token)).resolves.toBe(candidate);
      } finally {
        jest.useRealTimers();
      }
    });

    it('previews escaped content with the tenant portal link and never sends while previewing', async () => {
      const { service, emailService, configService } = candidateEmailHarness();
      const preview = await service.previewCandidateEmail(12);
      expect(preview).toMatchObject({
        to: 'ungvien01@example.com',
        subject: '[ERP4U] Yêu cầu thực hiện bài đánh giá',
        lastSentAt: null,
      });
      expect(preview.html).toContain('Ứng viên Test 01 &lt;script&gt;');
      expect(preview.html).toContain('Kế toán &amp; thuế');
      expect(preview.html).toContain('https://tenant.example.com/portal/recruitment/test-token');
      expect(configService.get).not.toHaveBeenCalledWith('PUBLIC_APP_URL');
      expect(emailService.sendRequiredHtmlMail).not.toHaveBeenCalled();
    });

    it('uses the process URL only for the default tenant when the tenant has no setting', async () => {
      const { service } = candidateEmailHarness(null);
      const preview = await service.previewCandidateEmail(12);
      expect(preview.html).toContain('https://erp.example.com/portal/recruitment/test-token');
    });

    it('returns 400 instead of a localhost link when no portal URL can be resolved', async () => {
      const { service, configService, emailService } = candidateEmailHarness(null);
      configService.get.mockReturnValue(undefined);
      await expect(service.previewCandidateEmail(12)).rejects.toThrow('Chưa cấu hình địa chỉ cổng ứng viên');
      await expect(service.sendCandidateEmail(12, 'version', { id: 5 })).rejects.toThrow(BadRequestException);
      expect(emailService.sendRequiredHtmlMail).not.toHaveBeenCalled();
    });

    it('returns 400 when the tenant portal URL is not http(s)', async () => {
      const { service } = candidateEmailHarness('ftp://tenant.example.com');
      await expect(service.previewCandidateEmail(12)).rejects.toThrow(BadRequestException);
    });

    it('reserves with SENDING, sends outside the transaction, marks SENT and audits version + masked recipient', async () => {
      const { service, emailService, manager, logs, candidateRepo } = candidateEmailHarness();
      const preview = await service.previewCandidateEmail(12);
      const user = { id: 5, username: 'hr-test' };
      let statusDuringSmtp: string | undefined;
      let transactionsDuringSmtp = 0;
      emailService.sendRequiredHtmlMail.mockImplementation(async () => {
        statusDuringSmtp = logs[0]?.details.status;
        transactionsDuringSmtp = candidateRepo.manager.transaction.mock.calls.length;
      });

      await expect(service.sendCandidateEmail(12, preview.previewVersion, user)).resolves.toEqual({ success: true });
      expect(emailService.sendRequiredHtmlMail).toHaveBeenCalledWith(preview.to, preview.subject, preview.html, { host: 'smtp.example.com' });
      expect(statusDuringSmtp).toBe('SENDING');
      expect(transactionsDuringSmtp).toBe(1);
      expect(manager.save).toHaveBeenCalledWith(ActivityLog, expect.objectContaining({
        user_id: 5, username: 'hr-test', action: 'SEND_CANDIDATE_EMAIL', module: 'HR', entity_id: '12',
      }));
      expect(logs).toHaveLength(1);
      expect(logs[0].details).toEqual({
        subject: preview.subject,
        previewVersion: preview.previewVersion,
        recipient: 'u***@example.com',
        status: 'SENT',
      });
      expect(JSON.stringify(logs[0].details)).not.toContain('ungvien01@');

      await expect(service.sendCandidateEmail(12, preview.previewVersion, user)).rejects.toThrow(ConflictException);
      expect(emailService.sendRequiredHtmlMail).toHaveBeenCalledTimes(1);
      await expect(service.previewCandidateEmail(12)).resolves.toMatchObject({ lastSentAt: logs[0].timestamp });
    });

    it('marks the log FAILED with a neutral error when SMTP fails and allows a retry', async () => {
      const { service, emailService, logs } = candidateEmailHarness();
      emailService.sendRequiredHtmlMail.mockRejectedValueOnce(new BadRequestException('Không gửi được email.'));
      const preview = await service.previewCandidateEmail(12);
      await expect(service.sendCandidateEmail(12, preview.previewVersion, { id: 5 })).rejects.toThrow('Không gửi được email.');
      expect(logs[0].details).toMatchObject({ status: 'FAILED', error: 'SMTP_SEND_FAILED', recipient: 'u***@example.com' });

      const retry = await service.previewCandidateEmail(12);
      expect(retry.lastSentAt).toBeNull();
      expect(retry.previewVersion).toBe(preview.previewVersion);
      await expect(service.sendCandidateEmail(12, retry.previewVersion, { id: 5 })).resolves.toEqual({ success: true });
      expect(logs[1].details.status).toBe('SENT');
    });

    it('rejects a concurrent send with 409 while another send is in flight', async () => {
      const { service, emailService, logs } = candidateEmailHarness();
      let release!: () => void;
      emailService.sendRequiredHtmlMail.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
      const preview = await service.previewCandidateEmail(12);

      const first = service.sendCandidateEmail(12, preview.previewVersion, { id: 5 });
      await new Promise(resolve => setImmediate(resolve));
      expect(logs[0].details.status).toBe('SENDING');
      await expect(service.sendCandidateEmail(12, preview.previewVersion, { id: 6 }))
        .rejects.toThrow('Email cho ứng viên này đang được gửi');
      release();
      await expect(first).resolves.toEqual({ success: true });
      expect(emailService.sendRequiredHtmlMail).toHaveBeenCalledTimes(1);
      expect(logs).toHaveLength(1);
    });

    it('allows a retry after a stale SENDING reservation', async () => {
      const { service, emailService, logs } = candidateEmailHarness();
      logs.push({ id: 14, timestamp: new Date(Date.now() - 11 * 60_000), details: { status: 'SENDING' } });
      const preview = await service.previewCandidateEmail(12);
      expect(preview.lastSentAt).toEqual(logs[0].timestamp);
      await expect(service.sendCandidateEmail(12, preview.previewVersion, { id: 5 })).resolves.toEqual({ success: true });
      expect(emailService.sendRequiredHtmlMail).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, 'false'])('blocks preview and send when the tenant setting is %s', async value => {
      const { service, tenantConfig, candidateRepo, emailService } = candidateEmailHarness();
      tenantConfig.get.mockResolvedValue(value);
      await expect(service.previewCandidateEmail(12)).rejects.toThrow(BadRequestException);
      await expect(service.sendCandidateEmail(12, 'version', { id: 5 })).rejects.toThrow(BadRequestException);
      expect(tenantConfig.get).toHaveBeenCalledWith('HR_CANDIDATE_EMAIL_ENABLED', {
        fallbackToEnv: false, bypassCache: true,
      });
      expect(candidateRepo.manager.transaction).not.toHaveBeenCalled();
      expect(emailService.sendRequiredHtmlMail).not.toHaveBeenCalled();
    });

    it('reports missing SMTP in Vietnamese and records the attempt as FAILED', async () => {
      const { service, emailService, logs } = candidateEmailHarness();
      const smtp = new EmailService({} as any, {} as any, { guard: () => false } as any);
      emailService.getResolvedSmtpConfig.mockResolvedValue({
        fromEmail: 'noreply@example.com', fromName: 'ERP4U', secure: false,
      });
      emailService.sendRequiredHtmlMail.mockImplementation(smtp.sendRequiredHtmlMail.bind(smtp));
      const preview = await service.previewCandidateEmail(12);
      await expect(service.sendCandidateEmail(12, preview.previewVersion, { id: 5 }))
        .rejects.toThrow('Chưa cấu hình SMTP gửi email.');
      expect(logs.map(log => log.details.status)).toEqual(['FAILED']);
    });

    it('uses COMPANY_NAME in candidate email subject, falls back to ERP4U when blank, and strips newlines', async () => {
      const branded = await candidateEmailHarness('https://tenant.example.com/', 'Công ty Demo 01')
        .service.previewCandidateEmail(12);
      expect(branded.subject).toBe('[Công ty Demo 01] Yêu cầu thực hiện bài đánh giá');

      const blank = await candidateEmailHarness('https://tenant.example.com/', '   ')
        .service.previewCandidateEmail(12);
      expect(blank.subject).toBe('[ERP4U] Yêu cầu thực hiện bài đánh giá');

      const unsafe = await candidateEmailHarness('https://tenant.example.com/', 'Công ty <b>Demo</b>\r\n01')
        .service.previewCandidateEmail(12);
      expect(unsafe.subject).toBe('[Công ty <b>Demo</b> 01] Yêu cầu thực hiện bài đánh giá');
      expect(unsafe.subject).not.toMatch(/[\r\n]/);
    });
  });

  describe('assessments', () => {
    it('createAssessment sets candidate ASSESSMENT_SENT without sending email', async () => {
      const { service, candidateRepo, assessmentRepo, emailService } = createHarness(false);
      candidateRepo.findOne.mockResolvedValueOnce({
        id: 12,
        name: 'Ứng viên Test 01',
        email: 'uv@example.com',
        portal_token: 'tok-12',
        job_post: { title: 'Kế toán' },
      });

      const res = await service.createAssessment(12, [{ question: 'Q1' }]);
      expect(candidateRepo.update).toHaveBeenCalledWith(12, {
        status: CandidateStatus.ASSESSMENT_SENT,
      });
      expect(assessmentRepo.save).toHaveBeenCalled();
      expect(emailService.sendRequiredHtmlMail).not.toHaveBeenCalled();
      expect(res.status).toBe(AssessmentStatus.PENDING);
    });

    it('submitAssessment validates token, pending status, question matching, and atomic update', async () => {
      const { service, candidateRepo, assessmentRepo } = createHarness(false);

      candidateRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.submitAssessment('bad-token', [])).rejects.toThrow(NotFoundException);

      candidateRepo.findOne.mockResolvedValue({ id: 5, portal_token: 'tok' });
      assessmentRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.submitAssessment('tok', [])).rejects.toThrow(NotFoundException);

      assessmentRepo.findOne.mockResolvedValueOnce({
        id: 1,
        status: AssessmentStatus.SUBMITTED,
      });
      await expect(service.submitAssessment('tok', [])).rejects.toThrow(ConflictException);

      assessmentRepo.findOne.mockResolvedValueOnce({
        id: 1,
        status: AssessmentStatus.PENDING,
        questions_json: [{ question: 'Q1' }],
      });
      await expect(
        service.submitAssessment('tok', [{ question: 'WRONG', answer_text: 'A1' }]),
      ).rejects.toThrow(BadRequestException);

      assessmentRepo.findOne.mockResolvedValue({
        id: 1,
        status: AssessmentStatus.PENDING,
        questions_json: [{ question: 'Q1' }],
      });
      assessmentRepo.update.mockResolvedValueOnce({ affected: 0 });
      await expect(
        service.submitAssessment('tok', [{ question: 'Q1', answer_text: 'A1' }]),
      ).rejects.toThrow(ConflictException);

      assessmentRepo.update.mockResolvedValueOnce({ affected: 1 });
      await expect(
        service.submitAssessment('tok', [{ question: 'Q1', answer_text: 'A1' }]),
      ).resolves.toEqual({ success: true, status: AssessmentStatus.SUBMITTED });
    });

    it('evaluateAssessment checks missing/pending and saves AI feedback when available', async () => {
      const { service, assessmentRepo, aiService } = createHarness(true);

      assessmentRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.evaluateAssessment(1)).rejects.toThrow(NotFoundException);

      assessmentRepo.findOne.mockResolvedValueOnce({ id: 1, status: AssessmentStatus.PENDING });
      await expect(service.evaluateAssessment(1)).rejects.toThrow(ConflictException);

      assessmentRepo.findOne.mockResolvedValueOnce({
        id: 1,
        status: AssessmentStatus.SUBMITTED,
        questions_json: [{ question: 'Q1' }],
        answers_json: [{ question: 'Q1', answer_text: 'Ans' }],
        candidate: { job_post: { title: 'Dev', description: 'Code' } },
      });
      const evaluated = await service.evaluateAssessment(1);
      expect(aiService.evaluateAssessment).toHaveBeenCalled();
      expect(assessmentRepo.update).toHaveBeenCalledWith(1, {
        ai_feedback: { score: 8, recommendation: 'HIRE' },
      });
      expect(evaluated.ai_feedback).toEqual({ score: 8, recommendation: 'HIRE' });
    });

    it('confirmAssessment rejects out-of-range scores and non-latest assessments', async () => {
      const { service, assessmentRepo } = createHarness(false);

      await expect(service.confirmAssessment(1, -1)).rejects.toThrow(BadRequestException);
      await expect(service.confirmAssessment(1, 11)).rejects.toThrow(BadRequestException);
      await expect(service.confirmAssessment(1, Number.NaN)).rejects.toThrow(BadRequestException);

      assessmentRepo.manager.transaction.mockImplementation(async (cb: any) => {
        const assessments = {
          findOneBy: jest.fn().mockResolvedValue({ id: 1, candidate_id: 20 }),
          findOne: jest.fn().mockResolvedValue({ id: 2, candidate_id: 20 }),
        };
        const candidates = { update: jest.fn() };
        return cb({
          getRepository: jest.fn((entity) =>
            entity.name === 'Assessment' ? assessments : candidates,
          ),
        });
      });

      await expect(service.confirmAssessment(1, 8)).rejects.toThrow(ConflictException);
    });

    it('generateAIQuestions throws NotFoundException when missing and returns [] without AI', async () => {
      const noAi = createHarness(false);
      noAi.candidateRepo.findOne.mockResolvedValueOnce(null);
      await expect(noAi.service.generateAIQuestions(99)).rejects.toThrow(NotFoundException);

      noAi.candidateRepo.findOne.mockResolvedValueOnce({ id: 1, name: 'Ứng viên Test 01' });
      await expect(noAi.service.generateAIQuestions(1)).resolves.toEqual([]);
    });
  });

  describe('interviews & approve/reject edge cases', () => {
    it('createInterview requires candidate_id and saves the interview without sending email', async () => {
      const { service, candidateRepo, interviewRepo, emailService } = createHarness(false);

      await expect(service.createInterview({})).rejects.toThrow(BadRequestException);

      candidateRepo.findOne.mockResolvedValueOnce({
        id: 7,
        name: 'Ứng viên Test 01',
        email: 'uv7@example.com',
        portal_token: 'tok-7',
      });
      await service.createInterview({ candidate_id: 7, location: 'Zoom' });
      expect(candidateRepo.update).toHaveBeenCalledWith(7, {
        status: CandidateStatus.INTERVIEW_SCHEDULED,
      });
      expect(interviewRepo.save).toHaveBeenCalled();
      expect(emailService.sendRequiredHtmlMail).not.toHaveBeenCalled();

      await service.findInterviews(7);
      await service.updateInterview(1, { location: 'Room A' });
      await service.deleteInterview(1);
    });

    it('approveInterview and rejectAssessment throw NotFoundException when assessment/candidate missing', async () => {
      const { service, assessmentRepo } = createHarness(false);

      assessmentRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.approveInterview(1, { id: 1 })).rejects.toThrow(NotFoundException);

      assessmentRepo.findOne.mockResolvedValueOnce({ id: 1, candidate: null });
      await expect(service.rejectAssessment(1, { id: 1 })).rejects.toThrow(NotFoundException);
    });
  });

  describe('360 review questions, campaigns, and submissions', () => {
    it('supports review questions CRUD and campaign lifecycle with self + peer review generation', async () => {
      const {
        service,
        reviewQuestionRepo,
        reviewCampaignRepo,
        employeeReviewRepo,
      } = createHarness(false);

      await service.findAllReviewQuestions();
      await service.createReviewQuestion({ category: 'Kỹ năng', question_text: 'Q1' } as any);
      await service.updateReviewQuestion(1, { question_text: 'Q1 updated' } as any);
      await service.deleteReviewQuestion(1);

      reviewQuestionRepo.find.mockResolvedValue([
        { id: 1, category: 'Kỹ năng', question_text: 'Q1' },
        { id: 2, category: 'Kỹ năng', question_text: 'Q2' },
      ]);

      await service.createReviewCampaign({
        title: 'Q4 360 Test',
        status: CampaignStatus.ACTIVE,
        config_json: [{ category: 'Kỹ năng', count: 1 }],
        participant_ids: [10, 20, 30],
      } as any);

      // 3 participants * (1 self + 2 peers) = 9 reviews created
      expect(employeeReviewRepo.save).toHaveBeenCalledTimes(9);

      reviewCampaignRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.updateReviewCampaign(404, {})).rejects.toThrow(NotFoundException);

      reviewCampaignRepo.findOne
        .mockResolvedValueOnce({ id: 5, status: CampaignStatus.DRAFT })
        .mockResolvedValueOnce({
          id: 5,
          status: CampaignStatus.ACTIVE,
          config_json: [{ category: 'Kỹ năng', count: 1 }],
        });
      employeeReviewRepo.save.mockClear();
      await service.updateReviewCampaign(5, {
        status: CampaignStatus.ACTIVE,
        participant_ids: [10, 20],
      });
      // 2 participants * (1 self + 1 available peer) = 4 reviews
      expect(employeeReviewRepo.save).toHaveBeenCalledTimes(4);

      await service.deleteReviewCampaign(5);
      expect(employeeReviewRepo.delete).toHaveBeenCalledWith({ campaign_id: 5 });
      expect(reviewCampaignRepo.delete).toHaveBeenCalledWith(5);
    });

    it('findEmployeeReviews filters and submitEmployeeReview enforces status/campaign and AI fallback', async () => {
      const { service, employeeReviewRepo, aiService } = createHarness(true);

      await service.findEmployeeReviews(10, 5);
      expect(employeeReviewRepo.find).toHaveBeenCalledWith({
        where: { reviewer_id: 10, campaign_id: 5 },
        relations: ['campaign', 'reviewer', 'reviewee'],
        order: { created_at: 'DESC' },
      });

      employeeReviewRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.submitEmployeeReview(1, {})).rejects.toThrow(NotFoundException);

      employeeReviewRepo.findOne.mockResolvedValueOnce({
        id: 1,
        status: ReviewStatus.SUBMITTED,
        campaign: { status: CampaignStatus.ACTIVE },
      });
      await expect(service.submitEmployeeReview(1, {})).rejects.toThrow(ConflictException);

      employeeReviewRepo.findOne.mockResolvedValueOnce({
        id: 1,
        status: ReviewStatus.PENDING,
        reviewer_id: 10,
        reviewee_id: 10,
        reviewee: { full_name: 'Nhân viên Test 01' },
        campaign: { status: CampaignStatus.ACTIVE },
        questions_json: [],
      });
      aiService.evaluateAssessment.mockRejectedValueOnce(new Error('AI timeout'));

      const saved = await service.submitEmployeeReview(1, [{ q: 'Q1', a: 'Good' }]);
      expect(saved.status).toBe(ReviewStatus.SUBMITTED);
      expect(saved.ai_feedback).toBe('Đã ghi nhận kết quả đánh giá.');
    });
  });
});
