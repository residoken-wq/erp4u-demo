import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as nodemailer from 'nodemailer';
import { DemoModeService } from './demo-mode.service';
import { TENANT_MAIL_FALLBACK, TenantMailFallback } from './tenant-mail-fallback';
import { TenantConfigService } from '../tenancy/tenant-config.service';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../tenancy/tenant-context';
import { resolveEmailBrandName, stripEmailNewlines } from '../utils/company-brand.util';

@Injectable()
export class EmailService {
    private readonly logger = new Logger(EmailService.name);
    private static readonly SEND_FAILED_MSG = 'Không thể gửi email. Vui lòng kiểm tra cấu hình SMTP.';

    constructor(
        private configService: ConfigService,
        private dataSource: DataSource,
        private readonly demoModeService: DemoModeService,
        @Optional() private readonly tenantConfigService?: TenantConfigService,
        @Optional() @Inject(TENANT_MAIL_FALLBACK) private readonly mailFallback?: TenantMailFallback | null,
    ) {
    }

    async getResolvedSmtpConfig(): Promise<{
        host?: string;
        port?: number;
        user?: string;
        pass?: string;
        fromName: string;
        fromEmail: string;
        secure: boolean;
    }> {
        let host: string | undefined;
        let portRaw: string | undefined;
        let user: string | undefined;
        let pass: string | undefined;
        let fromName: string | undefined;
        let fromEmail: string | undefined;
        let secureStr: string | undefined;
        let companyName: string | undefined;

        if (this.tenantConfigService) {
            let cfg: Record<string, string | undefined>;
            try {
                cfg = await this.tenantConfigService.getMany(
                [
                    'SMTP_HOST',
                    'SMTP_PORT',
                    'SMTP_USER',
                    'SMTP_PASS',
                    'SMTP_FROM_NAME',
                    'SMTP_FROM_EMAIL',
                    'SMTP_SECURE',
                    'COMPANY_NAME',
                ],
                {
                    envKeyMap: {
                        SMTP_FROM_EMAIL: ['SMTP_FROM_EMAIL', 'SMTP_FROM'],
                    },
                    throwOnDbError: true,
                },
                );
            } catch {
                this.logger.warn('Failed to read SMTP configuration');
                throw new BadRequestException(EmailService.SEND_FAILED_MSG);
            }
            host = cfg['SMTP_HOST'];
            portRaw = cfg['SMTP_PORT'];
            user = cfg['SMTP_USER'];
            pass = cfg['SMTP_PASS'];
            fromName = cfg['SMTP_FROM_NAME'];
            fromEmail = cfg['SMTP_FROM_EMAIL'];
            secureStr = cfg['SMTP_SECURE'];
            companyName = cfg['COMPANY_NAME'];
        } else {
            const dbConfig = await this.getLegacyDbSmtpConfig();
            const isDefaultTenant =
                TenantContext.current().tenantId === DEFAULT_TENANT_CONTEXT.tenantId;
            host =
                dbConfig['SMTP_HOST'] ||
                (isDefaultTenant ? this.configService.get<string>('SMTP_HOST') : undefined);
            portRaw =
                dbConfig['SMTP_PORT'] ||
                (isDefaultTenant
                    ? String(this.configService.get<number>('SMTP_PORT') || '')
                    : undefined);
            user =
                dbConfig['SMTP_USER'] ||
                (isDefaultTenant ? this.configService.get<string>('SMTP_USER') : undefined);
            pass =
                dbConfig['SMTP_PASS'] ||
                (isDefaultTenant ? this.configService.get<string>('SMTP_PASS') : undefined);
            fromName = dbConfig['SMTP_FROM_NAME'];
            fromEmail =
                dbConfig['SMTP_FROM_EMAIL'] ||
                (isDefaultTenant ? this.configService.get<string>('SMTP_FROM') : undefined);
            secureStr = dbConfig['SMTP_SECURE'];
            companyName = dbConfig['COMPANY_NAME'];
        }

        const port = portRaw ? Number(portRaw) : undefined;
        let secure = port === 465;
        if (secureStr === 'true') secure = true;
        if (secureStr === 'false') secure = false;

        return {
            host,
            port: Number.isFinite(port) && (port as number) > 0 ? port : undefined,
            user,
            pass,
            fromName: stripEmailNewlines(fromName) || resolveEmailBrandName(companyName),
            fromEmail: fromEmail || (user && user.includes('@') ? user : 'noreply@example.com'),
            secure,
        };
    }

