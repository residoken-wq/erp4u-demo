/**
 * Optional fallback mailer for tenants without their own SMTP (e.g. SaaS cloud platform mailer).
 * Core never provides an implementation: the default is `null` (see TenancyModule), so single-tenant
 * deployments keep the previous behaviour. A tenant with complete SMTP settings always uses its own SMTP.
 *
 * Cloud provides it through TenancyModule.forRoot({ tenantMailFallback: { useClass | useFactory | useExisting ... } }).
 */
export const TENANT_MAIL_FALLBACK = 'TENANT_MAIL_FALLBACK';

export interface TenantMailFallback {
    isConfigured(): Promise<boolean>;
    send(to: string, subject: string, text: string, html?: string): Promise<void>;
}
