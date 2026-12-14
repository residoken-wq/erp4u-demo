import { ConfigService } from '@nestjs/config';

export function getPublicAppUrl(configService?: ConfigService): string {
    const raw = configService?.get<string>('PUBLIC_APP_URL') || process.env.PUBLIC_APP_URL;
    if (process.env.NODE_ENV === 'production') {
        const url = raw?.trim().replace(/\/+$/, '');
        if (!url) {
            throw new Error('PUBLIC_APP_URL is required in production.');
        }
        return url;
    }
    return (raw || 'http://localhost:5173').replace(/\/+$/, '');
}

export function buildPortalQuoteUrl(orderUuid: string, configService?: ConfigService): string {
    return `${getPublicAppUrl(configService)}/portal/quote/${orderUuid}`;
}

export function buildRecruitmentPortalUrl(token: string, configService?: ConfigService): string {
    return `${getPublicAppUrl(configService)}/portal/recruitment/${token}`;
}
