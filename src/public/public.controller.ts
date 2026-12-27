import { sanitizeCustomerComment } from '../common/security/html-sanitizer';
import { unsignedFileUrl } from '../common/storage/unsigned-file-url';
import { PrintTemplatesService } from '../print-templates/print-templates.service';
import { publicPrintOption } from '../common/print-template/public-option';
import { FilesService } from '../files/files.service';
import { filterPublicContractVariables, isContractPublishable } from '../sales/contract.helper';
import { Public } from '../auth/public.decorator';
import { AuthOnly } from '../auth/permissions.decorator';
import { Controller, Get, Post, Delete, Body, Param, Query, NotFoundException, ConflictException, HttpException, HttpStatus, Req, Res, Inject, Optional, Logger, UseGuards, Headers } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Response } from 'express';
import { isEmail } from 'class-validator';
import { getRequestClientIp } from '../common/utils/client-ip.util';
import { SystemConfig } from '../system/system-config.entity';
import { SalesService } from '../sales/sales.service';
import { SystemService } from '../system/system.service';
import { HrService } from '../hr/hr.service';
import { JobPost, JobPostStatus } from '../hr/entities/job-post.entity';
import { DESIGN_ORDER_HOOKS, DesignOrderHooks } from '../common/extension-points';
import { DemoModeService } from '../common/services/demo-mode.service';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { handleProxyImage } from '../common/security/proxy-image.util';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RateLimit, RateLimitGuard } from '../common/security/rate-limit';
import { toSafePortalPaymentDto } from '../finance/order-payment';
import { normalizeCustomerPhone } from '../customers/customer-phone-hash';
import { toSafePortalCustomerDto } from '../customers/customer-profile.dto';
import { stripCostFields } from '../auth/cost-visibility';
import { decryptRawPii } from '../common/encryption/encryption.transformer';
import {
    PortalAssessmentSubmitDto, PortalQuoteActionDto, PortalQuoteCommentDto, RecruitmentApplyDto,
    portalLenientPipe, portalWritePipe,
} from './portal-write.dto';
import { assertPortalDesignRespondable, portalDesignStatus, PORTAL_DESIGN_NOT_PENDING_MESSAGE, PORTAL_DESIGN_RESPONDABLE_STATUSES } from './portal-design-status';
import { runPortalWrite } from './portal-write-request';

// Khoá idempotency của route công khai phải là UUID do client sinh ngẫu nhiên (crypto.randomUUID()).
const STRONG_IDEMPOTENCY_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Chỉ các trường công khai của bình luận báo giá (dùng cả khi phát lại bản lưu cũ có order/customer).
const toPublicQuoteComment = (c: any) => ({
    id: c?.id,
    content: c?.content,
    sender_type: c?.sender_type,
    sender_name: c?.sender_name,
    comment_type: c?.comment_type,
    is_visible: c?.is_visible,
    created_at: c?.created_at,
});

function publicJob(job: JobPost) {
    const { id, slug, title, department, location, description, salary_range, job_type, expires_at } = job;
    return { id, slug, title, department, location, description, salary_range, job_type, expires_at };
}

const PORTAL_VERIFICATION_ERROR = 'Không xác thực được thông tin. Vui lòng kiểm tra lại số điện thoại hoặc email.';

type PortalContact = { id?: number; phone?: string | null; email?: string | null };
type PortalCustomer = PortalContact & { id?: number; contacts?: PortalContact[] };

function hasPortalContact(customer?: PortalCustomer | null): boolean {
    return !!customer && [customer, ...(customer.contacts ?? [])].some(contact =>
        decryptRawPii(contact.phone).trim() || decryptRawPii(contact.email).trim());
}

function matchesPortalContact(customer: PortalCustomer, input: string): boolean {
    const contacts = [customer, ...(customer.contacts ?? [])];
    if (input.includes('@')) {
        const normalizedInput = input.toLowerCase();
        return contacts.some(contact => decryptRawPii(contact.email).trim().toLowerCase() === normalizedInput);
    }
    const phone = normalizeCustomerPhone(input);
    return !!phone && /^\+?\d+$/.test(phone)
        && contacts.some(contact => normalizeCustomerPhone(decryptRawPii(contact.phone)) === phone);
}