    private async getLegacyDbSmtpConfig(): Promise<Record<string, string>> {
        try {
            const configs = await this.dataSource.query(`
                SELECT key, value FROM system_configs 
                WHERE key IN ('SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM_NAME', 'SMTP_FROM_EMAIL', 'SMTP_SECURE', 'COMPANY_NAME')
            `);
            const result: Record<string, string> = {};
            configs.forEach((c: any) => result[c.key] = c.value);
            return result;
        } catch (e) {
            this.logger.error('Failed to get SMTP config from database', e);
            return {};
        }
    }

    private async createTransporter(resolved?: Awaited<ReturnType<EmailService['getResolvedSmtpConfig']>>, confidential = false) {
        const cfg = resolved ?? (await this.getResolvedSmtpConfig());

        if (cfg.host && cfg.port && cfg.user && cfg.pass) {
            return nodemailer.createTransport({
                host: cfg.host,
                port: cfg.port,
                secure: cfg.secure,
                auth: { user: cfg.user, pass: cfg.pass },
                ...(confidential ? { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 } : {}),
            });
        }

        return null;
    }

    async isSmtpConfigured(): Promise<boolean> {
        if (this.demoModeService.isDemoMode()) return false;
        try {
            const { host, port, user, pass } = await this.getResolvedSmtpConfig();
            if (host && port && user && pass) return true;
            return this.mailFallback ? !!(await this.mailFallback.isConfigured()) : false;
        } catch {
            this.logger.warn('SMTP configuration check failed');
            return false;
        }
    }

    async sendRequiredHtmlMail(
        to: string, subject: string, html: string,
        cfg: Awaited<ReturnType<EmailService['getResolvedSmtpConfig']>>,
    ): Promise<void> {
        if (this.demoModeService.guard('EMAIL', '[REDACTED]')) {
            throw new BadRequestException('Chế độ demo không hỗ trợ gửi email thật.');
        }
        const transporter = await this.createTransporter(cfg, true);
        if (!transporter) {
            if (this.mailFallback) {
                try {
                    if (await this.mailFallback.isConfigured()) {
                        await this.mailFallback.send(to, subject, html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), html);
                        return;
                    }
                } catch {
                    this.logger.warn('Fallback mail delivery failed');
                    throw new BadRequestException(EmailService.SEND_FAILED_MSG);
                }
            }
            throw new BadRequestException('Chưa cấu hình SMTP gửi email.');
        }

