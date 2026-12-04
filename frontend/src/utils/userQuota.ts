import type { UserQuotaUsage } from '../hooks/subscriptionStore';

export function isUserQuotaFull({ used, max }: UserQuotaUsage): boolean {
    return max !== null && used >= max;
}

export function isUserLimitError(response: { code?: string } | undefined): boolean {
    return response?.code === 'USER_LIMIT_REACHED';
}