@Controller('public')
export class PublicController {
    private readonly logger = new Logger(PublicController.name);

    constructor(
        @InjectRepository(SystemConfig)
        private readonly configRepo: Repository<SystemConfig>,
        private readonly salesService: SalesService,
        private readonly systemService: SystemService,
        private readonly hrService: HrService,
        @Optional() @Inject(DESIGN_ORDER_HOOKS)
        private readonly designsService: DesignOrderHooks | undefined,
        private readonly demoModeService: DemoModeService,
        @Optional() private readonly printTemplates?: PrintTemplatesService,
        @Optional() private readonly filesService?: FilesService,
    ) {
    }

    @Public()
    @Get('meta')
    async getMeta() {
        return {
            demo: this.demoModeService.isDemoMode(),
            version: '1.0.0',
        };
    }

    // ========================================
    // RECRUITMENT PUBLIC APIs
    // ========================================

    @Public()
    @RequiresPackage(PackageKey.HR)
    @Get('recruitment/jobs')
    async getPublicJobs() {
        // Return only published & show_on_website jobs
        const allJobs = await this.hrService.findAllJobs();
        return allJobs.filter(job => job.status === JobPostStatus.PUBLISHED && job.show_on_website).map(publicJob);
    }

    @Public()
    @RequiresPackage(PackageKey.HR)
    @Get('recruitment/jobs/:slug')
    async getJobBySlug(@Param('slug') slug: string) {
        const job = await this.hrService.findJobBySlug(slug);
        if (!job || job.status !== JobPostStatus.PUBLISHED || !job.show_on_website) {
            throw new HttpException('Job not found', HttpStatus.NOT_FOUND);
        }
        return publicJob(job);
    }

    @Public()
    @RequiresPackage(PackageKey.HR)
    @UseGuards(RateLimitGuard)
    @RateLimit({
        prefix: 'recruitment:ip',
        maxGetter: (s) => s.getRecruitmentIpMax(),
        windowMsGetter: (s) => s.getRecruitmentIpWindowMs(),
    })
    @Post('recruitment/apply')
    async applyJob(
        @Body(portalLenientPipe) data: RecruitmentApplyDto,
        @Headers('idempotency-key') requestKey?: string,
    ) {
        const { name, email, job_post_id, phone, cv_url, extra_info } = data ?? {} as Partial<RecruitmentApplyDto>;
        const jobId = typeof job_post_id === 'string' && /^\d+$/.test(job_post_id)
            ? Number(job_post_id)
            : job_post_id;
        if (!Number.isSafeInteger(jobId) || jobId <= 0 ||
            typeof name !== 'string' || !name.trim() || name.length > 250 ||
            typeof email !== 'string' || email.length > 254 || !isEmail(email) ||
            (phone != null && (typeof phone !== 'string' || phone.length > 64)) ||
            (cv_url != null && (typeof cv_url !== 'string' || cv_url.length > 4096)) ||
            (extra_info != null && JSON.stringify(extra_info).length > 16384)) {
            throw new HttpException('Invalid job application', HttpStatus.BAD_REQUEST);
        }
        // Chỉ áp idempotency khi khoá đủ entropy (UUID / chuỗi ngẫu nhiên dài); khoá đoán được → coi như không có khoá.
        const headerKey = requestKey?.trim();
        const bodyKey = (data as { client_request_id?: unknown })?.client_request_id;
        const candidateKey = headerKey || (bodyKey != null ? String(bodyKey).trim() : '');
        const strongKey = !!candidateKey && STRONG_IDEMPOTENCY_KEY.test(candidateKey);
        const { client_request_id: _ignored, ...dataNoKey } = (data ?? {}) as RecruitmentApplyDto & { client_request_id?: string };
        const writeBody: Omit<RecruitmentApplyDto, 'client_request_id'> & { client_request_id?: string } = strongKey ? { ...dataNoKey, client_request_id: candidateKey } : dataNoKey;
        // Gửi lại cùng khoá + cùng nội dung KHÔNG tạo ứng viên thứ hai và KHÔNG trả lại token portal.
        type ApplyResult = { success: boolean; message: string; token: string | null; duplicate?: boolean };
        return runPortalWrite<ApplyResult, { client_request_id?: string }>(this.configRepo?.manager, ['recruitment-apply'], writeBody, undefined, async manager => {
            const candidate = await this.hrService.createCandidate({
                name, email, job_post_id: jobId, phone, cv_url, extra_info,
            }, manager);

            return {
                success: true,
                message: 'Application submitted',
                token: candidate.portal_token as string | null,
            };
        }, response => ({ success: response.success, message: response.message, token: null, duplicate: true }));
    }