        try {
            const result = await transporter.sendMail({
                from: { name: cfg.fromName, address: cfg.fromEmail },
                to: [{ name: '', address: to }],
                subject,
                html,
                disableFileAccess: true,
                disableUrlAccess: true,
            });
            if (result.accepted?.length) return;
        } catch {
            this.logger.warn('SMTP delivery failed');
        }
        throw new BadRequestException('Không thể gửi email. Vui lòng kiểm tra cấu hình SMTP.');
    }

    async sendConfidentialMail(to: string, subject: string, text: string): Promise<void> {
        if (this.demoModeService.isDemoMode()) return;
        // Never surface delivery errors here: callers (password reset) must not reveal whether the account exists.
        let cfg: Awaited<ReturnType<EmailService['getResolvedSmtpConfig']>>;
        try {
            cfg = await this.getResolvedSmtpConfig();
        } catch {
            this.logger.warn('Confidential email skipped: SMTP configuration unavailable');
            return;
        }
        const transporter = await this.createTransporter(cfg, true);
        if (!transporter) {
            if (this.mailFallback) {
                try {
                    if (await this.mailFallback.isConfigured()) await this.mailFallback.send(to, subject, text);
                } catch {
                    this.logger.warn('Confidential fallback email delivery failed');
                }
            }
            return;
        }
        try {
            await transporter.sendMail({
                from: { name: cfg.fromName, address: cfg.fromEmail },
                to: [{ name: '', address: to }],
                subject,
                text,
                disableFileAccess: true,
                disableUrlAccess: true,
            });
        } catch {
            this.logger.warn('Confidential email delivery failed');
        }
    }

    async testConnection(to: string): Promise<{ success: boolean; message: string }> {
        if (this.demoModeService.guard('EMAIL', '[REDACTED]')) {
            return { success: true, message: '[DEMO_MODE] Đã giả lập gửi email test thành công!' };
        }
        let cfg: Awaited<ReturnType<EmailService['getResolvedSmtpConfig']>>;
        try {
            cfg = await this.getResolvedSmtpConfig();
        } catch {
            return { success: false, message: 'Không đọc được cấu hình SMTP. Vui lòng thử lại.' };
        }
        const from = { name: cfg.fromName, address: cfg.fromEmail };

        const transporter = await this.createTransporter(cfg);
        if (!transporter) {
            return { success: false, message: 'Cấu hình SMTP chưa đầy đủ hoặc bị lỗi.' };
        }

        try {
            await transporter.verify();
            await transporter.sendMail({
                from,
                to,
                subject: 'ERP4U - Test Cấu Hình SMTP',
                html: '<p>Xin chào,</p><p>Đây là email kiểm tra cấu hình SMTP từ hệ thống ERP4U.</p><p>Nếu bạn nhận được email này, cấu hình SMTP của bạn đã hoạt động chính xác!</p>',
            });
            return { success: true, message: 'Gửi email test thành công!' };
        } catch (error: any) {
            return { success: false, message: error.message || 'Lỗi gửi email' };
        }
    }

    async sendPortalOtp(to: string, subject: string, html: string): Promise<boolean> {
        if (this.demoModeService.guard('EMAIL', '[REDACTED]')) return true;
        try {
            await this.sendRequiredHtmlMail(to, subject, html, await this.getResolvedSmtpConfig());
            return true;
        } catch {
            return false;
        }
    }

    async sendMail(to: string, subject: string, html: string, attachments?: any[], cc?: string, fromOverride?: string): Promise<boolean> {
        if (this.demoModeService.guard('EMAIL', '[REDACTED]')) {
            if (process.env.NODE_ENV === 'production') {
                this.logger.log(`[MOCK EMAIL to [REDACTED]] Subject: ${subject.replace(/[\r\n]/g, ' ')}`);
            }
            return true;
        }
        let cfg: Awaited<ReturnType<EmailService['getResolvedSmtpConfig']>>;
        try {
            cfg = await this.getResolvedSmtpConfig();
        } catch {
            this.logger.error('Cannot send email: SMTP configuration unavailable');
            return false;
        }
        const fromEmail = fromOverride || cfg.fromEmail;
        const from = { name: cfg.fromName, address: fromEmail };

        const transporter = await this.createTransporter(cfg);

        if (!transporter) {
            if (process.env.NODE_ENV === 'production') {
                this.logger.error('Cannot send email: SMTP not configured in production');
                return false;
            }
            this.logger.debug(`[MOCK EMAIL to ${to}] Subject: ${subject}`);
            this.logger.debug(`Content:\n${html}`);
            return true;
        }

        try {
            const mailOptions: any = {
                from,
                to,
                subject,
                html,
                attachments
            };

            if (cc) {
                mailOptions.cc = cc;
            }

            const info = await transporter.sendMail(mailOptions);
            // SMTP có thể chấp nhận CC nhưng từ chối người nhận hóa đơn.
            if ((Array.isArray(info.accepted) && !info.accepted.length) || info.rejected?.some(
                address => String(address).toLowerCase() === to.trim().toLowerCase(),
            )) return false;
            this.logger.log(`Email sent to ${to}: ${info.messageId}`);
            return true;
        } catch (error: any) {
            this.logger.error(`Failed to send email to ${to}: ${error.message}`, error.stack);
            return false;
        }
    }
}
