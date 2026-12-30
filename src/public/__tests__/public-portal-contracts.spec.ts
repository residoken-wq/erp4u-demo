jest.mock('../../customers/customer-email-lookup', () => ({
    findPortalCustomerId: jest.fn(async (_manager, email) => email === 'registered@example.com' ? 1 : null),
}));

﻿import { HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RATE_LIMIT_KEY } from '../../common/security/rate-limit/rate-limit.guard';
import { AssessmentStatus } from '../../hr/entities/assessment.entity';
import { JobPostStatus } from '../../hr/entities/job-post.entity';
import { HrService } from '../../hr/hr.service';
import { POStatus, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PurchasingController } from '../../purchasing/purchasing.controller';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { UploadService } from '../../upload/upload.service';
import { PublicController } from '../public.controller';
import { PortalController } from '../portal.controller';

describe('Public portal contracts', () => {
    it('validates the purchase action and applies an IP rate limit', () => {
        const supplierAction = jest.fn();
        const controller = new PurchasingController({ supplierAction } as any);
        expect(new Reflector().get(RATE_LIMIT_KEY, controller.portalAction)).toHaveProperty('prefix');
        expect(() => controller.portalAction('demo', { action: 'CONFIRM', photos: [] })).toThrow();
        expect(() => controller.portalAction('demo', {
            action: 'UPDATE_PROGRESS', items: [{ item_id: 1, completed_qty: '4' }],
        })).toThrow();
        controller.portalAction('demo', { action: 'CONFIRM', note: 'Accepted' });
        expect(supplierAction).toHaveBeenCalledWith('demo', { action: 'CONFIRM', note: 'Accepted' });
    });

    it('records supplier completion metadata without moving order to DELIVERED and rejects duplicate calls', async () => {
        const order: any = { id: 4, status: POStatus.ORDERED, outsourcing_delivery_info: null };
        const orders = {
            findOne: jest.fn().mockImplementation(async () => order),
            update: jest.fn().mockImplementation(async (_where, patch) => {
                Object.assign(order, patch);
                return { affected: 1 };
            }),
        };
        const manager = { getRepository: (entity: any) => entity === PurchaseOrder ? orders : { findBy: async () => [] } };
        const repository = { findOne: orders.findOne, manager: { transaction: (work: any) => work(manager) } };
        const service = new PurchasingService(repository as any, null, null, null, null, null, null, null);

        const res = await service.supplierAction('demo', { action: 'MARK_COMPLETED' });
        expect(res.status).toBe(POStatus.ORDERED);
        expect(res.outsourcing_delivery_info?.completed_at).toBeTruthy();
        expect(orders.update).toHaveBeenCalledWith({ id: 4, status: POStatus.ORDERED }, expect.objectContaining({
            status: POStatus.ORDERED,
            outsourcing_delivery_info: expect.objectContaining({ completed_at: expect.any(String) }),
        }));
        await expect(service.supplierAction('demo', { action: 'MARK_COMPLETED' })).rejects.toMatchObject({
            status: HttpStatus.BAD_REQUEST,
        });
        expect(orders.update).toHaveBeenCalledTimes(1);
    });

    it('returns the job and candidate fields used by the public pages', async () => {
        const job = {
            id: 1, title: 'Demo role', slug: 'demo', job_type: 'FULL_TIME',
            status: JobPostStatus.PUBLISHED, show_on_website: true, assessment_template: [],
        };
        const candidate = { id: 2, status: 'INTERVIEW_SCHEDULED', phone: '0900000001', applied_at: '2026-01-01', name: 'Demo candidate', email: 'demo@example.com', job_post: job, portal_token: 'demo' };
        const controller = new PublicController(null, null, null, {
            findAllJobs: async () => [job, { ...job, status: JobPostStatus.DRAFT }],
            findJobBySlug: async () => job,
            getCandidateByToken: async () => candidate,
            getAssessmentByCandidate: async () => ({ candidate_id: 2, status: AssessmentStatus.PENDING, questions_json: [{ question: 'Why?', intent: 'demo' }] }),
            findInterviews: async () => [2, 9, 2, 2, 2].map((candidate_id, index) => ({
                id: index + 3, candidate_id, location: 'Online', scheduled_at: '2027-01-10',
                result_status: ['PENDING', 'PENDING', 'CANCELED', 'PASS', 'FAIL'][index],
                meeting_link: 'https://example.com/demo', hr_interviewer: 'demo@example.com',
                interviewer_phone: '0900000001', notes: 'demo', candidate,
            })),
        } as any, undefined, null);
        const jobs = await controller.getPublicJobs();
        expect(jobs).toHaveLength(1);
        expect(jobs[0]).toMatchObject({ id: 1, title: 'Demo role', slug: 'demo' });
        expect(jobs[0]).not.toHaveProperty('assessment_template');
        expect(await controller.getJobBySlug('demo')).toEqual(jobs[0]);
        const portal = await controller.getCandidatePortal('demo');
        expect(portal.candidate.job_post).toEqual({ title: 'Demo role', job_type: 'FULL_TIME' });
        expect(portal.candidate).not.toHaveProperty('portal_token');
        expect(portal.assessment.questions_json).toEqual([{ question: 'Why?' }]);
        expect(portal).not.toHaveProperty('job_post');
        expect(portal.candidate).toMatchObject({
            name: candidate.name, phone: candidate.phone, email: candidate.email,
            status: candidate.status, applied_at: candidate.applied_at,
        });
        expect(portal.interviews.map(row => row.id)).toEqual([3, 5, 6, 7]);
        expect(portal.interviews[0]).toEqual({
            id: 3, location: 'Online', scheduled_at: '2027-01-10', result_status: 'PENDING',
            meeting_link: 'https://example.com/demo',
        });
        for (const row of portal.interviews) expect(row).toHaveProperty('meeting_link', 'https://example.com/demo');
        for (const key of ['hr_interviewer', 'interviewer_phone', 'notes', 'candidate_id', 'portal_token', 'intent']) {
            expect(JSON.stringify(portal)).not.toContain(JSON.stringify(key));
        }
        candidate.status = 'REJECTED';
        const closed = await controller.getCandidatePortal('demo');
        expect(closed.interviews.every(row => row.meeting_link === 'https://example.com/demo')).toBe(true);
    });

    it('accepts bounded assessment answers with the expected fields', async () => {
        const submitAssessment = jest.fn();
        const controller = new PublicController(null, null, null, { submitAssessment } as any, undefined, null);
        await expect(controller.submitPortalAssessment('demo', { answers: [{ question: 'Why?', answer_text: 123 }] } as any))
            .rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
        await expect(controller.submitPortalAssessment('demo', { answers: [{ question: 'Why?', answer_text: 'Demo', extra: true }] } as any))
            .resolves.toEqual({ success: true });
        expect(submitAssessment).toHaveBeenCalledTimes(1);
        expect(submitAssessment).toHaveBeenCalledWith('demo', [{ question: 'Why?', answer_text: 'Demo' }]);
    });

    it('records the pending assessment submission without calling AI', async () => {
        const update = jest.fn().mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 0 });
        const service = Object.assign(Object.create(HrService.prototype), { assessmentRepo: { update } }) as HrService;
        jest.spyOn(service, 'getCandidateByToken').mockResolvedValue({ id: 2 } as any);
        jest.spyOn(service, 'getAssessmentByCandidate').mockResolvedValue({
            id: 3, status: AssessmentStatus.PENDING, questions_json: [{ question: 'Why?' }],
        } as any);
        const evaluate = jest.spyOn(service, 'evaluateAssessment').mockResolvedValue(undefined);
        const answers = [{ question: 'Why?', answer_text: 'Demo' }];
        await expect(service.submitAssessment('demo', answers)).resolves.toEqual({
            success: true, status: AssessmentStatus.SUBMITTED,
        });
        await expect(service.submitAssessment('demo', answers)).rejects.toMatchObject({ status: HttpStatus.CONFLICT });
        expect(update).toHaveBeenCalledWith({ id: 3, candidate_id: 2, status: AssessmentStatus.PENDING },
            expect.objectContaining({ status: AssessmentStatus.SUBMITTED, answers_json: answers }));
        expect(evaluate).not.toHaveBeenCalled();
    });

    it('sets the content type policy for all file variants', async () => {
        const pipe = jest.fn();
        const service = Object.assign(Object.create(UploadService.prototype), {
            fileStorage: { get: async () => ({ stream: { pipe } }) },
        }) as UploadService;
        for (const serve of [service.serveFile, service.serveB2BFile]) {
            const response = { set: jest.fn() };
            await serve.call(service, 'demo.png', response);
            expect(response.set).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
            expect(pipe).toHaveBeenCalledWith(response);
        }
    });

    it('returns a uniform response for OTP dispatch regardless of account existence', async () => {
        const emailService = { sendPortalOtp: jest.fn().mockResolvedValue(true) };
        const otpRepo = { create: jest.fn((dto) => dto), save: jest.fn() };
        const customerRepo = {
            findOne: jest.fn(async ({ where }) => where.id === 1 ? { id: 1, name: 'Demo Customer' } : null),
        };
        const contactRepo = { findOne: jest.fn(async () => null) };
        const rateLimitService = {
            normalizeIdentifier: (v: string) => v,
            getClientIp: () => '127.0.0.1',
            buildKey: (...args: string[]) => args.join(':'),
            consume: jest.fn(),
            getPortalOtpIpWindowMs: () => 60000,
            getPortalOtpIpMax: () => 20,
            getPortalOtpIdentifierWindowMs: () => 60000,
            getPortalOtpIdentifierMax: () => 5,
        };
        const controller = new PortalController(
            customerRepo as any, contactRepo as any, otpRepo as any,
            {} as any, {} as any, {} as any, emailService as any, {} as any, rateLimitService as any,
        );

        const registeredResult = await controller.requestOtp({ email: 'registered@example.com' }, {} as any);
        const unregisteredResult = await controller.requestOtp({ email: 'unknown@example.com' }, {} as any);

        expect(registeredResult).toEqual({ success: true, message: 'Mã OTP đã được gửi đến email của bạn' });
        expect(unregisteredResult).toEqual(registeredResult);
        expect(emailService.sendPortalOtp).toHaveBeenCalledTimes(1);
        expect(otpRepo.save).toHaveBeenCalledTimes(1);
    });

    it('consumes the active OTP code only once upon verification', async () => {
        const update = jest.fn().mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 0 });
        const otpRepo = {
            findOne: jest.fn().mockResolvedValue({ id: 10, otp_code: '123456', customer_id: 1, is_used: false }),
            update,
        };
        const customerRepo = {
            findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Demo Customer', email: 'registered@example.com' }),
        };
        const sessionRepo = {
            create: jest.fn((dto) => dto),
            save: jest.fn(async (s) => s),
        };
        Object.assign(customerRepo, {
            manager: { transaction: (run) => run({
                getRepository: (entity) => ({
                    Customer: customerRepo, CustomerContact: { find: async () => [] }, PortalSession: sessionRepo,
                })[entity.name],
            }) },
        });
        const rateLimitService = {
            buildKey: (...args: string[]) => args.join(':'),
            getPortalOtpVerifyMax: () => 5,
            recordFailure: jest.fn(),
        };
        const controller = new PortalController(
            customerRepo as any, {} as any, otpRepo as any,
            sessionRepo as any, {} as any, {} as any, {} as any, {} as any, rateLimitService as any,
        );

        const first = await controller.verifyOtp({ email: 'registered@example.com', otp_code: '123456' });
        expect(first.success).toBe(true);
        expect(update).toHaveBeenCalledWith(
            expect.objectContaining({ id: 10, is_used: false }),
            { is_used: true },
        );

        await expect(controller.verifyOtp({ email: 'registered@example.com', otp_code: '123456' }))
            .rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });
        expect(update).toHaveBeenCalledTimes(2);
    });
});