    @Public()
    @RequiresPackage(PackageKey.HR)
    @UseGuards(RateLimitGuard)
    @RateLimit({
        prefix: 'recruitment:ip',
        maxGetter: (s) => s.getRecruitmentIpMax(),
        windowMsGetter: (s) => s.getRecruitmentIpWindowMs(),
    })
    @Get('recruitment/portal/:token')
    async getCandidatePortal(@Param('token') token: string) {
        const candidate = await this.hrService.getCandidateByToken(token);
        if (!candidate) throw new HttpException('Invalid or expired application link', HttpStatus.NOT_FOUND);

        const assessment = await this.hrService.getAssessmentByCandidate(candidate.id);
        const interviews = await this.hrService.findInterviews(candidate.id);

        const job = candidate.job_post;
        const jobPost = job ? { title: job.title, job_type: job.job_type } : job;
        return {
            candidate: {
                name: candidate.name,
                email: candidate.email,
                phone: candidate.phone,
                status: candidate.status,
                applied_at: candidate.applied_at,
                job_post: jobPost,
            },
            assessment: assessment && assessment.candidate_id === candidate.id ? {
                status: assessment.status,
                questions_json: assessment.status === 'PENDING' && Array.isArray(assessment.questions_json)
                    ? assessment.questions_json.map(item => ({ question: typeof item?.question === 'string' ? item.question : '' }))
                    : [],
            } : null,
            interviews: interviews
                .filter(row => row.candidate_id === candidate.id)
                .map(({ id, scheduled_at, location, meeting_link, result_status }) => ({
                    id, scheduled_at, location, result_status,
                    // Chủ dự án 27/12: link họp luôn hiện cho ứng viên khi buổi phỏng vấn có link.
                    ...(meeting_link ? { meeting_link } : {}),
                })),
        };
    }

    @Public()
    @RequiresPackage(PackageKey.HR)
    @UseGuards(RateLimitGuard)
    @RateLimit({
        prefix: 'recruitment:ip',
        maxGetter: (s) => s.getRecruitmentIpMax(),
        windowMsGetter: (s) => s.getRecruitmentIpWindowMs(),
    })
    @Post('recruitment/portal/:token/submit-assessment')
    async submitPortalAssessment(@Param('token') token: string, @Body(portalLenientPipe) body: PortalAssessmentSubmitDto) {
        const answers = body?.answers as unknown;
        if (!Array.isArray(answers) || answers.length < 1 || answers.length > 100 ||
            answers.some(answer => !answer ||
                typeof answer.question !== 'string' || !answer.question.trim() || answer.question.length > 4000 ||
                typeof answer.answer_text !== 'string' || !answer.answer_text.trim() || answer.answer_text.length > 10000)) {
            throw new HttpException('Invalid assessment answers', HttpStatus.BAD_REQUEST);
        }
        await this.hrService.submitAssessment(token, answers.map(({ question, answer_text }) => ({ question, answer_text })));
        return { success: true };
    }

