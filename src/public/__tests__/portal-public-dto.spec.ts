import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { PublicController } from '../public.controller';
import { PortalController } from '../portal.controller';
import {
    PortalAssessmentSubmitDto, PortalQuoteCommentDto, PortalRequestOtpDto, PortalVerifyOtpDto,
    RecruitmentApplyDto, portalLenientPipe,
} from '../portal-write.dto';
import { PortalWriteRequest } from '../entities/portal-write-request.entity';

const meta = (type: any) => ({ type: 'body' as const, metatype: type, data: '' });
const run = (type: any, value: unknown) => portalLenientPipe.transform(value, meta(type));

function makeTransactionHost() {
    const records = new Map<string, PortalWriteRequest>();
    const requests = {
        findOneBy: jest.fn(async ({ key_hash }) => records.get(key_hash) ?? null),
        insert: jest.fn(async (row: PortalWriteRequest) => { records.set(row.key_hash, row); }),
    };
    const manager = {
        connection: { options: { type: 'sqlite' } },
        getRepository: () => requests,
    } as unknown as EntityManager;
    const host = { transaction: (callback: (tx: EntityManager) => Promise<unknown>) => callback(manager) };
    return { host: host as EntityManager, manager, requests, records };
}

describe('DTO route công khai/portal', () => {
    it('tuyển dụng: nhận số hoặc chuỗi số, loại trường lạ, từ chối sai kiểu bằng tiếng Việt', async () => {
        const ok: any = await run(RecruitmentApplyDto, {
            name: 'Ứng viên Demo 01', email: 'demo@example.com', job_post_id: '7', phone: '0900000001',
            cv_url: 'https://example.com/cv.pdf', extra_info: { a: 1 }, status: 'HIRED', id: 9,
        });
        expect(ok.job_post_id).toBe(7);
        expect(ok).not.toHaveProperty('status');
        expect(ok).not.toHaveProperty('id');
        expect(ok.extra_info).toEqual({ a: 1 });
        await expect(run(RecruitmentApplyDto, { name: 'A', email: 'sai', job_post_id: 1 }))
            .rejects.toThrow(/không hợp lệ.*email/);
        await expect(run(RecruitmentApplyDto, { name: 123, email: 'demo@example.com', job_post_id: 1 }))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(run(RecruitmentApplyDto, { name: 'A', email: 'demo@example.com' }))
            .rejects.toThrow(/job_post_id/);
    });

    it('bài đánh giá: loại trường lạ trong từng câu trả lời, từ chối sai kiểu', async () => {
        const ok: any = await run(PortalAssessmentSubmitDto, { answers: [{ question: 'Q', answer_text: 'A', extra: 1 }], x: 1 });
        expect(ok.answers).toHaveLength(1);
        expect(ok.answers[0]).not.toHaveProperty('extra');
        expect(ok).not.toHaveProperty('x');
        await expect(run(PortalAssessmentSubmitDto, { answers: [] })).rejects.toBeInstanceOf(BadRequestException);
        await expect(run(PortalAssessmentSubmitDto, { answers: [{ question: 'Q', answer_text: 5 }] }))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it('bình luận báo giá + OTP: hợp lệ, trường lạ bị loại, sai kiểu bị từ chối', async () => {
        const comment: any = await run(PortalQuoteCommentDto, { content: 'Xin chào', name: 'Khách hàng Demo 01', is_visible: false });
        expect(comment).toEqual({ content: 'Xin chào', name: 'Khách hàng Demo 01' });
        await expect(run(PortalQuoteCommentDto, { content: 42 })).rejects.toBeInstanceOf(BadRequestException);
        await expect(run(PortalQuoteCommentDto, {})).rejects.toBeInstanceOf(BadRequestException);
        expect(await run(PortalRequestOtpDto, { email: 'demo@example.com', role: 'admin' }))
            .toEqual({ email: 'demo@example.com' });
        await expect(run(PortalRequestOtpDto, { email: { $ne: '' } })).rejects.toBeInstanceOf(BadRequestException);
        expect(await run(PortalVerifyOtpDto, { email: 'demo@example.com', otp_code: '123456' }))
            .toEqual({ email: 'demo@example.com', otp_code: '123456' });
        await expect(run(PortalVerifyOtpDto, { email: 'demo@example.com', otp_code: 123456 }))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it('controller dùng DTO (không còn @Body any) cho các route OTP', () => {
        const types = (proto: any, name: string) => Reflect.getMetadata('design:paramtypes', proto, name);
        expect(types(PortalController.prototype, 'requestOtp')[0]).toBe(PortalRequestOtpDto);
        expect(types(PortalController.prototype, 'verifyOtp')[0]).toBe(PortalVerifyOtpDto);
        expect(types(PublicController.prototype, 'applyJob')[0]).toBe(RecruitmentApplyDto);
        expect(types(PublicController.prototype, 'submitPortalAssessment')[1]).toBe(PortalAssessmentSubmitDto);
        expect(types(PublicController.prototype, 'portalAddComment')[1]).toBe(PortalQuoteCommentDto);
    });
});

describe('Chống gửi lặp: nộp hồ sơ và bình luận báo giá công khai', () => {
    const application: any = { name: 'Ứng viên Demo 01', email: 'demo@example.com', job_post_id: 1 };

    it('apply: khoá mạnh — lần đầu trả token, phát lại KHÔNG trả token và không tạo ứng viên thứ hai', async () => {
        const { host, manager, records } = makeTransactionHost();
        let seq = 0;
        const createCandidate = jest.fn(async () => ({ portal_token: `token-${++seq}` }));
        const controller = new PublicController({ manager: host } as any, null, null, { createCandidate } as any, undefined, null);
        const strongKey = require('crypto').randomUUID();

        const first: any = await controller.applyJob(application, strongKey);
        expect(first).toEqual({ success: true, message: 'Application submitted', token: 'token-1' });
        const retry: any = await controller.applyJob({ ...application }, strongKey);
        expect(retry).toEqual({ success: true, message: 'Application submitted', token: null, duplicate: true });
        expect(createCandidate).toHaveBeenCalledTimes(1);
        expect(createCandidate).toHaveBeenCalledWith(expect.any(Object), manager);
        expect(JSON.stringify([...records.values()])).not.toContain('token-1');

        await expect(controller.applyJob({ ...application, name: 'Ứng viên Demo 02' }, strongKey))
            .rejects.toMatchObject({ status: 409 });
        // khoá qua body client_request_id cũng theo cùng quy tắc
        const bodyKey = require('crypto').randomUUID();
        await controller.applyJob({ ...application, client_request_id: bodyKey } as any);
        const bodyRetry: any = await controller.applyJob({ ...application, client_request_id: bodyKey } as any);
        expect(bodyRetry.token).toBeNull();
        expect(createCandidate).toHaveBeenCalledTimes(2);
    });

    it('apply: khoá yếu/đoán được (vd. "1", "demo-key-1") bị bỏ qua idempotency; không khoá giữ hành vi cũ', async () => {
        const { host } = makeTransactionHost();
        let seq = 0;
        const createCandidate = jest.fn(async () => ({ portal_token: `token-${++seq}` }));
        const controller = new PublicController({ manager: host } as any, null, null, { createCandidate } as any, undefined, null);

        const a: any = await controller.applyJob(application, '1');
        const b: any = await controller.applyJob(application, '1');
        await controller.applyJob({ ...application, client_request_id: 'demo-key-1' } as any);
        await controller.applyJob(application);
        expect(createCandidate).toHaveBeenCalledTimes(4);
        expect(a.token).toBe('token-1');
        expect(b.token).toBe('token-2');
        expect(b.duplicate).toBeUndefined();
    });

    it('apply: khoá dài nhưng không phải UUID (vd. 20 chữ a) bị bỏ qua idempotency', async () => {
        const { host } = makeTransactionHost();
        let seq = 0;
        const createCandidate = jest.fn(async () => ({ portal_token: `token-${++seq}` }));
        const controller = new PublicController({ manager: host } as any, null, null, { createCandidate } as any, undefined, null);
        const weak = 'a'.repeat(24);
        await controller.applyJob(application, weak);
        const again: any = await controller.applyJob(application, weak);
        expect(createCandidate).toHaveBeenCalledTimes(2);
        expect(again.duplicate).toBeUndefined();
    });

    it('phát lại bản lưu dạng cũ: bỏ token của apply và bỏ order/customer của bình luận', async () => {
        const { host, records } = makeTransactionHost();
        const createCandidate = jest.fn(async () => ({ portal_token: 'token-new' }));
        const portalAddComment = jest.fn(async () => ({ id: 2 }));
        const controller = new PublicController({ manager: host } as any, { portalAddComment } as any, null, { createCandidate } as any, undefined, null);
        // Ghi bản lưu dạng cũ bằng cách chạy lần đầu rồi thay response trong bản ghi.
        const key = require('crypto').randomUUID();
        await controller.applyJob(application, key);
        const body: any = { content: 'Demo', name: 'Khách hàng Demo 01' };
        await controller.portalAddComment('uuid-legacy', body, key);
        expect(records.size).toBe(2);
        for (const row of records.values()) {
            row.response = (row.response as any).message
                ? { success: true, message: 'Application submitted', token: 'legacy-token' }
                : { id: 1, content: 'Demo', sender_type: 'CUSTOMER', order: { customer: { email: 'khach@example.com' } } };
        }
        const apply: any = await controller.applyJob(application, key);
        expect(apply.token).toBeNull();
        expect(apply.duplicate).toBe(true);
        const comment: any = await controller.portalAddComment('uuid-legacy', body, key);
        expect(comment).not.toHaveProperty('order');
        expect(comment.id).toBe(1);
        expect(createCandidate).toHaveBeenCalledTimes(1);
        expect(portalAddComment).toHaveBeenCalledTimes(1);
    });

    it('bình luận: cùng khoá chỉ ghi một bình luận; không khoá thì mỗi lần một bình luận', async () => {
        const { host, manager } = makeTransactionHost();
        let seq = 0;
        const portalAddComment = jest.fn(async () => ({ id: ++seq, content: 'Demo', sender_type: 'CUSTOMER', sender_name: 'Khách hàng Demo 01', created_at: new Date(0) }));
        const controller = new PublicController({ manager: host } as any, { portalAddComment } as any, null, null, undefined, null);
        const body: any = { content: 'Demo', name: 'Khách hàng Demo 01' };

        const first = await controller.portalAddComment('UUID-DEMO', body, 'demo-key-2-0123456789abcdef');
        await expect(controller.portalAddComment('uuid-demo', { ...body }, 'demo-key-2-0123456789abcdef')).resolves.toEqual(first);
        expect(portalAddComment).toHaveBeenCalledTimes(1);
        expect(portalAddComment).toHaveBeenCalledWith('UUID-DEMO', body, manager);

        await controller.portalAddComment('uuid-demo', body);
        await controller.portalAddComment('uuid-demo', body);
        expect(portalAddComment).toHaveBeenCalledTimes(3);
        expect(portalAddComment).toHaveBeenLastCalledWith('uuid-demo', body, undefined);
    });
});
