import { ConflictException } from '@nestjs/common';
import { HrService } from '../hr.service';
import { Assessment, AssessmentStatus } from '../entities/assessment.entity';
import { Candidate, CandidateStatus } from '../entities/candidate.entity';
import { ReviewStatus } from '../entities/employee-review.entity';
import { InterviewStatus } from '../entities/interview.entity';

describe('Recruitment Assessment AI Evaluation & HR Manual Decision (Task P3a)', () => {
    let service: HrService;

    // Mock repositories
    let mockCandidateRepo: any;
    let mockAssessmentRepo: any;
    let mockInterviewRepo: any;
    let mockActivityLogRepo: any;
    let mockAiService: any;
    let mockEmailService: any;
    let mockConfigService: any;

    beforeEach(() => {
        mockCandidateRepo = {
            findOne: jest.fn(),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            save: jest.fn(),
            create: jest.fn(data => data),
        };

        mockAssessmentRepo = {
            findOne: jest.fn(),
            save: jest.fn(data => Promise.resolve(data)),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            create: jest.fn(data => data),
        };

        mockInterviewRepo = {
            create: jest.fn(data => ({ id: 101, ...data })),
            save: jest.fn(data => Promise.resolve({ id: 101, ...data })),
            find: jest.fn(),
        };

        mockActivityLogRepo = {
            create: jest.fn(data => data),
            save: jest.fn(data => Promise.resolve({ id: 1, ...data })),
        };

        mockAiService = {
            evaluateAssessment: jest.fn(),
            generateRecruitmentQuestions: jest.fn(),
            parseJDCompetencies: jest.fn(),
        };

        mockEmailService = {
            sendMail: jest.fn().mockResolvedValue(true),
        };

        mockConfigService = {
            get: jest.fn((key: string) => {
                if (key === 'PUBLIC_APP_URL') return 'http://localhost:5173';
                return null;
            }),
        };

        // Construct HrService with mocks
        service = new HrService(
            {} as any, // employeeRepo
            {} as any, // attendanceRepo
            {} as any, // leaveRepo
            {} as any, // entitlementRepo
            {} as any, // assetRepo
            {} as any, // payslipRepo
            {} as any, // trainingRepo
            {} as any, // shiftRepo
            {} as any, // jobPostRepo
            mockCandidateRepo,
            mockAssessmentRepo,
            mockInterviewRepo,
            {} as any, // reviewQuestionRepo
            {} as any, // reviewCampaignRepo
            {} as any, // employeeReviewRepo
            mockActivityLogRepo,
            mockConfigService,
            mockAiService,
            mockEmailService
        );
    });

    it.each([9, 2])('stores AI score %s only as feedback', async score => {
        const assessment = {
            id: 1,
            candidate_id: 10,
            status: AssessmentStatus.SUBMITTED,
            candidate: { status: CandidateStatus.ASSESSMENT_SENT, overall_score: null, job_post: { title: 'Demo' } },
        };
        const feedback = { score, recommendation: score === 9 ? 'HIRE' : 'REJECT' };
        mockAssessmentRepo.findOne.mockResolvedValue(assessment);
        mockAiService.evaluateAssessment.mockResolvedValue(feedback);

        const result = await service.evaluateAssessment(1);

        expect(result.status).toBe(AssessmentStatus.SUBMITTED);
        expect(result.ai_feedback).toEqual(feedback);
        expect(result.candidate).toMatchObject({ status: CandidateStatus.ASSESSMENT_SENT, overall_score: null });
        expect(mockAssessmentRepo.update).toHaveBeenCalledWith(1, { ai_feedback: feedback });
        expect(mockAssessmentRepo.save).not.toHaveBeenCalled();
        expect(mockCandidateRepo.update).not.toHaveBeenCalled();
        expect(mockInterviewRepo.create).not.toHaveBeenCalled();
        expect(mockEmailService.sendMail).not.toHaveBeenCalled();
    });

    it('lets HR confirm a manually entered score with both status changes in one transaction', async () => {
        const assessment = { id: 1, candidate_id: 10, status: AssessmentStatus.SUBMITTED, ai_feedback: { score: 9 } };
        const confirmed = { ...assessment, status: AssessmentStatus.EVALUATED, candidate: { status: CandidateStatus.ASSESSED, overall_score: 0 } };
        mockAssessmentRepo.findOneBy = jest.fn().mockResolvedValue(assessment);
        mockAssessmentRepo.findOne.mockResolvedValueOnce(assessment).mockResolvedValueOnce(confirmed);
        const transaction = jest.fn(callback => callback({
            getRepository: (entity: typeof Assessment | typeof Candidate) => entity === Assessment ? mockAssessmentRepo : mockCandidateRepo,
        }));
        mockAssessmentRepo.manager = { transaction };

        await expect(service.confirmAssessment(1, 0)).resolves.toEqual(confirmed);
        expect(transaction).toHaveBeenCalledTimes(1);
        expect(mockAssessmentRepo.update).toHaveBeenCalledWith(
            { id: 1, status: AssessmentStatus.SUBMITTED }, { status: AssessmentStatus.EVALUATED },
        );
        expect(mockCandidateRepo.update).toHaveBeenCalledWith(
            { id: 10, status: CandidateStatus.ASSESSMENT_SENT }, { overall_score: 0, status: CandidateStatus.ASSESSED },
        );
        expect(mockAiService.evaluateAssessment).not.toHaveBeenCalled();
    });

    it('keeps manual evaluation available without the AI package', async () => {
        Object.assign(service, { aiService: undefined });
        const assessment = { id: 1, status: AssessmentStatus.SUBMITTED };
        mockAssessmentRepo.findOne.mockResolvedValue(assessment);
        mockCandidateRepo.findOne.mockResolvedValue({ id: 10 });

        await expect(service.evaluateAssessment(1)).resolves.toEqual(assessment);
        await expect(service.generateAIQuestions(10)).resolves.toEqual([]);
        expect(mockAssessmentRepo.update).not.toHaveBeenCalled();
        expect(mockCandidateRepo.update).not.toHaveBeenCalled();
    });

    it('provides known candidate fields to the CV masking extension', async () => {
        mockCandidateRepo.findOne.mockResolvedValue({
            name: 'Candidate Demo 01', phone: '0900000001', email: 'candidate@example.com',
            cv_url: '/uploads/demo.pdf', job_post: { description: 'Demo JD' },
            extra_info: { address: 'Demo Street 01', cccd: '000000000001', date_of_birth: '2000-01-01' },
        });

        await service.generateAIQuestions(10);

        expect(mockAiService.generateRecruitmentQuestions).toHaveBeenCalledWith('Demo JD', '/uploads/demo.pdf', {
            name: 'Candidate Demo 01', phone: '0900000001', email: 'candidate@example.com',
            address: 'Demo Street 01', cccd: '000000000001', dateOfBirth: '2000-01-01',
        });
    });

    it('uses 360 AI output only for optional feedback on a user submission', async () => {
        const review = {
            id: 1, reviewer_id: 2, reviewee_id: 3,
            reviewee: { full_name: 'Employee Demo 01' }, status: ReviewStatus.PENDING,
            campaign: { status: 'ACTIVE' },
        };
        const save = jest.fn(async data => data);
        Object.assign(service, { employeeReviewRepo: { findOne: jest.fn().mockResolvedValue(review), save } });
        mockAiService.evaluateAssessment.mockResolvedValue({
            feedback_markdown: 'Gợi ý mẫu', status: 'EVALUATED', score: 9,
        });
        const answers = [{ question: 'Demo question', answer: 'Demo answer' }];

        await service.submitEmployeeReview(1, answers);

        expect(save).toHaveBeenCalledWith({
            ...review, answers_json: answers, status: ReviewStatus.SUBMITTED,
            submitted_at: expect.any(Date), ai_feedback: 'Gợi ý mẫu',
        });
        expect(save.mock.calls[0][0]).not.toHaveProperty('score');
    });

    describe('HR Manual Decision: approveInterview', () => {
        it('should create interview, set candidate status to INTERVIEW_SCHEDULED, send invitation email, and record ActivityLog', async () => {
            const mockAssessment: Partial<Assessment> = {
                id: 1,
                candidate_id: 10,
                ai_feedback: { score: 9 },
                candidate: {
                    id: 10,
                    name: 'Ứng viên Test 01',
                    email: 'candidate1@example.com',
                    portal_token: 'uuid-candidate-01',
                    overall_score: 9,
                    status: CandidateStatus.ASSESSED,
                } as any,
            };

            mockAssessmentRepo.findOne.mockResolvedValue(mockAssessment);

            const user = { id: 5, username: 'hr01', full_name: 'Nhân Sự HR 01' };
            const scheduleDate = new Date('2026-12-01T14:00:00Z');

            const result = await service.approveInterview(1, user, {
                scheduled_at: scheduleDate,
                location: 'Văn phòng HN',
                meeting_link: 'https://meet.google.com/xyz',
                hr_interviewer: 'Trưởng phòng HR',
            });

            expect(result.success).toBe(true);
            expect(result.interview).toBeDefined();

            // 1. Interview created and saved with correct info
            expect(mockInterviewRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    candidate_id: 10,
                    location: 'Văn phòng HN',
                    meeting_link: 'https://meet.google.com/xyz',
                    hr_interviewer: 'Trưởng phòng HR',
                    result_status: InterviewStatus.PENDING,
                })
            );
            expect(mockInterviewRepo.save).toHaveBeenCalled();

            // 2. Candidate status updated to INTERVIEW_SCHEDULED
            expect(mockCandidateRepo.update).toHaveBeenCalledWith(10, {
                status: CandidateStatus.INTERVIEW_SCHEDULED,
            });

            // 3. Email sent with portal link using PUBLIC_APP_URL
            expect(mockEmailService.sendMail).toHaveBeenCalledWith(
                'candidate1@example.com',
                expect.stringContaining('Vượt qua bài test - Thư mời phỏng vấn'),
                expect.stringContaining('http://localhost:5173/portal/recruitment/uuid-candidate-01')
            );

            // 4. ActivityLog saved
            expect(mockActivityLogRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    user_id: 5,
                    username: 'hr01',
                    action: 'APPROVE_INTERVIEW',
                    module: 'HR',
                    entity_id: '1',
                })
            );
            expect(mockActivityLogRepo.save).toHaveBeenCalled();
        });

        it('should throw ConflictException if candidate status is not ASSESSED', async () => {
            const mockAssessment: Partial<Assessment> = {
                id: 1,
                candidate_id: 10,
                candidate: {
                    id: 10,
                    status: CandidateStatus.INTERVIEW_SCHEDULED,
                } as any,
            };
            mockAssessmentRepo.findOne.mockResolvedValue(mockAssessment);

            const user = { id: 5, username: 'hr01', full_name: 'Nhân Sự HR 01' };
            await expect(
                service.approveInterview(1, user, { scheduled_at: new Date() })
            ).rejects.toThrow(ConflictException);
        });
    });

    describe('HR Manual Decision: rejectAssessment', () => {
        it('should update candidate status to REJECTED, send feedback email, and record ActivityLog', async () => {
            const mockAssessment: Partial<Assessment> = {
                id: 2,
                candidate_id: 20,
                ai_feedback: {
                    score: 2,
                    pros: ['Nhiệt tình'],
                    cons: ['Chưa đủ kinh nghiệm'],
                    recommendation: 'REJECT',
                },
                candidate: {
                    id: 20,
                    name: 'Ứng viên Test 02',
                    email: 'candidate2@example.com',
                    portal_token: 'uuid-candidate-02',
                    overall_score: 2,
                    status: CandidateStatus.ASSESSED,
                } as any,
            };

            mockAssessmentRepo.findOne.mockResolvedValue(mockAssessment);

            const user = { id: 5, username: 'hr01', full_name: 'Nhân Sự HR 01' };

            const result = await service.rejectAssessment(2, user, 'Không phù hợp yêu cầu');

            expect(result.success).toBe(true);
            expect(result.status).toBe(CandidateStatus.REJECTED);

            // 1. Candidate status updated to REJECTED
            expect(mockCandidateRepo.update).toHaveBeenCalledWith(20, {
                status: CandidateStatus.REJECTED,
            });

            // 2. Email sent with rejection feedback
            expect(mockEmailService.sendMail).toHaveBeenCalledWith(
                'candidate2@example.com',
                expect.stringContaining('Phản hồi kết quả bài đánh giá'),
                expect.stringContaining('chưa đạt yêu cầu cho vị trí này')
            );

            // 3. ActivityLog saved
            expect(mockActivityLogRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    user_id: 5,
                    username: 'hr01',
                    action: 'REJECT_CANDIDATE',
                    module: 'HR',
                    entity_id: '2',
                })
            );
            expect(mockActivityLogRepo.save).toHaveBeenCalled();
        });

        it('should throw ConflictException if candidate status is not ASSESSED', async () => {
            const mockAssessment: Partial<Assessment> = {
                id: 2,
                candidate_id: 20,
                candidate: {
                    id: 20,
                    status: CandidateStatus.REJECTED,
                } as any,
            };
            mockAssessmentRepo.findOne.mockResolvedValue(mockAssessment);

            const user = { id: 5, username: 'hr01', full_name: 'Nhân Sự HR 01' };
            await expect(
                service.rejectAssessment(2, user, 'Lý do từ chối')
            ).rejects.toThrow(ConflictException);
        });
    });
});