    // ========================================
    // PORTAL QUOTE APIs (Public - No JWT required)
    // Cho phép khách hàng truy cập báo giá qua UUID link
    // ========================================

    @Public()
    @RequiresPackage(PackageKey.SALES)
    @UseGuards(RateLimitGuard)
    @RateLimit({ prefix: 'quote:view:ip', maxGetter: () => 120, windowMsGetter: () => 60000 })
    @Get('portal/quote/:uuid')
    async getPortalQuote(@Param('uuid') uuid: string, @Req() req: any) {
        let quote: any;
        try {
            quote = await this.salesService.getQuoteByUuid(uuid);
        } catch (error) {
            if (!(error instanceof NotFoundException)) throw error;
        }

        let isDesignOrder = false;
        if (!quote) {
            quote = await this.designsService?.getDesignOrderByUuid(uuid);
            if (!quote) throw new NotFoundException();
            isDesignOrder = true;

            // Format design order to match quote structure roughly for portal
            quote.order_code = quote.code;
            quote.order_date = quote.created_at;
            delete quote.contact_phone;
            // `notes` là ghi chú nội bộ (designer/sales): không đưa ra portal (đã ngoài whitelist, xoá tường minh).
            delete quote.notes;
            delete quote.note;
            delete quote.sample_note;
            quote.customer = { name: quote.school_name };
            quote.customer_name = quote.school_name;
            quote.type = 'DESIGN_ORDER';
            quote.items = quote.items || [];
            if (quote.items.length === 0) {
                 quote.items = [{
                     sku: 'DESIGN-' + quote.code,
                     product: { name: quote.product_type },
                     product_name_real: quote.product_type,
                     unit_price: 0,
                     quantity: quote.quantity,
                     subtotal: 0,
                     image_url: quote.preview_images?.[0] || null
                 }];
            }
        }

        // --- SANITIZE ASSIGNED_TO FOR PORTAL ({ id, full_name, phone, email } only) ---
        if (isDesignOrder && !quote.assigned_to) {
            quote.assigned_to = quote.sales_order?.assigned_to || quote.designer;
        }

        if (quote.assigned_to?.id) {
            let phone: string | null = (quote.assigned_to as any).phone || null;
            let email: string | null = (quote.assigned_to as any).email || null;
            try {
                const employee = await this.hrService.findEmployeeByUserId(quote.assigned_to.id);
                if (employee) {
                    if (employee.phone) phone = employee.phone;
                    if (employee.user?.email) email = employee.user.email;
                }
            } catch (e) {
                // Ignore if HR module fails
            }
            quote.assigned_to = {
                id: quote.assigned_to.id,
                full_name: quote.assigned_to.full_name,
                phone: phone || null,
                email: email || null,
            };
        }

        // --- LOG VIEW PORTAL ---
        const ip = getRequestClientIp(req);
        const ua = req.headers['user-agent'] || '';
        let device = 'Desktop';
        if (/mobile/i.test(ua)) device = 'Mobile';
        if (/tablet/i.test(ua)) device = 'Tablet';

        let browser = 'Unknown';
        if (/chrome|crios|crmo/i.test(ua)) browser = 'Chrome';
        else if (/firefox|iceweasel|fxios/i.test(ua)) browser = 'Firefox';
        else if (/safari/i.test(ua)) browser = 'Safari';
        else if (/msie|trident/i.test(ua)) browser = 'IE';
        else if (/edg/i.test(ua)) browser = 'Edge';

        const newLog = { ip, device, browser, user_agent: ua, viewed_at: new Date() };
        const currentLogs = quote.portal_view_logs || [];
        const lastLog = currentLogs[currentLogs.length - 1];
        const isRecentDuplicate = lastLog && lastLog.ip === ip && (new Date().getTime() - new Date(lastLog.viewed_at).getTime() < 5 * 60 * 1000);

        if (!isDesignOrder && !isRecentDuplicate) {
            const updatedLogs = [...currentLogs, newLog].slice(-50); // Keep last 50 views
            await this.salesService.updateViewLogs(quote.id, updatedLogs);
        }

        const watermarkConfig = await this.configRepo.findOne({ where: { key: 'PORTAL_WATERMARK_IMAGE' } });
        const bannerConfig = await this.configRepo.findOne({ where: { key: 'PRINT_HEADER_BANNER' } });
        const stampConfig = await this.configRepo.findOne({ where: { key: 'COMPANY_STAMP_IMAGE' } });
        const colorConfig = await this.configRepo.findOne({ where: { key: 'PRINT_PRIMARY_COLOR' } });
        const footerConfig = await this.configRepo.findOne({ where: { key: 'PRINT_CUSTOM_NOTE_FOOTER' } });
        const printOptionsConfig = await this.configRepo.findOne({ where: { key: 'PORTAL_PRINT_OPTIONS' } });

        let printOptions = {};
        if (printOptionsConfig?.value) {
            try { printOptions = JSON.parse(printOptionsConfig.value); } catch (e) { }
        }

        const companyInfo = await this.systemService.getCompanyConfig();

        return {
            ...this.signPortalSamples(this.toPublicQuote(quote)),
            is_design_order: isDesignOrder,
            ...(!isDesignOrder && quote.status === 'QUOTATION'
                ? { has_verification_contact: hasPortalContact(quote.customer) } : {}),
            company_info: companyInfo,
            watermark_image: watermarkConfig?.value || '',
            print_header_banner: bannerConfig?.value || '',
            company_stamp_image: stampConfig?.value || '',
            print_primary_color: colorConfig?.value || '#0050b3',
            print_footer_note: footerConfig?.value || '',
            print_options: printOptions,
            print_defaults: this.printTemplates ? {
                document: publicPrintOption(await this.printTemplates.getDefault(quote.status === 'QUOTATION' ? 'QUOTATION' : 'SALES_INVOICE')),
                pos: publicPrintOption(await this.printTemplates.getDefault('POS_RECEIPT')),
            } : undefined,
        };
    }

    private toPublicQuote(quote: any) {
        if (!quote) return quote;
        const allowedKeys = [
            'id', 'uuid', 'order_code', 'version', 'customer_name',
            'vat_company_name', 'vat_tax_code', 'vat_address', 'vat_rate', 'vat_invoice_link', 'vat_email',
            'delivery_date', 'shipping_address', 'receiver_name', 'receiver_phone',
            'contact_name', 'contact_phone', 'shipping_carrier', 'tracking_code', 'shipping_fee',
            'note', 'discount_rate', 'discount_amount', 'deposit_percent', 'deposit_amount',
            'payment_note', 'paid_amount', 'payment_status', 'deposit_date',
            'sample_image_url', 'sample_note', 'is_production_sample_approved', 'approved_sample_images',
            'terms_content', 'require_invoice', 'vat_invoice_data',
            'contract_html', 'contract_status',
            'status', 'total_amount', 'order_date', 'updated_at', 'type',
        ] as const;
        const safeQuote: Record<string, any> = {};
        for (const key of allowedKeys) {
            if (quote[key] !== undefined) {
                safeQuote[key] = quote[key];
            }
        }
        if (typeof safeQuote.sample_image_url === 'string') {
            safeQuote.sample_image_url = unsignedFileUrl(safeQuote.sample_image_url);
        }
        if (Array.isArray(safeQuote.approved_sample_images)) {
            safeQuote.approved_sample_images = safeQuote.approved_sample_images
                .filter((url: unknown) => typeof url === 'string').map(unsignedFileUrl);
        }
        if (quote.contract_variables !== undefined) {
            safeQuote.contract_variables = filterPublicContractVariables(quote.contract_variables);
        }
        // Chỉ gửi nội dung hợp đồng khi portal được phép hiển thị (cùng điều kiện với PortalQuotePage):
        // bản nháp hoặc đã tắt "Cho khách xem" thì không trả contract_html / biến hợp đồng trong JSON.
        if (!isContractPublishable(quote)) {
            delete safeQuote.contract_html;
            if (safeQuote.contract_variables) safeQuote.contract_variables = { is_contract_visible: false };
        } else {
            if (typeof safeQuote.contract_html === 'string' && this.filesService) {
                safeQuote.contract_html = this.filesService.signPrivateUrlsInHtml(safeQuote.contract_html);
            }
            if (safeQuote.contract_variables && this.filesService) {
                safeQuote.contract_variables = this.signPrivateUrlsInValue(safeQuote.contract_variables);
            }
        }
        if (quote.assigned_to !== undefined) {
            safeQuote.assigned_to = quote.assigned_to
                ? {
                    id: quote.assigned_to.id,
                    full_name: quote.assigned_to.full_name,
                    phone: quote.assigned_to.phone ?? null,
                    email: quote.assigned_to.email ?? null,
                }
                : null;
        }
        if (quote.customer !== undefined) {
            safeQuote.customer = toSafePortalCustomerDto(quote.customer);
        }
        if (Array.isArray(quote.items)) {
            safeQuote.items = quote.items.map(({ internal_note, product, ...item }: any) => ({
                ...item,
                ...(item.finalized_design_file !== undefined
                    ? { finalized_design_file: this.signPortalSampleUrl(item.finalized_design_file, false) }
                    : {}),
                ...(product === undefined ? {} : {
                    product: product && {
                        name: product.name,
                        unit: product.unit,
                        image_url: product.image_url,
                        customer_description: product.customer_description,
                        product_type: product.product_type,
                    },
                }),
            }));
        }
        if (Array.isArray(quote.comments)) {
            safeQuote.comments = quote.comments
                .filter((c: any) => !c?.deleted_at && (c?.sender_type === 'CUSTOMER' || (c?.comment_type === 'CUSTOMER' && c?.is_visible)))
                .map(({ mentioned_user_ids, ...comment }: any) => ({
                    ...comment,
                    ...(typeof comment.content === 'string'
                        ? { content: this.portalCommentContent(comment.sender_type, comment.content) }
                        : {}),
                }));
        }
        if (Array.isArray(quote.deliveries)) {
            safeQuote.deliveries = quote.deliveries.map((d: any) => ({
                ...(d?.id !== undefined ? { id: d.id } : {}),
                ...(d?.code !== undefined ? { code: d.code } : {}),
                ...(d?.status !== undefined ? { status: d.status } : {}),
                ...(d?.delivery_date !== undefined ? { delivery_date: d.delivery_date } : {}),
                ...(d?.tracking_code !== undefined ? { tracking_code: d.tracking_code } : {}),
                ...(d?.shipping_carrier !== undefined ? { shipping_carrier: d.shipping_carrier } : {}),
                ...(d?.note !== undefined ? { note: d.note } : {}),
                ...(d?.items !== undefined ? { items: d.items } : {}),
            }));
        }
        if (Array.isArray(quote.payments)) {
            safeQuote.payments = quote.payments.map((p: any) => toSafePortalPaymentDto(p));
        }
        // Route public không có @CostVisible: tự lọc giá vốn/lợi nhuận (vd. items[].expected_cost_snapshot, deliveries[].items).
        return stripCostFields(safeQuote, { canViewCost: false, canViewPurchaseCost: false });
    }

    private async verifyPortalCustomerContact(
        customerId: number | null | undefined,
        verification: string | undefined,
        kind: 'sales' | 'design',
        manager?: EntityManager,
    ) {
        const input = typeof verification === 'string' ? verification.trim() : '';
        const customer = customerId && (input || kind === 'sales') && typeof manager?.findOne === 'function'
            ? await manager.findOne<PortalCustomer>('Customer', {
                where: { id: customerId },
                relations: ['contacts'],
                select: { id: true, phone: true, email: true, contacts: { id: true, phone: true, email: true } },
            })
            : null;
        if (kind === 'sales' && !hasPortalContact(customer)) {
            throw new HttpException({
                code: 'CONTACT_REQUIRED',
                message: 'Vui lòng liên hệ nhân viên phụ trách để xác nhận báo giá.',
            }, HttpStatus.BAD_REQUEST);
        }
        if (!input || !customer || !matchesPortalContact(customer, input)) {
            throw new HttpException(PORTAL_VERIFICATION_ERROR, HttpStatus.BAD_REQUEST);
        }
    }

    @Public()
    @RequiresPackage(PackageKey.SALES)
    @UseGuards(RateLimitGuard)
    @RateLimit({ prefix: 'quote:action:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
    @Post('portal/quote/:uuid/action')
    async portalQuoteAction(
        @Param('uuid') uuid: string, @Body(portalWritePipe) body: PortalQuoteActionDto, @Req() req: any,
        @Headers('idempotency-key') requestKey?: string,
    ) {
        if (body?.action !== 'ACCEPT' && body?.action !== 'REJECT') {
            throw new HttpException('Invalid quote action', HttpStatus.BAD_REQUEST);
        }
        const ip = getRequestClientIp(req) || undefined;
        const userAgent = req.headers['user-agent'];
        const metadata = { ip, userAgent };

        const result = await runPortalWrite(this.configRepo?.manager, ['quote-action', uuid.toLowerCase()], body, requestKey, async manager => {
            if (this.designsService) {
                const designOrder = await this.designsService.getDesignOrderByUuid(uuid, manager);
                if (designOrder) {
                    assertPortalDesignRespondable(designOrder.status);
                    if (body.action === 'ACCEPT') {
                        const customerId = designOrder.customer_id ?? designOrder.customer?.id;
                        await this.verifyPortalCustomerContact(customerId, body.verification, 'design', manager);
                    }
                    const status = portalDesignStatus(body.action);
                    if (manager) {
                        // Khoá dòng + kiểm trạng thái nguyên tử (UPDATE có điều kiện): gửi đồng thời/lặp thì request sau
                        // chờ khoá, đánh giá lại WHERE và nhận affected=0 -> 409. Hook bên dưới vẫn chạy để giữ log/side-effect.
                        const claim = await manager.createQueryBuilder()
                            .update('DesignOrder')
                            .set({ status: () => 'status' } as any)
                            .where('id = :id AND status IN (:...allowed)', { id: designOrder.id, allowed: [...PORTAL_DESIGN_RESPONDABLE_STATUSES] })
                            .execute();
                        if (!claim.affected) throw new ConflictException(PORTAL_DESIGN_NOT_PENDING_MESSAGE);
                    }
                    await this.designsService.updateDesignOrderStatus(designOrder.id, status, manager);
                    return { id: designOrder.id, status };
                }
            }
            if (body.action === 'ACCEPT') {
                let salesOrder: { id: number; customer_id?: number | null; customer?: PortalCustomer | null } | null = null;
                if (typeof manager?.findOne === 'function') {
                    try {
                        salesOrder = await manager.findOne<any>('SalesOrder', {
                            where: { uuid },
                            select: { id: true, customer_id: true },
                        });
                    } catch (error: any) {
                        if (error?.code === '22P02' && String(error.message).includes('uuid')) {
                            throw new NotFoundException('Quote not found');
                        }
                        throw error;
                    }
                    if (!salesOrder) {
                        throw new NotFoundException('Quote not found');
                    }
                }
                const customerId = salesOrder?.customer_id ?? salesOrder?.customer?.id;
                await this.verifyPortalCustomerContact(customerId, body.verification, 'sales', manager);
            }
            return this.toPublicQuote(await this.salesService.customerAction(uuid, body.action, metadata, manager));
        });
        return this.signPortalSamples(result);
    }

    @Public()
    @RequiresPackage(PackageKey.SALES)
    @UseGuards(RateLimitGuard)
    @RateLimit({ prefix: 'quote:comment:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
    @Post('portal/quote/:uuid/comment')
    portalAddComment(
        @Param('uuid') uuid: string, @Body(portalLenientPipe) body: PortalQuoteCommentDto,
        @Headers('idempotency-key') requestKey?: string,
    ) {
        // portalAddComment tự khoá dòng đơn + trả DTO công khai (không có order/customer) trước khi lưu phát lại.
        return runPortalWrite(this.configRepo?.manager, ['quote-comment', uuid.toLowerCase()], body, requestKey,
            async manager => this.toPublicQuoteComment(await this.salesService.portalAddComment(uuid, body, manager)),
            c => this.toPublicQuoteComment(c));
    }

    private portalCommentContent(sender: string, content: string) {
        if (sender === 'CUSTOMER') return sanitizeCustomerComment(content);
        return this.filesService?.signPrivateUrlsInHtml(content) ?? content;
    }

    private toPublicQuoteComment(c: any) {
        const dto = toPublicQuoteComment(c);
        if (typeof dto.content === 'string') {
            dto.content = this.portalCommentContent(dto.sender_type, dto.content);
        }
        return dto;
    }

    private signPrivateUrlsInValue(val: unknown): unknown {
        if (!this.filesService) return val;
        if (typeof val === 'string') {
            return this.filesService.signPrivateUrlsInHtml(val);
        }
        if (Array.isArray(val)) {
            return val.map((item) => this.signPrivateUrlsInValue(item));
        }
        if (val && typeof val === 'object') {
            const out: Record<string, any> = {};
            for (const key of Object.keys(val)) {
                out[key] = this.signPrivateUrlsInValue((val as Record<string, any>)[key]);
            }
            return out;
        }
        return val;
    }

    private signPortalSamples(quote: any) {
        if (!quote) return quote;
        // Never mutate the response retained by runPortalWrite.
        const safeQuote = { ...quote };
        if (safeQuote.sample_image_url !== undefined) {
            safeQuote.sample_image_url = this.signPortalSampleUrl(safeQuote.sample_image_url);
        }
        if (Array.isArray(safeQuote.approved_sample_images)) {
            safeQuote.approved_sample_images = safeQuote.approved_sample_images
                .map((url: unknown) => this.signPortalSampleUrl(url))
                .filter((url: unknown) => typeof url === 'string' && url.length > 0);
        }
        return safeQuote;
    }

    private signPortalSampleUrl(rawUrl: unknown, imagesOnly = true): unknown {
        if (typeof rawUrl !== 'string') return rawUrl ?? null;
        // Older replay entries can contain an expired signed URL.
        const trimmed = unsignedFileUrl(rawUrl.trim());
        // URL công khai (/uploads, http) giữ nguyên như trước; chỉ lọc/ký URL private.
        if (!trimmed.startsWith('/api/files/')) return rawUrl;
        if (imagesOnly && !/\.(?:jpe?g|png|webp|gif)$/i.test(trimmed.split(/[?#]/)[0])) return null;
        if (!this.filesService || trimmed.startsWith('/api/files/s/') || /[?#]/.test(trimmed)) return null;
        try {
            return this.filesService.signPortalSample(trimmed).url;
        } catch {
            return null;
        }
    }

    @Public()
    @RequiresPackage(PackageKey.SALES)
    @UseGuards(RateLimitGuard)
    @RateLimit({ prefix: 'quote:delete-comment:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
    @Delete('portal/quote/:uuid/comment/:commentId')
    portalDeleteComment(@Param('uuid') uuid: string, @Param('commentId') commentId: number) {
        return this.salesService.portalDeleteComment(uuid, Number(commentId));
    }

    // Route proxy-image trong PublicController có JwtAuthGuard bảo vệ chống SSRF abuse từ bên ngoài, chỉ người dùng đã xác thực mới được gọi
    @AuthOnly()
    @UseGuards(JwtAuthGuard)
    @Get('proxy-image')
    async proxyImage(@Query('url') url: string, @Res() res: Response) {
        return handleProxyImage(url, res);
    }
}
